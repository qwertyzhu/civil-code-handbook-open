import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalSnapshotPersistence, mergeImportedSnapshot, mergeSnapshots, saveLocalSnapshot } from '../src/lib/localStore';
import { saveNoteToSnapshot } from '../src/lib/noteSave';
import { subscribeLiveSyncEvents } from '../src/lib/syncEngine';
import { createSyncQueue, syncCurrentSnapshot, type SyncMode } from '../src/lib/syncQueue';
import type { SyncConfig, SyncSnapshot } from '../src/types';

function fixture() {
  let config: SyncConfig = {
    syncKey: 'workspace', deviceName: 'A', enableServerSync: true,
    serverBaseUrl: 'https://hub.example', hubAccessToken: '', gistToken: '', gistId: '',
  };
  let snapshot: SyncSnapshot | null = {
    schemaVersion: 1, syncKey: config.syncKey, progress: {}, notes: {},
    practice: {}, flashcards: {}, dailyStudyCount: {},
    cursor: {
      articleNo: 1, bookId: 'book-1', chapterTitle: '', summaryTitle: '',
      activeTab: 'read', deviceId: 'A', deviceName: 'A', updatedAt: 0,
    },
  };
  const publishSnapshot = vi.fn(async (next: SyncSnapshot) => { snapshot = next; });
  const updateConfig = vi.fn((next: SyncConfig) => { config = next; });
  const getSnapshot = () => snapshot;
  const getConfig = () => config;
  const run = (mode: SyncMode) =>
    syncCurrentSnapshot(mode, { getSnapshot, getConfig, publishSnapshot, updateConfig, deviceId: 'A' });
  return {
    run, getSnapshot, getConfig, publishSnapshot, updateConfig,
    edit: (next: SyncSnapshot | null) => { snapshot = next; },
  };
}

