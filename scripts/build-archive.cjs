// Used by electron-vite and Vitest. Both use one locally built, platform-neutral decoder.
const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync, copyFileSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

function buildArchive() {
  const root = resolve(__dirname, '..');
  const cwd = join(root, 'build-assets/archive');
  const dest = join(root, 'out/seven');
  const env = { ...process.env, GOOS: 'js', GOARCH: 'wasm', CGO_ENABLED: '0' };
  const local = join(root, '.cache/tabula-go-sdk/go/bin/go.exe');
  const portable = process.platform === 'win32' && !env.CI && existsSync(local);
  if (portable) {
    env.GOROOT = join(root, '.cache/tabula-go-sdk/go');
    env.GOPATH = join(root, '.cache/tabula-go');
    env.GOCACHE = join(env.GOPATH, 'build');
  }
  const go = (...args) => execFileSync(portable ? local : 'go', args, {
    cwd, env, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
  mkdirSync(dest, { recursive: true });
  go('build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', join(dest, 'archive.wasm'), '.');
  const sdk = go('env', 'GOROOT');
  copyFileSync(join(sdk, 'lib/wasm/wasm_exec.js'), join(dest, 'wasm_exec.cjs'));

  // Ship notices for the Go runtime and every module actually linked, not just direct imports.
  const modules = go('list', '-mod=readonly', '-deps', '-f',
    '{{with .Module}}{{if not .Main}}{{.Path}}@{{.Version}}\t{{.Dir}}{{end}}{{end}}', '.');
  const version = go('env', 'GOVERSION');
  const notices = [version, 'Source: https://go.dev/dl/' + version + '.src.tar.gz',
    readFileSync(join(sdk, 'LICENSE'), 'utf8')];
  for (const line of [...new Set(modules.split(/\r?\n/).filter(Boolean))].sort()) {
    const [name, dir] = line.split('\t');
    const files = readdirSync(dir).filter(n => /^(license|copying|notice)([.-].*)?$/i.test(n)).sort();
    if (!files.length) throw new Error('Missing license for ' + name);
    const [path, rev] = name.split('@');
    const modulePath = path.replace(/[A-Z]/g, c => '!' + c.toLowerCase());
    notices.push(name, 'Source: https://proxy.golang.org/' + modulePath + '/@v/' + rev + '.zip',
      ...files.map(file => readFileSync(join(dir, file), 'utf8')));
  }
  writeFileSync(join(dest, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));
}

module.exports = buildArchive;
if (require.main === module) buildArchive();
