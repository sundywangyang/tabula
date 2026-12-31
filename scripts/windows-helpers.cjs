const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const root = resolve(__dirname, '..');
const helpers = {
  TabulaTrash: ['providers/trash/TrashReader.cs', 'providers/trash/TrashMetadata.cs', 'providers/trash/TrashRestore.cs'],
  TabulaClipboard: ['fs/WindowsFileClipboard.cs'],
  TabulaAttributes: ['fs/WindowsDirectoryFlags.cs'],
  TabulaFileLocks: ['fs/WindowsFileLocks.cs'],
  TabulaFolders: ['window/DefaultFolder.cs'],
  TabulaArchiveCommands: ['services/ArchiveCommands.cs'],
};

function compileHelpers(version, numericVersion, required) {
  const csc = resolve(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  if (!/^\d+\.\d+\.\d+(-preview\.\d+)?$/.test(version) || !/^\d+\.\d+\.\d+\.\d+$/.test(numericVersion)) {
    throw new Error('Invalid Windows release version ' + version);
  }
  const temp = mkdtempSync(join(root, 'out', 'win-version-'));
  const metadata = join(temp, 'AssemblyInfo.cs');
  try {
    writeFileSync(metadata, [
      'using System.Reflection;',
      '[assembly: AssemblyProduct("Tabula")]',
      '[assembly: AssemblyCompany("sundywangyang")]',
      '[assembly: AssemblyVersion("' + numericVersion + '")]',
      '[assembly: AssemblyFileVersion("' + numericVersion + '")]',
      '[assembly: AssemblyInformationalVersion("' + version + '")]',
    ].join('\n'));
    for (const [name, sources] of Object.entries(helpers)) {
      const result = spawnSync(csc, [
        '/nologo', '/optimize+', '/platform:x64', '/codepage:65001',
        ...(name === 'TabulaTrash' ? [] : ['/target:winexe']),
        ...(name === 'TabulaArchiveCommands' ? ['/win32manifest:' + resolve(root, 'build-assets/ArchiveCommands.manifest')] : []),
        '/out:' + resolve(root, 'out/main/' + name + '.exe'), metadata,
        ...sources.map(source => resolve(root, 'apps/main/src/main', source)),
      ], { cwd: root, stdio: 'inherit', windowsHide: true });
      if (!required && result.error?.code === 'ENOENT') {
        console.warn('Windows C# compiler unavailable. Some shell operations will be unavailable.');
        return;
      }
      if (result.status !== 0) throw result.error ?? new Error('Failed to compile ' + name + '.exe');
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// Use the effective builder version as CI also packages a lower-version upgrade baseline.
module.exports = async ({ electronPlatformName, packager }) => {
  if (electronPlatformName !== 'win32') return;
  const info = packager.appInfo;
  // Share the same display version even on hosts that set BUILD_NUMBER.
  info.buildVersion = info.version;
  if (process.platform === 'win32') compileHelpers(info.version, info.getVersionInWeirdWindowsForm(), true);
};

if (require.main === module && process.platform === 'win32') {
  const { version } = require('../package.json');
  compileHelpers(version, version.split('-')[0] + '.0', false);
}