function note(id: string, updatedAt: number) {
  return {
    id, articleNo: 1, category: '理论札记' as const, title: id, content: id,
    linkedArticles: [], createdAt: updatedAt, updatedAt,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('note saves', () => {
  it('leaves the note revision and study counter unchanged for an identical save', () => {
    const existing = { ...note('shared', 10), content: 'See [[42]]', linkedArticles: [42], sourceUrl: '' };
    const snapshot = { ...fixture().getSnapshot()!, notes: { shared: existing } };
    const saved = saveNoteToSnapshot(snapshot, { ...existing, sourceUrl: undefined }, existing.id);
    expect(saved).toBe(snapshot);
    expect(saved.notes.shared.updatedAt).toBe(10);
  });

  it('creates notes, records visible edits, and restores deleted notes with unchanged text', () => {
    const snapshot = fixture().getSnapshot()!;
    const created = saveNoteToSnapshot(snapshot, { ...note('shared', 10), content: 'See [[42]]' });
    const [existing] = Object.values(created.notes);
    expect(existing.linkedArticles).toEqual([42]);
    for (const change of [
      { title: 'New title' },
      { content: 'See [[77]]', linkedArticles: [77] },
      { sourceUrl: 'https://example.test/source' },
      { category: '类案纪要' as const },
      { articleNo: 2 },
    ]) {
      const edited = saveNoteToSnapshot(created, { ...existing, ...change }, existing.id);
      expect(edited.notes[existing.id]).toMatchObject(change);
      expect(edited.notes[existing.id].updatedAt).toBeGreaterThan(existing.updatedAt);
    }
    const tombstone = { ...existing, deletedAt: existing.updatedAt + 1, updatedAt: existing.updatedAt + 1 };
    const restored = saveNoteToSnapshot({ ...created, notes: { [existing.id]: tombstone } }, existing, existing.id);
    expect(restored.notes[existing.id].deletedAt).toBeNull();
    expect(restored.notes[existing.id].updatedAt).toBeGreaterThan(tombstone.updatedAt);
  });
});

describe('sync coordination', () => {
  it('converges on one copy of each draft when both sides already have the same conflict', () => {
    const base = fixture().getSnapshot()!;
    const separator = '\n\n---\n> [本机离线并发草稿自动保留]：\n';
    const latest = { ...base, notes: { shared: { ...note('shared', 4), content: `version2${separator}version1` } } };
    const older = { ...base, notes: { shared: { ...note('shared', 3), content: `version1${separator}version2` } } };
    let merged: SyncSnapshot = latest;
    for (let i = 0; i < 5; i++) {
      merged = i % 2 ? mergeSnapshots(merged, older, 'A') : mergeSnapshots(older, merged, 'A');
      expect(merged.notes.shared).toEqual(latest.notes.shared);
    }
    const one = { ...base, notes: { shared: { ...note('shared', 1), content: 'version1' } } };
    const two = { ...base, notes: { shared: { ...note('shared', 2), content: 'version2' } } };
    const pair = mergeSnapshots(one, two, 'A');
    expect(mergeSnapshots(two, one, 'A').notes).toEqual(pair.notes);
    for (let i = 0; i < 5; i++) {
      for (const original of [one, two]) {
        expect(mergeSnapshots(pair, original, 'A').notes).toEqual(pair.notes);
        expect(mergeSnapshots(original, pair, 'A').notes).toEqual(pair.notes);
      }
    }
  });

  it('keeps edits during a slow request and drains queued pushes with the latest snapshot', async () => {
    const app = fixture();
    const started = Promise.withResolvers<void>();
    const firstResponse = Promise.withResolvers<Response>();
    const sent: SyncSnapshot[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
      const { snapshot } = JSON.parse(String(options.body));
      sent.push(snapshot);
      if (sent.length === 1) {
        started.resolve();
        return firstResponse.promise;
      }
      return Response.json({ ok: true, snapshot });
    }));
    const busy = vi.fn();
    const enqueue = createSyncQueue(async (mode) => { await app.run(mode); }, busy);
    const first = enqueue('push');
    await started.promise;
    const newNote = note('new', 2);
    app.edit({ ...app.getSnapshot()!, notes: { new: newNote } });
    expect(enqueue('push')).toBe(first);
    enqueue('pull');
    const peer = note('peer', 1);
    firstResponse.resolve(Response.json({ ok: true, snapshot: { ...sent[0], notes: { peer } } }));
    await first;

    expect(sent).toHaveLength(2);
    expect(app.publishSnapshot.mock.calls[0][0].notes).toMatchObject({ new: newNote, peer });
    expect(sent[1].notes).toEqual({ new: newNote, peer });
    expect(app.getSnapshot()?.notes).toMatchObject({ new: newNote, peer });
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it('preserves the older peer revision when the same note is edited during a pull', async () => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const original = { ...note('shared', 1), content: 'Original' };
    app.edit({ ...app.getSnapshot()!, notes: { shared: original } });
    const sent = app.getSnapshot()!;
    const pending = app.run('pull');
    const edited = { ...original, content: 'Original with local edit', updatedAt: 3 };
    app.edit({ ...sent, notes: { shared: edited } });
    const peer = { ...original, content: 'Original with peer edit', updatedAt: 2 };
    response.resolve(Response.json({ ok: true, snapshot: { ...sent, notes: { shared: peer } } }));
    await pending;
    expect(app.getSnapshot()?.notes.shared.content).toBe(
      'Original with local edit\n\n---\n> [本机离线并发草稿自动保留]：\nOriginal with peer edit'
    );
  });

  it('does not reintroduce the unchanged pre-request note after it is rewritten locally', async () => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const original = { ...note('shared', 1), content: 'Old text' };
    app.edit({ ...app.getSnapshot()!, notes: { shared: original } });
    const sent = app.getSnapshot()!;
    const pending = app.run('push');
    const edited = { ...original, content: 'Rewritten text', updatedAt: 3 };
    app.edit({ ...sent, notes: { shared: edited } });
    response.resolve(Response.json({ ok: true, snapshot: sent }));
    await pending;
    expect(app.getSnapshot()?.notes.shared).toMatchObject(edited);
    expect(app.getSnapshot()?.notes.shared.syncBase?.hub?.updatedAt).toBe(original.updatedAt);
  });

  it('keeps only the peer draft when the acknowledged push contains both the sent and peer text', async () => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));
    const original = { ...note('shared', 1), content: 'Sent body' };
    const sent = { ...app.getSnapshot()!, notes: { shared: original } };
    app.edit(sent);
    const pending = app.run('push');
    const edited = { ...original, content: 'Rewritten text', updatedAt: 4 };
    app.edit({ ...sent, notes: { shared: edited } });
    const separator = '\n\n---\n> [本机离线并发草稿自动保留]：\n';
    const synced = { ...original, content: `Peer draft${separator}Sent body`, updatedAt: 3 };
    response.resolve(Response.json({ ok: true, snapshot: { ...sent, notes: { shared: synced } } }));
    await pending;
    expect(app.getSnapshot()?.notes.shared.content).toBe(`Rewritten text${separator}Peer draft`);
    expect(app.getSnapshot()?.notes.shared.syncBase?.hub?.updatedAt).toBe(synced.updatedAt);
  });

  it('preserves a peer’s conflict resolution received while the local note is edited', async () => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    const separator = '\n\n---\n> [本机离线并发草稿自动保留]：\n';
    const original = { ...note('shared', 1), content: `Draft A${separator}Draft B` };
    const scope = JSON.stringify(['workspace', 'https://hub.example']);
    const sent = {
      ...app.getSnapshot()!,
      notes: { shared: { ...original, syncBase: { hub: { scope, updatedAt: original.updatedAt } } } },
    };
    app.edit(sent);
    const peer = { ...original, content: 'Draft B', updatedAt: 2 };
    const requests = vi.fn(async (_url: string, options: RequestInit) =>
      options.method === 'GET' ? response.promise : Response.json({
        ok: true, snapshot: JSON.parse(String(options.body)).snapshot,
      }));
    vi.stubGlobal('fetch', requests);
    const pending = app.run('pull');
    app.edit({
      ...sent, notes: { shared: { ...sent.notes.shared, content: 'New local body', updatedAt: 3 } },
    });
    response.resolve(Response.json({ ok: true, snapshot: { ...sent, notes: { shared: peer } } }));
    await pending;
    await app.run('push');
    const posted = JSON.parse(String(requests.mock.calls[1][1].body));
    expect(posted.snapshot.notes.shared.content).toBe(`New local body${separator}Draft B`);
    expect(posted.noteBases.shared).toBe(peer.updatedAt);
  });

  it('keeps a new peer draft without reviving an unchanged draft removed during a pull', async () => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    const separator = '\n\n---\n> [本机离线并发草稿自动保留]：\n';
    const original = { ...note('shared', 1), content: `Draft A${separator}Draft B` };
    const scope = JSON.stringify(['workspace', 'https://hub.example']);
    const sent = {
      ...app.getSnapshot()!,
      notes: { shared: { ...original, syncBase: { hub: { scope, updatedAt: original.updatedAt } } } },
    };
    app.edit(sent);
    const peer = { ...original, content: `Draft A${separator}New peer draft`, updatedAt: 2 };
    const requests = vi.fn(async (_url: string, options: RequestInit) =>
      options.method === 'GET' ? response.promise : Response.json({
        ok: true, snapshot: JSON.parse(String(options.body)).snapshot,
      }));
    vi.stubGlobal('fetch', requests);
    const enqueue = createSyncQueue(async (mode) => { await app.run(mode); }, () => {});
    const pending = enqueue('pull');
    await Promise.resolve();
    expect(requests.mock.calls[0][1].method).toBe('GET');
    app.edit({
      ...sent, notes: { shared: { ...sent.notes.shared, content: 'New local body', updatedAt: 3 } },
    });
    enqueue('push');
    response.resolve(Response.json({ ok: true, snapshot: { ...sent, notes: { shared: peer } } }));
    await pending;
    const posted = JSON.parse(String(requests.mock.calls[1][1].body));
    expect(posted.snapshot.notes.shared.content).toBe(`New local body${separator}New peer draft`);
    expect(posted.noteBases.shared).toBe(peer.updatedAt);
  });

  it.each([
    { peerUpdatedAt: 4, expectedDeletedAt: null },
    { peerUpdatedAt: 2, expectedDeletedAt: 3 },
  ])('merges a local tombstone against the complete in-flight Hub note at revision $peerUpdatedAt', async ({
    peerUpdatedAt, expectedDeletedAt,
  }) => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const separator = '\n\n---\n> [本机离线并发草稿自动保留]：\n';
    const original = { ...note('shared', 1), content: `Draft A${separator}Draft B`, deletedAt: null };
    const scope = JSON.stringify(['workspace', 'https://hub.example']);
    const sent = {
      ...app.getSnapshot()!,
      notes: { shared: { ...original, syncBase: { hub: { scope, updatedAt: original.updatedAt } } } },
    };
    app.edit(sent);
    const peer = { ...original, content: `Draft A${separator}New peer draft`, updatedAt: peerUpdatedAt };
    const requests = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === 'GET') {
        started.resolve();
        return response.promise;
      }
      return Response.json({ ok: true, snapshot: JSON.parse(String(options.body)).snapshot });
    });
    vi.stubGlobal('fetch', requests);
    const enqueue = createSyncQueue(async (mode) => { await app.run(mode); }, () => {});
    const pending = enqueue('pull');
    await started.promise;
    app.edit({
      ...sent, notes: { shared: { ...sent.notes.shared, deletedAt: 3, updatedAt: 3 } },
    });
    enqueue('push');
    response.resolve(Response.json({ ok: true, snapshot: { ...sent, notes: { shared: peer } } }));
    await pending;
    const posted = JSON.parse(String(requests.mock.calls[1][1].body));
    expect(posted.snapshot.notes.shared).toMatchObject({
      content: expectedDeletedAt ? original.content : peer.content,
      deletedAt: expectedDeletedAt,
    });
    expect(posted.noteBases.shared).toBe(peer.updatedAt);
  });

  it('does not undo a deletion during a pull after an unchanged save on a fast peer clock', async () => {
    const app = fixture();
    const response = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const original = note('shared', 1);
    const scope = JSON.stringify(['workspace', 'https://hub.example']);
    const base = { ...app.getSnapshot()!, notes: { shared: original } };
    const sent = {
      ...base,
      notes: { shared: { ...original, syncBase: { hub: { scope, updatedAt: original.updatedAt } } } },
    };
    app.edit(sent);
    const requests = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === 'GET') {
        started.resolve();
        return response.promise;
      }
      return Response.json({ ok: true, snapshot: JSON.parse(String(options.body)).snapshot });
    });
    vi.stubGlobal('fetch', requests);
    const enqueue = createSyncQueue(async (mode) => { await app.run(mode); }, () => {});
    const pending = enqueue('pull');
    await started.promise;
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(1000);
    const remote = saveNoteToSnapshot(base, original, original.id);
    clock.mockRestore();
    app.edit({
      ...sent, notes: { shared: { ...sent.notes.shared, deletedAt: 2, updatedAt: 2 } },
    });
    enqueue('push');
    response.resolve(Response.json({ ok: true, snapshot: remote }));
    await pending;
    const posted = JSON.parse(String(requests.mock.calls[1][1].body));
    expect(posted.snapshot.notes.shared).toMatchObject({ deletedAt: 2, updatedAt: 2 });
  });

  it('does not apply a response from a previous workspace', async () => {
    const app = fixture();
    const result = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(() => result.promise));
    const oldSnapshot = app.getSnapshot();
    const pending = app.run('push');
    app.updateConfig({ ...app.getConfig(), syncKey: 'other' });
    app.edit({ ...oldSnapshot!, syncKey: 'other' });
    result.resolve(Response.json({ ok: true, snapshot: oldSnapshot }));
    await pending;
    expect(app.publishSnapshot).not.toHaveBeenCalled();
    expect(app.getSnapshot()?.syncKey).toBe('other');
  });

  it('pulls with GET on a peer event and ignores events from this device', async () => {
    const app = fixture();
    const peer = note('peer', 1);
    const fetchMock = vi.fn(async () => Response.json({
      ok: true, snapshot: { ...app.getSnapshot(), notes: { peer } },
    }));
    vi.stubGlobal('fetch', fetchMock);
    let eventSource: MockEventSource;
    class MockEventSource {
      onmessage?: (event: { data: string }) => void;
      close = vi.fn();
      constructor() { eventSource = this; }
      emit(senderDeviceId: string) {
        this.onmessage?.({ data: JSON.stringify({ type: 'cursor_updated', senderDeviceId }) });
      }
    }
    vi.stubGlobal('EventSource', MockEventSource);
    let pending: ReturnType<typeof app.run> | undefined;
    const unsubscribe = subscribeLiveSyncEvents(app.getConfig(), 'A', () => { pending = app.run('pull'); });
    eventSource!.emit('A');
    expect(fetchMock).not.toHaveBeenCalled();
    eventSource!.emit('B');
    await pending;
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://hub.example/api/sync/workspace',
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );
    const { syncBase, ...peerBody } = app.getSnapshot()!.notes.peer;
    expect({ peer: peerBody }).toEqual({ peer });
    expect(syncBase?.hub?.updatedAt).toBe(peer.updatedAt);
    unsubscribe();
    expect(eventSource!.close).toHaveBeenCalledOnce();
  });

  it('does not publish an empty pull or replace local state on a failed pull', async () => {
    const app = fixture();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, snapshot: null }))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await app.run('pull')).toMatchObject({ ok: true });
    expect(await app.run('pull')).toMatchObject({ ok: false, error: 'offline' });
    expect(app.publishSnapshot).not.toHaveBeenCalled();
  });

  it('saves a successfully created Gist ID and updates the same Gist next time', async () => {
    const app = fixture();
    app.updateConfig({ ...app.getConfig(), enableServerSync: false, gistToken: 'fixture' });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: 'new-gist' }))
      .mockResolvedValueOnce(Response.json({ files: {} }))
      .mockResolvedValueOnce(Response.json({ id: 'new-gist' }));
    vi.stubGlobal('fetch', fetchMock);
    await app.run('push');
    expect(app.getConfig().gistId).toBe('new-gist');
    await app.run('push');
    expect(fetchMock.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      ['https://api.github.com/gists', 'POST'],
      ['https://api.github.com/gists/new-gist', undefined],
      ['https://api.github.com/gists/new-gist', 'PATCH'],
    ]);
  });

  it('does not retry a failed Gist creation during the same sync', async () => {
    const app = fixture();
    app.updateConfig({ ...app.getConfig(), enableServerSync: false, gistToken: 'fixture' });
    app.updateConfig.mockClear();
    const fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await app.run('push')).toMatchObject({ ok: false, error: 'HTTP 503' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(app.updateConfig).not.toHaveBeenCalled();
  });

  function gistFixture() {
    const app = fixture();
    app.updateConfig({ ...app.getConfig(), enableServerSync: false, gistToken: 'fixture', gistId: 'fixture-gist' });
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    const original = { ...note('shared', 1000), content: 'Keep this. Remove this.' };
    let remote = { ...app.getSnapshot()!, notes: { shared: original } };
    app.edit(remote);
    const filename = 'civil_code_handbook_sync.json';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'PATCH') {
        remote = JSON.parse(JSON.parse(String(init.body)).files[filename].content);
        return Response.json({ id: 'fixture-gist' });
      }
      return Response.json({ files: { [filename]: { content: JSON.stringify(remote) } } });
    }));
    return {
      app, original, getRemote: () => remote,
      editRemote: (next: typeof original) => { remote = { ...remote, notes: { shared: next } }; },
    };
  }

  it('keeps text deleted locally through two Gist syncs without creating a conflict draft', async () => {
    const { app, original, getRemote } = gistFixture();
    await app.run('push');
    const edited = { ...original, content: 'Keep this.', updatedAt: 4000 };
    app.edit({ ...app.getSnapshot()!, notes: { shared: { ...app.getSnapshot()!.notes.shared, ...edited } } });
    for (let i = 0; i < 2; i++) {
      expect(await app.run('push')).toMatchObject({ ok: true });
      expect(app.getSnapshot()!.notes.shared).toMatchObject(edited);
      expect(getRemote().notes.shared).toEqual(edited);
    }
  });

  it('uses the saved sync time for a legacy Gist snapshot without a per-note baseline', async () => {
    const { app, original, getRemote } = gistFixture();
    const edited = { ...original, content: 'Keep this.', updatedAt: 4000 };
    app.edit({ ...app.getSnapshot()!, lastSyncedAt: 2000, notes: { shared: edited } });
    expect(await app.run('push')).toMatchObject({ ok: true });
    expect(app.getSnapshot()!.notes.shared).toMatchObject(edited);
    expect(getRemote().notes.shared).toEqual(edited);
  });

  it('keeps both actual Gist edits since the previous revision and does not duplicate either on retry', async () => {
    const { app, original, getRemote, editRemote } = gistFixture();
    await app.run('push');
    const edited = { ...original, content: 'Local revision.', updatedAt: 4000 };
    app.edit({ ...app.getSnapshot()!, notes: { shared: { ...app.getSnapshot()!.notes.shared, ...edited } } });
    editRemote({ ...original, content: 'Peer revision.', updatedAt: 3000 });
    for (let i = 0; i < 2; i++) {
      expect(await app.run('push')).toMatchObject({ ok: true });
      const expected = {
        ...edited, updatedAt: 4001,
        content: 'Local revision.\n\n---\n> [本机离线并发草稿自动保留]：\nPeer revision.',
      };
      expect(app.getSnapshot()!.notes.shared).toMatchObject(expected);
      expect(getRemote().notes.shared).toEqual(expected);
    }
  });

  it('does not turn a stale Gist tab into an editor after another tab has synced', async () => {
    const { app, getRemote } = gistFixture();
    await app.run('push');
    const staleTab = app.getSnapshot()!;
    const updated = { ...staleTab.notes.shared, content: 'Only the newer tab edited this.', updatedAt: 2000 };
    app.edit({ ...staleTab, notes: { shared: updated } });
    await app.run('push');
    app.edit(staleTab);
    expect(await app.run('push')).toMatchObject({ ok: true });
    expect(app.getSnapshot()!.notes.shared.content).toBe(updated.content);
    expect(getRemote().notes.shared.content).toBe(updated.content);
  });

  it('keeps an imported note’s Gist base instead of treating import time as a sync', async () => {
    const { app, original, getRemote, editRemote } = gistFixture();
    await app.run('push');
    const backedUp = app.getSnapshot()!;
    const localEdit = { ...backedUp.notes.shared, content: 'Edit saved in backup.', updatedAt: 3000 };
    const imported = {
      ...backedUp, lastSyncedAt: 5000, notes: { shared: localEdit },
    };
    const receiving = { ...backedUp, lastSyncedAt: 6000, notes: {} };
    app.edit(mergeImportedSnapshot(receiving, imported, 'A'));
    editRemote({ ...original, content: 'Other device edited before import.', updatedAt: 2000 });
    await app.run('push');
    const content = getRemote().notes.shared.content;
    expect(content).toContain(localEdit.content);
    expect(content).toContain('Other device edited before import.');
    expect(content.match(/本机离线并发草稿自动保留/g)).toHaveLength(1);
  });
});

