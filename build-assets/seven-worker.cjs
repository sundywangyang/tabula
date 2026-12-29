// This worker owns a private Emscripten filesystem. Never mount a host directory.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const SevenZip = require(workerData.engine);
const { archive, selected, password } = workerData;
const format = /\.rar$/i.test(archive) ? 'rar' : '7z';
const input = 'input.' + format;
const maxBytes = 256 * 1024 * 1024;
function fail(message, code = 'ARCHIVE_INVALID') {
  throw Object.assign(new Error(message), { code });
}
function safe(name) {
  if (!name || /[\x00-\x1f:<>\\|"?*]/.test(name) || name.split('/').some(p =>
    !p || p === '..' || p === '.' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) {
    fail('压缩包包含不安全或无法表示的路径');
  }
  return name;
}
async function main() {
  const size = fs.statSync(archive).size;
  if (size > maxBytes) fail(format + ' 文件超过 256 MiB 读取上限', 'ARCHIVE_UNSUPPORTED');
  const bytes = fs.readFileSync(archive);
  // RAR 5 has a distinct decoder. Restrict the worker to the requested format.
  const decoder = format === 'rar' && bytes[6] === 1 ? 'rar5' : format;
  const key = password || randomUUID();
  async function run(args) {
    const lines = [];
    const print = line => {
      if (lines.length > 200000) fail('压缩包目录过大');
      lines.push(line);
    };
    const instance = await SevenZip({ print, printErr: print, stdin: () => null });
    instance.FS.writeFile(input, bytes);
    const status = instance.callMain([...args, '-t' + decoder, '-bd', '-y', '-spd', '-p' + key, '--', input]);
    if (status) {
      if (/password|encrypted/i.test(lines.join('\n'))) fail(password ? '密码错误或加密数据损坏' : '此压缩包需要密码', 'ARCHIVE_ENCRYPTED');
      fail('无法读取 ' + format + '，请检查压缩包完整性');
    }
    return { lines, vfs: instance.FS };
  }
  const { lines } = await run(['l', '-slt', '-ba']);
  const keys = new Set();
  // Keep the final space in empty fields such as RAR's "Volume Index = ".
  const entries = lines.join('\n').replace(/^\n+|\n+$/g, '').split(/\n\n+/).filter(Boolean).map(block => {
    const fields = Object.create(null);
    for (const line of block.split('\n')) {
      const i = line.indexOf(' = ');
      if (i < 1 || Object.hasOwn(fields, line.slice(0, i))) fail('压缩包目录记录无效');
      fields[line.slice(0, i)] = line.slice(i + 3);
    }
    const path = safe(fields.Path);
    const id = path.toLowerCase();
    if (keys.has(id)) fail('压缩包内有重名项：' + path, 'DESTINATION_EXISTS');
    keys.add(id);
    if (/(\sl|^l)[rwx-]{3}/.test(fields.Attributes) || fields['Symbolic Link'] || fields['Hard Link']) fail('暂不提取链接');
    const size = Number(fields.Size);
    if (!Number.isSafeInteger(size) || size < 0) fail('压缩包条目大小无效');
    const isDirectory = /^D| d/.test(fields.Attributes) || fields.Folder === '+';
    return { path, size, compressedSize: Number(fields['Packed Size']) || 0, isDirectory, encrypted: fields.Encrypted === '+' };
  });
  const info = { format, entries, totalSize: entries.reduce((n, e) => n + e.size, 0),
    totalEntries: entries.length, totalCompressedSize: size };
  if (!selected) return { info };
  const names = new Set(entries.map(e => e.path));
  // Some writers omit directory headers. A visible parent still selects its descendants.
  for (const entry of entries) {
    const parts = entry.path.split('/');
    for (let i = 1; i < parts.length; i++) names.add(parts.slice(0, i).join('/'));
  }
  if (selected.some(p => !names.has(p))) fail('所选条目已不存在，请重新打开压缩包');
  const wanted = new Set(selected);
  const subset = entries.filter(e => !selected.length || wanted.has(e.path) ||
    e.path.split('/').slice(0, -1).some((_, i, parts) => wanted.has(parts.slice(0, i + 1).join('/'))));
  const files = subset.filter(e => !e.isDirectory);
  if (files.reduce((n,e) => n + e.size, 0) > maxBytes) fail('单次解压上限为 256 MiB，请减少选择', 'ARCHIVE_UNSUPPORTED');
  if (files.some(e => e.encrypted) && !password) fail('所选文件需要密码', 'ARCHIVE_ENCRYPTED');
  const data = [];
  if (files.length) {
    const { vfs } = await run(['x', '-oout', ...files.map(e => '-i!' + e.path)]);
    for (const file of files) {
      const path = 'out/' + file.path;
      if (!vfs.isFile(vfs.lstat(path).mode)) fail('所选条目不是普通文件');
      const content = vfs.readFile(path);
      if (content.byteLength !== file.size) fail('解压数据长度不符');
      data.push([file.path, content]);
    }
  }
  return { info: { ...info, entries: subset }, data };
}
main().then(result => parentPort.postMessage({ ok: true, data: result }, (result.data || []).map(([,b]) => b.buffer)))
  .catch(e => parentPort.postMessage({ ok: false, error: { code: ['ARCHIVE_INVALID','ARCHIVE_ENCRYPTED','DESTINATION_EXISTS','ARCHIVE_UNSUPPORTED'].includes(e.code) ? e.code : 'IO_ERROR',
    message: e.message || '无法读取 7z 文件' } }));
