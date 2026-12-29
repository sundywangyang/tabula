import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

export function releasePlan(version) {
  const match = /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:-preview\.(0|[1-9]\d*))?$/.exec(version);
  assert(match, 'Use a release version X.Y.Z or X.Y.Z-preview.N');
  const preview = match[2] != null;
  const previous = preview && Number(match[2]) > 0
    ? match[1] + '-preview.' + (Number(match[2]) - 1)
    : preview ? '0.0.0-preview.0' : '0.0.0';
  return { version, tag: 'v' + version, preview, previous, channel: preview ? 'preview' : 'latest',
    installer: 'Tabula-' + version + '-Setup.exe' };
}

const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes)
  .digest(algorithm === 'sha512' ? 'base64' : 'hex');

export function makeManifest(plan, bytes, notes) {
  const { version, installer } = plan;
  const sha512 = hash(bytes, 'sha512');
  return {
    version, files: [{ url: installer, sha512, size: bytes.length }],
    path: installer, sha512, releaseDate: new Date().toISOString(), releaseNotes: notes,
  };
}

export function artifacts(plan, dir) {
  return [plan.installer, plan.installer + '.blockmap', plan.channel + '.yml', 'SHA256SUMS.txt']
    .map(name => join(dir, name));
}

function generate(plan, dir, notes) {
  const [setup, blockmap, manifest, checksums] = artifacts(plan, dir);
  const config = yaml.load(readFileSync(join(dir, 'win-unpacked/resources/app-update.yml'), 'utf8'));
  assert.equal(config.provider, 'github');
  if (process.env.GITHUB_REPOSITORY) assert.equal(config.owner + '/' + config.repo, process.env.GITHUB_REPOSITORY);
  const bytes = readFileSync(setup);
  assert.equal(bytes.toString('ascii', 0, 2), 'MZ');
  assert(readFileSync(blockmap).length > 0);
  const data = makeManifest(plan, bytes, notes);
  writeFileSync(manifest, yaml.dump(data, { lineWidth: -1 }));
  assert.deepEqual(yaml.load(readFileSync(manifest, 'utf8')), data);
  writeFileSync(checksums, hash(bytes) + '  ' + plan.installer + '\n');
  console.log('Verified installer and manifest', plan.channel, plan.version, bytes.length, hash(bytes));
}

export function releaseBody(plan, repo, notes) {
  const base = 'https://github.com/' + repo + '/blob/' + plan.tag;
  return notes + '\n\nWindows x64 · [安装与更新](' + base + '/README.md) · [English](' + base +
    '/README.en.md) · [Code signing policy](' + base + '/docs/CODE_SIGNING.md) · [隐私政策 / Privacy policy](' +
    base + '/docs/PRIVACY.md)';
}

function publish(plan, dir, notes) {
  const { GITHUB_REPOSITORY: repo, GITHUB_REF, GITHUB_SHA } = process.env;
  assert.equal(GITHUB_REF, 'refs/tags/' + plan.tag);
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim(), GITHUB_SHA);
  const gh = (...args) => execFileSync('gh', args, { encoding:'utf8' });
  const files = artifacts(plan, dir);
  const title = 'Tabula ' + plan.version + ' · Windows x64';
  const body = releaseBody(plan, repo, notes);
  const base = 'repos/' + repo + '/releases';
  // Only publish complete releases. An interrupted upload stays private for inspection.
  gh('release', 'create', plan.tag, ...files, '--repo', repo, '--verify-tag', '--draft',
    '--target', GITHUB_SHA, '--title', title, '--notes', body, ...(plan.preview ? ['--prerelease'] : []));
  const draft = JSON.parse(gh('release','view',plan.tag,'--repo',repo,
    '--json','databaseId,isDraft,isPrerelease,tagName,targetCommitish,assets'));
  assert(draft.isDraft && draft.isPrerelease === plan.preview);
  assert.equal(draft.tagName, plan.tag);
  assert.equal(draft.targetCommitish, GITHUB_SHA);
  assert.equal(draft.assets.length, files.length);
  for (const path of files) {
    const asset = draft.assets.find(a => join(dir, a.name) === path);
    const bytes = readFileSync(path);
    assert.equal(asset?.state, 'uploaded');
    assert.equal(asset.size, bytes.length);
    assert.equal(asset.digest, 'sha256:' + hash(bytes));
    console.log('Verified GitHub asset', asset.name, asset.size, asset.digest);
  }
  const result = JSON.parse(gh('api','-X','PATCH',base + '/' + draft.databaseId,
    '-F','draft=false','-F','prerelease=' + plan.preview,'-f','make_latest=' + !plan.preview));
  assert(!result.draft && result.prerelease === plan.preview && result.tag_name === plan.tag);
  console.log('Published', result.html_url);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = releasePlan(JSON.parse(readFileSync('package.json', 'utf8')).version);
  const dir = resolve('release');
  const noteFile = 'docs/releases/' + plan.tag + '.md';
  const notes = existsSync(noteFile) ? readFileSync(noteFile, 'utf8').trim() : 'Tabula ' + plan.version + ' · Windows x64';
  if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, plan.tag);
  switch (process.argv[2]) {
    case 'plan':
      console.log(plan);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'previous=' + plan.previous + '\n');
      break;
    case 'generate': generate(plan, dir, notes); break;
    case 'publish': publish(plan, dir, notes); break;
    default: throw new Error('Expected plan, generate or publish');
  }
}
