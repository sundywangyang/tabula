// @vitest-environment node
import { createRequire } from 'node:module';
import { GitHubProvider } from 'electron-updater/out/providers/GitHubProvider';
import { expect, it } from 'vitest';

// Exercise the installed provider, including its instanceof check for HTTP errors.
const requireFromUpdater = createRequire(createRequire(import.meta.url).resolve('electron-updater'));
const { HttpError } = requireFromUpdater('builder-util-runtime');
const repo = '/owner/repo/releases';
const preview = (n: number) => '0.1.2-preview.' + n;
const manifest = (version: string) => JSON.stringify({
  version, files: [{ url: 'Tabula-' + version + '-Setup.exe', sha512: 'test' }],
});

function github(versions: string[], channel: 'latest' | 'preview' = 'preview') {
  const requests: string[] = [];
  const responses = new Map<string, string | Error>();
  const request = async ({ path }: { path: string }) => {
    requests.push(path);
    if (path === repo + '.atom') return '<feed>' + versions.map(v =>
      `<entry><link href="https://github.com${repo}/tag/v${v}"/><title>Title ${v}</title><content>Notes ${v}</content></entry>`
    ).join('') + '</feed>';
    if (path === repo + '/latest') {
      const stable = versions.find(v => !v.includes('-'));
      if (!stable) throw new HttpError(404);
      return JSON.stringify({ tag_name: 'v' + stable });
    }
    const result = responses.get(path);
    if (result === undefined) throw new HttpError(404);
    if (result instanceof Error) throw result;
    return result;
  };
  const updater = { channel, allowPrerelease: channel === 'preview' };
  const provider = new GitHubProvider({ provider: 'github', owner: 'owner', repo: 'repo' },
    updater as ConstructorParameters<typeof GitHubProvider>[1],
    { platform: 'win32', isUseMultipleRangeRequest: false,
      executor: { request } as ConstructorParameters<typeof GitHubProvider>[2]['executor'] });
  const path = (v: string) => repo + '/download/v' + v + '/' + channel + '.yml';
  return { provider, requests, path, responses };
}

it('skips unfinished previews and uses the published tag for notes, installer and blockmaps', async () => {
  const { provider, requests, path, responses } = github([preview(5), '0.1.2', preview(4), '0.1.2-beta.1', preview(3)]);
  responses.set(path(preview(3)), manifest(preview(3)));
  const info = await provider.getLatestVersion();
  expect(requests).toEqual([repo + '.atom', path(preview(5)), path(preview(4)), path(preview(3))]);
  expect(info).toMatchObject({ version: preview(3), tag: 'v' + preview(3),
    releaseName: 'Title ' + preview(3), releaseNotes: 'Notes ' + preview(3) });
  const [file] = provider.resolveFiles(info);
  const installer = repo + '/download/v0.1.2-preview.3/Tabula-0.1.2-preview.3-Setup.exe';
  expect(file.url.pathname).toBe(installer);
  const [, blockmap] = await provider.getBlockMapFiles(file.url, preview(2), preview(3));
  expect(blockmap.pathname).toBe(installer + '.blockmap');

  responses.set(path(preview(5)), manifest(preview(5)));
  expect((await provider.getLatestVersion()).version).toBe(preview(5));
  expect(requests.slice(-2)).toEqual([repo + '.atom', path(preview(5))]);
});

it('keeps a stable check on published stable releases', async () => {
  const { provider, requests, path, responses } = github(['0.2.0', preview(3), '0.1.2'], 'latest');
  responses.set(path('0.1.2'), manifest('0.1.2'));
  expect((await provider.getLatestVersion()).version).toBe('0.1.2');
  expect(requests).toEqual([repo + '.atom', repo + '/latest', path('0.2.0'), path('0.1.2')]);
});

it('reports an empty channel when no preview manifest has been published', async () => {
  const { provider, requests, path } = github([preview(3), '0.1.2']);
  await expect(provider.getLatestVersion()).rejects.toMatchObject({ code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' });
  expect(requests).toEqual([repo + '.atom', path(preview(3))]);
});

it('does not offer previews when GitHub has no published stable release', async () => {
  const { provider, requests } = github([preview(3)], 'latest');
  await expect(provider.getLatestVersion()).rejects.toMatchObject({ code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' });
  expect(requests).toEqual([repo + '.atom', repo + '/latest']);
});

it('stops on an actual network failure while looking for a previous manifest', async () => {
  const { provider, requests, path, responses } = github([preview(5), preview(4), preview(3)]);
  responses.set(path(preview(4)), new Error('offline'));
  responses.set(path(preview(3)), manifest(preview(3)));
  await expect(provider.getLatestVersion()).rejects.toThrow('offline');
  expect(requests).toEqual([repo + '.atom', path(preview(5)), path(preview(4))]);
});

it.each([new HttpError(403), new HttpError(503), new Error('offline'), 'invalid: ['])(
  'does not hide a failed request or corrupt manifest by trying an older release (%s)', async failure => {
    const { provider, requests, path, responses } = github([preview(4), preview(3)]);
    responses.set(path(preview(4)), failure);
    responses.set(path(preview(3)), manifest(preview(3)));
    await expect(provider.getLatestVersion()).rejects.toThrow();
    expect(requests).toEqual([repo + '.atom', path(preview(4))]);
  });
