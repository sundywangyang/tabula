// @vitest-environment node
import { existsSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readSeven } from '../seven';

// The same WASM engine used by the packaged app is produced by pnpm build.
it.skipIf(!existsSync('out/seven/archive.wasm'))('lists and extracts a bzip2 stream and rejects truncated data', async () => {
  const parent = join(process.cwd(), 'out', 'test-fixtures');
  await fs.mkdir(parent,{recursive:true});
  const root = await fs.mkdtemp(join(parent, 'bzip2-'));
  try {
    const archive = join(root, '示例.txt.bz2');
    const compressed = Buffer.from('QlpoOTFBWSZTWZ7lBuQAAAETgEAABAA6bFOAIAAxTAABQ00bU03qgy67PC9MmDgK3xdyRThQkJ7lBuQ=', 'base64');
    await fs.writeFile(archive, compressed);
    const list = await readSeven(archive);
    expect(list).toMatchObject({ok:true,data:{info:{format:'bz2',entries:[{path:'示例.txt',size:20}]}}});
    const result = await readSeven(archive,undefined,['示例.txt']);
    if (!result.ok) throw new Error(result.error.message);
    expect(Buffer.from(result.data.data![0][1]).toString()).toBe('Tabula preview check');
    await fs.writeFile(archive, compressed.subarray(0,12));
    expect(await readSeven(archive)).toMatchObject({ok:false,error:{code:'ARCHIVE_INVALID'}});
  } finally {
    await fs.rm(root,{recursive:true,force:true});
  }
}, 30000);
