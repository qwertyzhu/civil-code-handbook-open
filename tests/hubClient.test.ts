import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHubAiStatus, saveHubAiConfigToServer } from '../src/lib/aiTutor';
import { changeHubBaseUrl, hubEventsUrl, isStaticHostingWithoutExplicitHub } from '../src/lib/hubApi';
import { loadSyncConfig, saveSyncConfig } from '../src/lib/localStore';
import { checkServerHealth, fetchNotionServerConfig, runWebdavBackup, saveBackupToLocalCloudDir } from '../src/lib/syncEngine';

const configKey = 'civil_code_sync_config_v1';
const deviceKey = 'civil_code_device_id_v1';

function installStorage(entries: [string, string][] = []) {
  const values = new Map(entries);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('local hub settings', () => {
  it('persists a random key per new install and stores the optional access token locally', () => {
    installStorage();
    const first = loadSyncConfig();
    expect(first.syncKey).toMatch(/^[0-9a-f]{32}$/);
    expect(loadSyncConfig().syncKey).toBe(first.syncKey);
    expect(first.hubAccessToken).toBe('');
    saveSyncConfig({ ...first, hubAccessToken: 'fixture-token' });
    expect(loadSyncConfig().hubAccessToken).toBe('fixture-token');
    installStorage();
    expect(loadSyncConfig().syncKey).not.toBe(first.syncKey);
  });

  it('preserves customized keys and recognizes prior default-key installs without saved settings', () => {
    installStorage([[configKey, JSON.stringify({ syncKey: 'my-study' })]]);
    expect(loadSyncConfig()).toMatchObject({ syncKey: 'my-study', hubAccessToken: '' });
    installStorage([[deviceKey, 'legacy-device']]);
    expect(loadSyncConfig().syncKey).toBe('default-civil-code-workspace');
  });
});

describe('hub requests', () => {
  it('does not carry a saved token into HTTP or SSE requests after switching hubs', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const original = { serverBaseUrl: 'https://old-hub.example', hubAccessToken: 'fixture-old-token' };
    expect(changeHubBaseUrl(original, ' https://old-hub.example/ ').hubAccessToken).toBe(original.hubAccessToken);
    const switched = changeHubBaseUrl(original, 'https://new-hub.example');
    await checkServerHealth(switched);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://new-hub.example/api/health');
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
    expect(hubEventsUrl(switched, '/api/events/study')).toBe('https://new-hub.example/api/events/study');
  });

  it('uses bearer headers for hub HTTP calls and an encoded query only for events', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ ok: true, hubAiConfig: null }));
    vi.stubGlobal('fetch', fetchMock);
    const hub = { serverBaseUrl: 'https://hub.example/', hubAccessToken: 'fixture+/=' };
    await checkServerHealth(hub);
    await fetchHubAiStatus(hub);
    await saveHubAiConfigToServer(hub, {
      provider: 'custom', baseUrl: 'https://model.example', model: 'fixture',
      apiKey: '', enableThinking: false,
    });
    await fetchNotionServerConfig(hub);
    await runWebdavBackup(hub, 'pull', '', 'fixture', 'fixture');
    await saveBackupToLocalCloudDir(hub, '.', '{}', '', '');
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/health', '/api/ai/providers', '/api/ai/config', '/api/notion/config',
      '/api/backup/webdav', '/api/backup/local-dir',
    ]);
    for (const [, { headers, redirect }] of fetchMock.mock.calls) {
      expect(new Headers(headers).get('Authorization')).toBe('Bearer fixture+/=');
      expect(redirect).toBe('error');
    }
    const eventUrl = new URL(hubEventsUrl(hub, '/api/events/study'));
    expect(eventUrl.searchParams.get('token')).toBe('fixture+/=');

    const openHub = { serverBaseUrl: '', hubAccessToken: '' };
    await checkServerHealth(openHub);
    expect(new Headers(fetchMock.mock.lastCall?.[1].headers).has('Authorization')).toBe(false);
    expect(hubEventsUrl(openHub, '/api/events/study')).toBe('/api/events/study');
  });

  it('skips automatic /api probes on static GitHub Pages when serverBaseUrl is empty', async () => {
    expect(
      isStaticHostingWithoutExplicitHub({ serverBaseUrl: '' }, { hostname: 'qwertyzhu.github.io' })
    ).toBe(true);
    expect(
      isStaticHostingWithoutExplicitHub(
        { serverBaseUrl: 'https://my-hub.example' },
        { hostname: 'qwertyzhu.github.io' }
      )
    ).toBe(false);
    expect(
      isStaticHostingWithoutExplicitHub({ serverBaseUrl: '' }, { hostname: 'localhost' })
    ).toBe(false);
    expect(
      isStaticHostingWithoutExplicitHub({ serverBaseUrl: '' }, { hostname: '192.168.1.10' })
    ).toBe(false);

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { location: { protocol: 'https:', hostname: 'qwertyzhu.github.io' } });
    expect(await checkServerHealth({ serverBaseUrl: '', hubAccessToken: '' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
