import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet, onRequestOptions, onRequestPost } from '../functions/api/sync/[syncKey]';
import { prepareSnapshotUpdate } from '../server/syncSnapshots.mjs';
import { mergeSnapshots } from '../src/lib/localStore';
import { syncCurrentSnapshot } from '../src/lib/syncQueue';
import type { PracticeCompletionRecord, SyncConfig, SyncSnapshot } from '../src/types';

const schema = readFileSync(new URL('../ops/d1-schema.sql', import.meta.url), 'utf8');
const params = { syncKey: 'workspace' };

afterEach(() => vi.unstubAllGlobals());

function d1Fixture(db: DatabaseSync, HUB_ACCESS_TOKEN?: string) {
  db.exec(schema);
  let writes = 0;
  const env = {
    HUB_ACCESS_TOKEN,
    CORS_ORIGINS: 'https://client.example',
    DB: {
      prepare(query: string) {
        const stmt = db.prepare(query);
        return {
          bind(...values: unknown[]) {
            const args = values as SQLInputValue[];
            return {
              async first<T>() { return (stmt.get(...args) || null) as T | null; },
              async run() {
                const changes = Number(stmt.run(...args).changes);
                writes += changes;
                return { meta: { changes } };
              },
            };
          },
        };
      },
    },
  };
  return {
    writes: () => writes,
    get: (headers?: HeadersInit) => onRequestGet({
      params, env, request: new Request('https://example.test/api/sync/workspace', { headers }),
    }),
    options: (origin: string) => onRequestOptions({
      params, env, request: new Request('https://example.test/api/sync/workspace', {
        method: 'OPTIONS', headers: { Origin: origin },
      }),
    }),
    post: (body: unknown, headers?: HeadersInit) => onRequestPost({
      params, env,
      request: new Request('https://example.test/api/sync/workspace', {
        method: 'POST', body: JSON.stringify(body), headers,
      }),
    }),
  };
}

describe('shared server snapshot merge', () => {
  it('does not restore removed text on a first hub push without a saved per-note revision', () => {
    const original = { content: 'Keep this. Remove this.', updatedAt: 100 };
    const initiallySynced = prepareSnapshotUpdate(null, params.syncKey, { notes: { shared: original } }, 150);
    const row = { snapshot_json: JSON.stringify(initiallySynced.snapshot), updated_at: 150 };
    const shortened = { content: 'Keep this.', updatedAt: 200 };
    const pushed = prepareSnapshotUpdate(row, params.syncKey, {
      notes: { shared: shortened }, lastSyncedAt: 150,
    }, 220, {});
    expect(pushed.snapshot.notes.shared.content).toBe(shortened.content);
  });

  it('preserves best score and attempt count independently of sync order', () => {
    const earlier: PracticeCompletionRecord = { id: 'case', kind: 'sandbox', completed: true, updatedAt: 10, attempts: 3, score: 100 };
    const latest = { ...earlier, updatedAt: 20, attempts: 1, score: 50 };
    for (const [first, second] of [[earlier, latest], [latest, earlier]]) {
      const initial = prepareSnapshotUpdate(null, params.syncKey, { practice: { case: first } }, 100);
      const row = { snapshot_json: JSON.stringify(initial.snapshot), updated_at: 100 };
      expect(prepareSnapshotUpdate(row, params.syncKey, { practice: { case: second } }, 200))
        .toMatchObject({ changed: true, snapshot: { practice: { case: { ...latest, attempts: 3, score: 100 } } } });
    }
  });

  it('advances the stored note revision when a winning same-timestamp edit contains the previous draft', () => {
    const original = { content: 'Original', updatedAt: 100 };
    const firstEdit = { content: 'Draft A', updatedAt: 200 };
    const secondEdit = { content: 'Draft B quoting Draft A', updatedAt: 200 };
    const rowFor = (data: ReturnType<typeof prepareSnapshotUpdate>) => ({
      snapshot_json: JSON.stringify(data.snapshot), updated_at: data.updatedAt,
    });
    const initial = prepareSnapshotUpdate(null, params.syncKey, { notes: { shared: original } }, 150);
    const syncedA = prepareSnapshotUpdate(rowFor(initial), params.syncKey, {
      notes: { shared: firstEdit },
    }, 250, { shared: original.updatedAt });
    const syncedB = prepareSnapshotUpdate(rowFor(syncedA), params.syncKey, {
      notes: { shared: secondEdit },
    }, 260, { shared: original.updatedAt });
    expect(syncedB.snapshot.notes.shared.content).toBe(secondEdit.content);
    const idleA = prepareSnapshotUpdate(rowFor(syncedB), params.syncKey, {
      notes: { shared: firstEdit },
    }, 270, { shared: syncedA.snapshot.notes.shared.updatedAt });
    expect(idleA.snapshot.notes.shared.content).toBe(secondEdit.content);
    expect(idleA.changed).toBe(false);
    expect(syncedB.snapshot.notes.shared.updatedAt).toBeGreaterThan(firstEdit.updatedAt);
  });

  it('keeps an older high score when merging the local practice snapshot', () => {
    const latest: PracticeCompletionRecord = { id: 'case', kind: 'sandbox', completed: true, updatedAt: 20, attempts: 1, score: 50 };
    const local: SyncSnapshot = {
      schemaVersion: 1, syncKey: params.syncKey, progress: {}, notes: {}, flashcards: {}, dailyStudyCount: {},
      practice: { case: latest },
      cursor: { articleNo: 1, bookId: '', chapterTitle: '', summaryTitle: '', activeTab: 'read', deviceId: 'A', deviceName: 'A', updatedAt: 0 },
    };
    const remote = { practice: { case: { ...latest, updatedAt: 10, score: 100, attempts: 3 } } };
    expect(mergeSnapshots(local, remote, 'A').practice.case).toEqual({ ...latest, score: 100, attempts: 3 });
  });

  it('treats matching data with a new timestamp or different key ordering as a no-op', () => {
    const first = prepareSnapshotUpdate(null, params.syncKey, {
      notes: { a: { content: 'A', updatedAt: 1 }, b: { content: 'B', updatedAt: 2 } },
    }, 100);
    expect(first).toMatchObject({ changed: true, updatedAt: 100 });
    const row = { snapshot_json: JSON.stringify(first.snapshot), updated_at: 100 };
    const second = prepareSnapshotUpdate(row, params.syncKey, {
      notes: { b: { updatedAt: 2, content: 'B' }, a: { updatedAt: 1, content: 'A' } },
      lastSyncedAt: 999,
    }, 200);
    expect(second).toEqual({ changed: false, snapshot: first.snapshot, updatedAt: 100 });
    const third = prepareSnapshotUpdate(row, params.syncKey, {
      notes: { a: { content: 'edited', updatedAt: 3 } },
    }, 300);
    expect(third).toMatchObject({
      changed: true, updatedAt: 300, snapshot: {
        lastSyncedAt: 300, notes: { a: { content: 'edited' }, b: { content: 'B' } },
      },
    });
  });
});

