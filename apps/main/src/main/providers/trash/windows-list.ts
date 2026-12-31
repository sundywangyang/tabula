import { uiText } from '@tabula/core/locale';
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

// Keep each JSON array small. PowerShell's array += copies every preceding entry.
// The final marker distinguishes an empty bin from interrupted output.
const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$shell = New-Object -ComObject Shell.Application
$bin = $shell.Namespace(0xa)
if ($null -eq $bin) { throw 'Recycle Bin unavailable' }
$batch = [Collections.Generic.List[object]]::new(128)
foreach ($item in $bin.Items()) {
  $name = $item.ExtendedProperty('System.FileName')
  if (!$name) { $name = $item.Name }
  $dir = $item.ExtendedProperty('System.Recycle.DeletedFrom')
  $date = $item.ExtendedProperty('System.Recycle.DateDeleted')
  $time = 0
  if ($date -is [datetime]) {
    if ($date.Kind -eq [DateTimeKind]::Unspecified) { $date = [datetime]::SpecifyKind($date, [DateTimeKind]::Utc) }
    $time = ([DateTimeOffset]$date).ToUnixTimeMilliseconds()
  }
  $batch.Add([PSCustomObject]@{
    recyclePath = $item.Path
    name = $name
    originalDir = $dir
    deletedTime = $time
    size = [long]$item.ExtendedProperty('System.Size')
    isDir = [bool]$item.IsFolder
  })
  if ($batch.Count -eq 128) {
    [Console]::WriteLine((ConvertTo-Json -InputObject $batch.ToArray() -Compress))
    $batch.Clear()
  }
}
if ($batch.Count) {
  [Console]::WriteLine((ConvertTo-Json -InputObject $batch.ToArray() -Compress))
}
[Console]::WriteLine('END')
`;

// The executable sits beside the main bundle in development, outside ASAR in a package.
export const trashHelper = join(__dirname, 'TabulaTrash.exe').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

async function* readNative(args: string[]) {
  const child = spawn(trashHelper, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  yield* readTrashBatches(child);
}

export const enumerateNativeTrash = () => readNative([]);
export const enumerateShellTrash = () => readNative(['--shell']);

export async function* enumerateRecycleBin() {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  yield* readTrashBatches(child);
}

export async function* readTrashBatches(
  child: ChildProcessByStdio<null, Readable, null>,
  idleMs = 30_000,
): AsyncGenerator<string> {
  let error: Error | undefined;
  const closed = new Promise<number | null>(resolve => {
    child.once('error', err => { error = err; });
    child.once('close', resolve);
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  // Time out only when progress stops, regardless of the number of batches.
  const timeout = setTimeout(() => {
    error = new Error(uiText('读取回收站超时，请重试'));
    child.kill();
  }, idleMs);
  try {
    let complete = false;
    for await (const line of lines) {
      timeout.refresh();
      if (complete) throw new Error(uiText('回收站返回的数据格式无效'));
      if (line === 'END') complete = true;
      else yield line;
    }
    const code = await closed;
    if (error) throw error;
    if (code !== 0 || !complete) throw new Error(uiText('回收站读取中断，请重试'));
  } finally {
    clearTimeout(timeout);
    lines.close();
    if (child.exitCode === null && child.signalCode === null && !child.killed) child.kill();
    await closed;
  }
}