describe('local persistence', () => {
  function mockStorage(mirrorSucceeds: boolean, indexedDbSucceeds: boolean) {
    const setItem = vi.fn(() => { if (!mirrorSucceeds) throw new Error('quota'); });
    const tx = { objectStore: () => ({ put }), oncomplete: () => {} };
    const put = vi.fn(() => queueMicrotask(() => tx.oncomplete()));
    const db = { transaction: () => tx, close: vi.fn() };
    vi.stubGlobal('localStorage', { setItem });
    vi.stubGlobal('indexedDB', {
      open() {
        const request = { result: db, error: new Error('unavailable'), onsuccess: () => {}, onerror: () => {} };
        queueMicrotask(() => indexedDbSucceeds ? request.onsuccess() : request.onerror());
        return request;
      },
    });
    return { setItem, put, close: db.close };
  }

  it('resolves when IndexedDB saves the snapshot even if the local mirror is full', async () => {
    const { put, close } = mockStorage(false, true);
    const snapshot = fixture().getSnapshot()!;
    await expect(saveLocalSnapshot(snapshot)).resolves.toBeUndefined();
    expect(put).toHaveBeenCalledWith(snapshot, snapshot.syncKey);
    expect(close).toHaveBeenCalledOnce();
  });

  it('rejects when neither storage path saves the snapshot', async () => {
    const { setItem, put } = mockStorage(false, false);
    await expect(saveLocalSnapshot(fixture().getSnapshot()!))
      .rejects.toThrow('Could not save the snapshot locally');
    expect(setItem).toHaveBeenCalledOnce();
    expect(put).not.toHaveBeenCalled();
  });

  it('retries the same note revision after both stores fail and skips later unchanged saves after recovery', async () => {
    const unavailable = mockStorage(false, false);
    const noteFields = note('shared', 10);
    const snapshot = saveNoteToSnapshot(fixture().getSnapshot()!, noteFields, noteFields.id);
    const onSaveFailed = vi.fn();
    const { persist, retryFailed } = createLocalSnapshotPersistence(() => snapshot, onSaveFailed);
    await persist(snapshot);
    expect(unavailable.setItem).toHaveBeenCalledOnce();
    expect(unavailable.put).not.toHaveBeenCalled();
    expect(onSaveFailed).toHaveBeenLastCalledWith(true);

    const recovered = mockStorage(true, true);
    const unchanged = saveNoteToSnapshot(snapshot, noteFields, noteFields.id);
    expect(unchanged).toBe(snapshot);
    await retryFailed(unchanged);
    expect(recovered.put).toHaveBeenCalledWith(snapshot, snapshot.syncKey);
    expect(onSaveFailed).toHaveBeenLastCalledWith(false);

    expect(retryFailed(unchanged)).toBeUndefined();
    expect(recovered.put).toHaveBeenCalledOnce();
    expect(recovered.setItem).toHaveBeenCalledOnce();
  });
});