describe('D1 sync handlers', () => {
  it('preserves different notes from overlapping requests on an existing workspace', async () => {
    using db = new DatabaseSync(':memory:');
    const api = d1Fixture(db);
    expect((await api.post({ snapshot: {} })).status).toBe(200);
    const [a, b] = await Promise.all([
      api.post({ snapshot: { notes: { a: { content: 'A', updatedAt: 1 } } } }),
      api.post({ snapshot: { notes: { b: { content: 'B', updatedAt: 2 } } } }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await (await api.get()).json()).toMatchObject({
      ok: true, snapshot: { notes: { a: { content: 'A' }, b: { content: 'B' } } },
    });
    expect(api.writes()).toBe(3);
  });

  it('returns the saved snapshot on a no-op without writing again', async () => {
    using db = new DatabaseSync(':memory:');
    const api = d1Fixture(db);
    expect(await (await api.get()).json()).toEqual({ ok: true, snapshot: null });
    const snapshot = { cursor: { updatedAt: 4, deviceId: 'A' } };
    const first = await (await api.post({ snapshot })).json();
    const second = await (await api.post({ snapshot: { ...snapshot, lastSyncedAt: 7 } })).json();
    expect(second).toEqual(first);
    expect(api.writes()).toBe(1);
  });

  it('rejects an invalid payload without writing', async () => {
    using db = new DatabaseSync(':memory:');
    const api = d1Fixture(db);
    expect((await api.post({ snapshot: [] })).status).toBe(400);
    expect(api.writes()).toBe(0);
  });

  it('protects D1 reads and writes with the configured token and allows listed CORS preflights', async () => {
    using db = new DatabaseSync(':memory:');
    const api = d1Fixture(db, 'test-token');
    expect((await api.get()).status).toBe(401);
    expect((await api.post({ snapshot: {} }, { Authorization: 'Bearer wrong-token' })).status).toBe(401);
    expect(api.writes()).toBe(0);
    const headers = { Authorization: 'Bearer test-token', Origin: 'https://client.example' };
    expect((await api.post({ snapshot: {} }, headers)).status).toBe(200);
    const get = await api.get(headers);
    expect(get.status).toBe(200);
    expect(get.headers.get('Access-Control-Allow-Origin')).toBe(headers.Origin);
    expect(api.options(headers.Origin).status).toBe(204);
    const filePreflight = await api.options('null');
    expect(filePreflight.status).toBe(204);
    expect(filePreflight.headers.get('Access-Control-Allow-Origin')).toBe('null');
    expect(api.options('https://other.example').status).toBe(403);
  });
});

async function withExpressHub(run: (baseUrl: string, dir: string) => Promise<void>) {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address() as AddressInfo;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const dir = mkdtempSync(join(tmpdir(), 'civil-sync-test-'));
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, PORT: String(port), STORAGE_DIR: dir, HUB_ACCESS_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  try {
    let log = '';
    for await (const chunk of child.stdout) {
      log += chunk;
      if (log.includes(`http://localhost:${port}`)) break;
    }
    expect(log).toContain(`http://localhost:${port}`);

    await run(`http://127.0.0.1:${port}`, dir);
  } finally {
    child.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
}

it('does not update the Express backup or notify SSE subscribers on an identical POST', async () => {
  await withExpressHub(async (baseUrl, dir) => {
    const abort = new AbortController();
    try {
      const root = `${baseUrl}/api`;
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(3000)]);
      const stream = await fetch(`${root}/events/workspace`, { signal });
      const reader = stream.body!.getReader();
      const decoder = new TextDecoder();
      const event = async () => decoder.decode((await reader.read()).value);
      expect(await event()).toContain('"type":"connected"');

      const post = async (lastSyncedAt: number) => {
        const result = await fetch(`${root}/sync/workspace`, {
          method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ snapshot: { cursor: { updatedAt: 1, deviceId: 'A' }, lastSyncedAt } }),
        });
        expect(result.status).toBe(200);
        return result.json();
      };
      const first = await post(1);
      expect(await event()).toContain('"type":"cursor_updated"');
      const backup = join(dir, 'auto-backups', 'latest_workspace.json');
      const mtime = statSync(backup).mtimeMs;
      expect(await post(2)).toEqual(first);
      expect(statSync(backup).mtimeMs).toBe(mtime);
      const nextEvent = event().catch(() => '');
      expect(await Promise.race([nextEvent, setTimeout(125, 'no event')])).toBe('no event');
    } finally {
      abort.abort();
    }
  });
});

