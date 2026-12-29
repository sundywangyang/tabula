import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { releasePlan, makeManifest, artifacts, releaseBody } from './windows-release.mjs';

test('every download page links to policies for the exact release tag', () => {
  for (const version of ['1.0.2', '1.0.2-preview.3']) {
    const text = releaseBody(releasePlan(version), 'owner/tabula', 'Release notes');
    const base = 'https://github.com/owner/tabula/blob/v' + version;
    assert(text.includes('[Code signing policy](' + base + '/docs/CODE_SIGNING.md)'));
    assert(text.includes(base + '/docs/PRIVACY.md)'));
  }
});

test('stable and preview feeds have separate manifests and release types', () => {
  const preview = releasePlan('0.1.1-preview.1');
  const stable = releasePlan('0.1.1');
  assert(preview.preview && !stable.preview);
  assert.equal(preview.previous, '0.1.1-preview.0');
  assert.equal(artifacts(preview, '')[2], 'preview.yml');
  assert.equal(artifacts(stable, '')[2], 'latest.yml');
  for (const invalid of ['v1.0.0', '1.0.0-beta', '1.0.0-preview.01', '1.2', '1.0.0/other']) {
    assert.throws(() => releasePlan(invalid));
  }
});

test('updater metadata binds the exact bytes, release version and asset name', () => {
  const plan = releasePlan('2.3.4-preview.5');
  const bytes = Buffer.from('example installer');
  const info = makeManifest(plan, bytes, 'New release');
  assert.equal(info.version, plan.version);
  assert.equal(info.path, 'Tabula-2.3.4-preview.5-Setup.exe');
  assert.equal(info.sha512, createHash('sha512').update(bytes).digest('base64'));
  assert.deepEqual(info.files, [{ url: info.path, size: bytes.length, sha512: info.sha512 }]);
  assert.notEqual(makeManifest(plan, bytes.subarray(1)).sha512, info.sha512);
});
