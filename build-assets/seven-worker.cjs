// One request per worker. Only the host reads the archive; WASM cannot write to disk.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const { join } = require('node:path');
const { archive, selected, password, engine } = workerData;
const format = /\.bz2$/i.test(archive) ? 'bz2' : /\.rar$/i.test(archive) ? 'rar' : '7z';
const maxBytes = 256 * 1024 * 1024;
function fail(message, code = 'ARCHIVE_INVALID') {
  throw Object.assign(new Error(message), { code });
}
function safe(name) {
  const parts = name.split('/');
  if (!name || parts.length > 256 || /[\x00-\x1f:<>\\|"?*]/.test(name) || parts.some(p =>
    !p || p === '..' || p === '.' || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) {
    fail('压缩包包含不安全或无法表示的路径');
  }
  return parts;
}

async function main() {
  if (fs.statSync(archive).size > maxBytes) fail(format + ' 文件超过 256 MiB 读取上限', 'ARCHIVE_UNSUPPORTED');
  const bytes = fs.readFileSync(archive);
  if (bytes.length > maxBytes) fail('压缩包过大', 'ARCHIVE_UNSUPPORTED');
  globalThis.crypto ??= require('node:crypto').webcrypto;
  require(join(engine, 'wasm_exec.cjs'));
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(join(engine, 'archive.wasm')), go.importObject);
  const keys = new Set();
  const wanted = new Set(selected);
  const missing = new Set(wanted);
  const entries = [];
  const data = [];
  let failure, totalSize = 0, totalEntries = 0, outputSize = 0;
  const job = globalThis.archiveJob = {
    bytes, format, member: require('node:path').basename(archive).slice(0,-4) || 'content', password: password || '',
    entry(path, size, compressedSize, isDirectory) {
      try {
        const parts = safe(path);
        const id = path.toLowerCase();
        if (keys.has(id)) fail('压缩包内有重名项：' + path, 'DESTINATION_EXISTS');
        keys.add(id);
        totalSize += size;
        if (!Number.isSafeInteger(totalSize) || ++totalEntries > 200000) fail('压缩包目录过大');
        // Writers may omit the folder records. A selected ancestor still matches its subtree.
        let include = !wanted.size;
        let prefix = '';
        for (const part of parts) {
          prefix = prefix ? prefix + '/' + part : part;
          if (wanted.has(prefix)) { missing.delete(prefix); include = true; }
        }
        if (!include) return 0;
        entries.push({ path, size, compressedSize, isDirectory });
        if (!selected || isDirectory) return 0;
        outputSize += size;
        if (outputSize > maxBytes) fail('单次解压上限为 256 MiB，请减少选择', 'ARCHIVE_UNSUPPORTED');
        return 1;
      } catch (error) {
        failure = error;
        return -1;
      }
    },
    content(content) { data.push([entries.at(-1).path, content]); },
  };
  await go.run(instance);
  if (failure) throw failure;
  if (job.status === 'encrypted') fail(password ? '密码错误或加密数据损坏' : '此压缩包需要密码', 'ARCHIVE_ENCRYPTED');
  if (job.status === 'checksum') fail('7z 内容校验失败，请确认密码正确并检查压缩包完整性');
  if (job.status !== 'ok') fail('无法读取 ' + format + '，请检查压缩包完整性');
  if (missing.size) fail('所选条目已不存在，请重新打开压缩包');
  const info = { format, entries, totalSize, totalEntries, totalCompressedSize: bytes.length };
  return selected ? { info, data } : { info };
}

main().then(result => parentPort.postMessage({ ok: true, data: result }, (result.data || []).map(([,b]) => b.buffer)))
  .catch(e => parentPort.postMessage({ ok: false, error: { code: ['ARCHIVE_INVALID','ARCHIVE_ENCRYPTED','DESTINATION_EXISTS','ARCHIVE_UNSUPPORTED'].includes(e.code) ? e.code : 'IO_ERROR',
    message: e.message || '无法读取压缩包' } }));