async function checkHubNoteReplacement(serverBaseUrl: string) {
  const config: SyncConfig = {
    syncKey: params.syncKey, deviceName: '', enableServerSync: true, serverBaseUrl,
    hubAccessToken: '', gistToken: '', gistId: '',
  };
  const start = {
    id: 'shared', articleNo: 1, category: '理论札记' as const, title: 'Shared note',
    linkedArticles: [], content: 'Original text', createdAt: 100, updatedAt: 100,
  };
  function device(deviceId: string) {
    let snapshot: SyncSnapshot = {
      schemaVersion: 1, syncKey: params.syncKey, progress: {}, notes: {},
      practice: {}, flashcards: {}, dailyStudyCount: {},
      cursor: { articleNo: 1, bookId: '', chapterTitle: '', summaryTitle: '', activeTab: 'read', deviceId, deviceName: deviceId, updatedAt: 0 },
    };
    return {
      note: () => snapshot.notes.shared,
      edit(content: string, updatedAt: number) {
        snapshot = { ...snapshot, notes: { shared: { ...(snapshot.notes.shared || start), content, updatedAt } } };
      },
      async sync(mode: 'push' | 'pull') {
        const result = await syncCurrentSnapshot(mode, {
          deviceId,
          getSnapshot: () => snapshot,
          getConfig: () => config,
          publishSnapshot: async (next) => { snapshot = next; },
          updateConfig: () => {},
        });
        expect(result?.ok).toBe(true);
      },
    };
  }
  const a = device('A');
  const b = device('B');
  a.edit(start.content, start.updatedAt);
  await a.sync('push');
  await b.sync('pull');
  a.edit('Device A body', 200);
  b.edit('Device B body', 300);
  await a.sync('push');
  await b.sync('push');
  await a.sync('pull');
  const converged = a.note();
  expect(converged.content).toContain('Device A body');
  expect(converged.content).toContain('Device B body');
  expect(b.note()).toEqual(converged);

  const clean = 'Clean replacement ONLY';
  a.edit(clean, 400);
  await a.sync('pull');
  expect(a.note().content).toBe(clean);
  await a.sync('push');
  await b.sync('push');
  expect(b.note().content).toBe(clean);
  for (let i = 0; i < 5; i++) {
    await b.sync('pull');
    await b.sync('push');
    await a.sync('pull');
    await a.sync('push');
    expect(a.note().content).toBe(clean);
    expect(b.note().content).toBe(clean);
  }
  const saved = await (await fetch(`${serverBaseUrl}/api/sync/workspace`)).json();
  expect(saved.snapshot.notes.shared.content).toBe(clean);

  const fetchHub = fetch;
  const acknowledged = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const response = await fetchHub(...args);
    acknowledged.resolve();
    await resume.promise;
    return response;
  });
  a.edit('Body sent before the delayed response', 500);
  const pending = a.sync('push');
  await acknowledged.promise;
  a.edit(clean, 600);
  resume.resolve();
  await pending;
  expect(a.note().content).toBe(clean);
  vi.stubGlobal('fetch', fetchHub);
  await a.sync('push');
  await b.sync('pull');
  expect(b.note().content).toBe(clean);
}

it('does not resurrect resolved conflict drafts through Express hub sync', async () => {
  await withExpressHub(checkHubNoteReplacement);
});

it('does not resurrect resolved conflict drafts through D1 hub sync', async () => {
  using db = new DatabaseSync(':memory:');
  const api = d1Fixture(db);
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const response = init?.method === 'POST'
      ? await api.post(JSON.parse(String(init.body)))
      : await api.get();
    expect(new URL(input).pathname).toBe('/api/sync/workspace');
    return response;
  });
  await checkHubNoteReplacement('https://example.test');
});
