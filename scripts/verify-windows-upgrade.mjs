// Exercise the packaged app on a fresh hosted Windows runner, never a developer's installation.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { artifacts, releasePlan } from './windows-release.mjs';

assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
const plan = releasePlan(JSON.parse(readFileSync('package.json', 'utf8')).version);
const live = process.argv[2] === 'github';
assert(live || process.argv[2] === 'staged');
const destination = join(process.env.RUNNER_TEMP, 'TabulaUpgrade');
const exe = join(destination, 'Tabula.exe');
const resources = join(destination, 'resources');
const baseline = resolve('baseline', 'Tabula-' + plan.previous + '-Setup.exe');
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const target = digest('release/win-unpacked/resources/app.asar');
const source = digest('baseline/win-unpacked/resources/app.asar');
assert.notEqual(source, target);
assert(!existsSync(destination));
assert(!destination.includes(' '));
execFileSync(baseline, ['/S', '/currentuser', '/D=' + destination], {windowsHide:true, timeout:120000});
assert.equal(digest(join(resources,'app.asar')), source);
console.log('Installed baseline', plan.previous, source);

// A branch rehearsal only changes the disposable baseline's feed. Tag builds use GitHub unmodified.
let server;
let disclosedUpdaterId = false;
if (!live) {
  const files = new Map(artifacts(plan,'release').map(file => ['/' + file.split(/[\\/]/).pop(), file]));
  server = createServer((req, res) => {
    if (req.headers['x-user-staging-id']) disclosedUpdaterId = true;
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = files.get(path);
    if (!file) { res.writeHead(404); res.end(); return; }
    console.log('Staged GET', path);
    res.writeHead(200, { 'Content-Length':statSync(file).size });
    createReadStream(file).pipe(res);
  });
  server.listen(0,'127.0.0.1');
  await once(server, 'listening');
  writeFileSync(join(resources, 'app-update.yml'), 'provider: generic\nurl: http://127.0.0.1:' +
    server.address().port + '/\nupdaterCacheDirName: tabula-updater\n');
}

async function until(name, get, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await get();
    if (value) return value;
    await sleep(500);
  }
  throw new Error('Timeout waiting for ' + name);
}

const port = 9329;
const proc = spawn(exe, [], { windowsHide:true, stdio:'ignore', env:{ ...process.env,
  TABULA_REMOTE_DEBUG:'1', TABULA_REMOTE_DEBUG_PORT:String(port) } });
proc.unref();
let web;
let logPath;
try {
  const page = await until('workspace', async () => {
    const pages = await fetch('http://127.0.0.1:' + port + '/json/list')
      .then(res => res.json()).catch(() => []);
    return pages.find(p => p.type === 'page' && p.url.includes('/renderer/index.html'));
  });
  web = new WebSocket(page.webSocketDebuggerUrl);
  await once(web, 'open');
  let id = 0;
  async function evaluate(expression) {
    const next = ++id;
    return new Promise((resolveValue, reject) => {
      const timer = setTimeout(() => reject(new Error('No response from renderer')), 12000);
      const handler = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== next) return;
        web.removeEventListener('message', handler);
        clearTimeout(timer);
        if (message.error || message.result.exceptionDetails) reject(new Error(JSON.stringify(message)));
        else resolveValue(message.result.result.value);
      };
      web.addEventListener('message', handler);
      web.send(JSON.stringify({id:next, method:'Runtime.evaluate', params:{expression, awaitPromise:true, returnByValue:true}}));
    });
  }
  logPath = await evaluate('window.tabula.log.getPaths().then(paths => paths.main)');
  const status = () => evaluate('window.tabula.update.getStatus()');
  const first = await status();
  assert.equal(first.currentVersion, plan.previous);
  assert.equal(first.channel, plan.channel);
  console.log('Started', first.currentVersion, 'PID', proc.pid, 'feed', live ? 'GitHub' : 'staged');
  const button = 'document.querySelector(".update-notif-primary")';
  async function waitFor(state) {
    let last;
    await until(state, async () => {
      const update = await status();
      if (last !== update.state) console.log('Update state', update.state, update.available?.version);
      last = update.state;
      if (last === 'error') throw new Error(update.error);
      if (last !== state) return false;
      assert.equal(update.available.version, plan.version);
      return await evaluate('Boolean(' + button + ')');
    }, 180000);
  }
  // No explicit check: the notification must come from the startup timer.
  await waitFor('available');
  assert.equal(await evaluate(button + '.textContent'), '立即下载');
  await evaluate(button + '.click()');
  await waitFor('downloaded');
  assert.equal(disclosedUpdaterId, false, 'Update requests disclosed the local rollout identifier');
  const pending = join(process.env.LOCALAPPDATA, 'tabula-updater', 'pending', plan.installer);
  assert.equal(digest(pending), digest(join('release',plan.installer)));
  console.log('Downloaded and verified', plan.installer, digest(pending));
  assert.equal(await evaluate(button + '.textContent'), '立即重启并安装');
  await evaluate('setTimeout(() => ' + button + '.click(), 100)');
  web.close();
  await until('old process exit', () => proc.exitCode !== null);
  await until('new installed application', () => {
    try { return digest(join(resources,'app.asar')) === target; } catch { return false; }
  });
  // NSIS may relaunch through Explorer without inheriting the test's debug port.
  await until('restarted workspace and updater', () => readFileSync(logPath, 'utf8')
    .includes('[updater] ' + plan.version + ' (' + plan.channel + ')'));
  const pids = execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
    '(Get-Process -Name Tabula | Where-Object Path -EQ $env:TABULA_EXPECTED_PATH).Id'],
    {windowsHide:true, encoding:'utf8', env:{ ...process.env, TABULA_EXPECTED_PATH:exe }}).trim();
  assert(pids && !pids.split(/\s+/).includes(String(proc.pid)));
  const summary = 'Verified NSIS upgrade ' + plan.previous + ' → ' + plan.version +
    ' via ' + (live ? 'GitHub Releases' : 'staged manifest') + ' with automatic relaunch';
  console.log(summary, target, 'PIDs', pids.split(/\s+/).join(','));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
} catch (error) {
  if (logPath && existsSync(logPath)) console.error(readFileSync(logPath, 'utf8').split('\n')
    .filter(line => line.includes('updater') || line.includes('uncaught')).slice(-24).join('\n').slice(-4000));
  throw error;
} finally {
  web?.close();
  server?.close();
}
