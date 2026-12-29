// @vitest-environment node
import { crc32 } from 'node:zlib';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RarArchiveProvider } from '../rar-provider';
import type { ArchiveProgress } from '@tabula/bridge';

const executable = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '';
let root: string;
beforeEach(async () => { const base = join(process.cwd(), 'out', 'test-fixtures'); await fs.mkdir(base, { recursive: true }); root = await fs.mkdtemp(join(base, 'rar-provider-')); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });
async function run(provider: RarArchiveProvider, archive: string, destination: string, selectedEntries?: string[]): Promise<ArchiveProgress> {
  const started = await provider.extract({ archive, destination, selectedEntries });
  if (!started.ok) throw new Error(started.error.message);
  const id = started.data.jobId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error('任务超时')); }, 30000);
    const off = provider.onJobUpdate(progress => { if (progress.jobId === id && ['done', 'error', 'cancelled'].includes(progress.phase)) { clearTimeout(timer); off(); resolve(progress); } });
  });
}
describe.skipIf(!executable)('Windows RAR extraction', () => {
  it('extracts staged files, reports conflicts and leaves existing files untouched', async () => {
    const archive = join(root, 'sample.rar');
    // Avoid passing a Chinese source name to tar -c on Windows hosts with a different code page.
    await fs.writeFile(archive, makeRar({ entries: [['中文.txt', 'test']] }));
    const provider = new RarArchiveProvider(executable); const dest = join(root, 'dest');
    const listed = await provider.list(archive);
    expect(listed, listed.ok ? undefined : listed.error.message).toMatchObject({ok:true,data:{entries:[{path:'中文.txt'}]}});
    const extracted = await run(provider, archive, dest);
    expect(extracted.phase, extracted.error?.message).toBe('done');
    expect(await fs.readFile(join(dest, '中文.txt'), 'utf8')).toBe('test');
    await fs.writeFile(join(dest, '中文.txt'), 'existing');
    const conflict = await run(provider, archive, dest);
    expect(conflict.phase).toBe('error'); expect(conflict.error?.code).toBe('DESTINATION_EXISTS');
    expect(await fs.readFile(join(dest, '中文.txt'), 'utf8')).toBe('existing');
  });
  it('recovers Unicode entries when the system tool fails without copying unselected files or overwriting a conflict', async () => {
    // Node rejects both tar switches. Exercise the real worker even on a Chinese Windows host.
    const provider = new RarArchiveProvider(process.execPath);
    const archive = join(root, 'unicode.rar');
    await fs.writeFile(archive, makeRar({ entries: [['资料\\中文.txt', 'data'], ['other.txt', 'other']] }));
    const dest = join(root, 'dest');
    const selected = ['资料/中文.txt'];
    const target = join(dest, selected[0]);
    expect(await provider.list(archive)).toMatchObject({ ok:true, data:{ format:'rar', totalEntries:2, totalSize:9 } });
    expect(await run(provider, archive, dest, selected)).toMatchObject({ phase:'done' });
    expect(await fs.readFile(target, 'utf8')).toBe('data');
    expect(await fs.readdir(dest)).toEqual(['资料']);
    await fs.writeFile(target, 'existing');
    expect(await run(provider, archive, dest, selected)).toMatchObject({ phase:'error', error:{ code:'DESTINATION_EXISTS' } });
    expect(await fs.readFile(target, 'utf8')).toBe('existing');
  }, 20_000);
  it('rejects invalid paths in the Unicode fallback before writing anything', async () => {
    const provider = new RarArchiveProvider(process.execPath);
    const archive = join(root, 'invalid.rar');
    await fs.writeFile(archive, makeRar({ entries: [['中文.txt', 'data'], ['..\\escape.txt', 'invalid']] }));
    const dest = join(root, 'dest');
    expect(await provider.list(archive)).toMatchObject({ ok:false });
    expect(await run(provider, archive, dest)).toMatchObject({ phase:'error' });
    await expect(fs.stat(dest)).rejects.toMatchObject({ code:'ENOENT' });
  });
  it('rejects traversal and wildcard entries', async () => {
    const provider = new RarArchiveProvider(executable); const archive = join(root, 'a.rar'); await fs.writeFile(archive, 'x');
    const result = await provider.extract({ archive, destination: root, selectedEntries: ['../escape'] });
    expect(result.ok).toBe(false);
  });
  it('can cancel a queued extraction before it writes to the destination', async () => {
    const provider = new RarArchiveProvider(executable); const archive = join(root, 'a.rar'); await fs.writeFile(archive, 'x');
    const destination = join(root, 'cancelled'); const started = await provider.extract({ archive, destination });
    if (!started.ok) throw new Error(started.error.message);
    await provider.cancelJob(started.data.jobId);
    const status = await provider.getJob(started.data.jobId);
    expect(status.ok && status.data.phase).toBe('cancelled');
    await expect(fs.stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it.skipIf(!process.env.TABULA_RAR_FIXTURE || !process.env.TABULA_RAR_ENTRY)('extracts an actual RAR entry', async () => {
    const provider = new RarArchiveProvider(executable); const dest = join(root, 'real');
    const result = await run(provider, process.env.TABULA_RAR_FIXTURE!, dest, [process.env.TABULA_RAR_ENTRY!]);
    expect(result.phase, result.error?.message).toBe('done');
    expect((await fs.stat(join(dest, ...process.env.TABULA_RAR_ENTRY!.split('/')))).size).toBeGreaterThan(0);
  });
});
// Stored RAR 4.x. The default fixture has two same-named members in different folders.
function makeRar({ encrypted = false, entries = [
  ['one\\nested\\same.txt', 'one'], ['two\\same.txt', 'two'], ['one\\nested\\more data.txt', 'extra'],
] }: { encrypted?: boolean; entries?: [string, string][] } = {}) {
  function header(type: number, flags: number, body: Buffer) {
    const out = Buffer.alloc(7 + body.length);
    out[2] = type;
    out.writeUInt16LE(flags, 3);
    out.writeUInt16LE(out.length, 5);
    body.copy(out, 7);
    out.writeUInt16LE(crc32(out.subarray(2)) & 65535, 0);
    return out;
  }
  const blocks = [Buffer.from('526172211a0700','hex'), header(0x73, encrypted ? 0x80 : 0, Buffer.alloc(6))];
  for (const [path, text] of entries) {
    const data = Buffer.from(text);
    const name = Buffer.from(path);
    const body = Buffer.alloc(25);
    body.writeUInt32LE(data.length,0);
    body.writeUInt32LE(data.length,4);
    body[8] = 2;
    body.writeUInt32LE(crc32(data),9);
    body[17] = 20;
    body[18] = 0x30;
    body.writeUInt16LE(name.length,19);
    body.writeUInt32LE(0x20,21);
    // With the Unicode flag and no NUL separator, RAR 4 stores the name as UTF-8.
    const flags = name.length === path.length ? 0x8000 : 0x8000 | 0x0200;
    blocks.push(header(0x74,flags,Buffer.concat([body,name])),data);
  }
  return Buffer.concat([...blocks,header(0x7b,0,Buffer.alloc(0))]);
}

describe.skipIf(!executable)('RAR member browser', () => {
  it('lists real nested RAR members, extracts the selected name only and supports whole folders', async () => {
    const archive = join(root,'nested.rar');
    await fs.writeFile(archive, makeRar());
    const provider = new RarArchiveProvider(executable);
    const list = await provider.list(archive);
    expect(list).toMatchObject({ok:true,data:{format:'rar',totalEntries:3,totalSize:11}});
    expect(list.ok && list.data.entries.map(row => row.path)).toEqual(['one/nested/same.txt','two/same.txt','one/nested/more data.txt']);
    const dest = join(root,'selected');
    expect(await run(provider,archive,dest,['one/nested/same.txt'])).toMatchObject({phase:'done'});
    expect(await fs.readFile(join(dest,'one/nested/same.txt'),'utf8')).toBe('one');
    expect(await fs.readdir(dest)).toEqual(['one']);
    expect(await fs.readdir(join(dest,'one/nested'))).toEqual(['same.txt']);
    const next = join(root,'folder');
    expect(await run(provider,archive,next,['one'])).toMatchObject({phase:'done'});
    expect(await fs.readdir(join(next,'one/nested'))).toHaveLength(2);
  });
  it('explains missing tool, encrypted headers and damage', async () => {
    const archive = join(root,'broken.rar');
    await fs.writeFile(archive, makeRar({ encrypted: true }));
    const provider = new RarArchiveProvider(executable);
    expect(await new RarArchiveProvider(join(root,'none')).list(archive)).toMatchObject({ok:false,error:{code:'ARCHIVE_UNSUPPORTED'}});
    expect(await provider.list(archive)).toMatchObject({ok:false,error:{code:'ARCHIVE_ENCRYPTED',message:expect.stringContaining('密码')}});
    await fs.writeFile(archive,'corrupt');
    expect(await provider.list(archive)).toMatchObject({ok:false,error:{code:'ARCHIVE_INVALID',message:expect.stringContaining('损坏')}});
  });
  it('rolls back a cancellation after the first file was written, including overwritten originals', async () => {
    const archive = join(root,'nested.rar');
    await fs.writeFile(archive,makeRar());
    const dest = join(root,'dest');
    await fs.mkdir(join(dest,'one/nested'),{recursive:true});
    await fs.writeFile(join(dest,'one/nested/more data.txt'),'old');
    const provider = new RarArchiveProvider(executable);
    const result = new Promise<string>(resolve=>provider.onJobUpdate(event=>{
      if (event.phase === 'extracting' && event.currentEntry?.endsWith('.txt')) void provider.cancelJob(event.jobId);
      if (['done','cancelled','error'].includes(event.phase)) resolve(event.phase);
    }));
    expect((await provider.extract({archive,destination:dest,overwrite:true})).ok).toBe(true);
    expect(await result).toBe('cancelled');
    expect(await fs.readFile(join(dest,'one/nested/more data.txt'),'utf8')).toBe('old');
    expect(await fs.readdir(join(dest,'one/nested'))).toEqual(['more data.txt']);
    expect(await fs.readdir(dest)).toEqual(['one']);
  });
});
