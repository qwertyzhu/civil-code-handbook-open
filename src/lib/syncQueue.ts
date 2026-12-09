import type { SyncConfig, SyncSnapshot, UserNoteRecord } from '../types';
import { mergeNote, NOTE_CONFLICT_SEPARATOR } from '../../server/syncNotes.mjs';
import { mergeSnapshots } from './localStore';
import { pullFromServer, syncWithServer } from './syncEngine';

export type SyncMode = 'pull' | 'push';

function peerDraftChanges(sent: UserNoteRecord, synced: UserNoteRecord): UserNoteRecord | undefined {
  const sentDrafts = new Set(sent.content.split(NOTE_CONFLICT_SEPARATOR).map((draft) => draft.trim()));
  const syncedDrafts = synced.content.split(NOTE_CONFLICT_SEPARATOR);
  const added = syncedDrafts.filter((draft) => !sentDrafts.has(draft.trim()));
  if (added.length) return { ...synced, content: added.join(NOTE_CONFLICT_SEPARATOR) };

  const retained = new Set(syncedDrafts.map((draft) => draft.trim()));
  if (retained.size < sentDrafts.size) return synced;
}

function mergeInFlightNote(current: UserNoteRecord, sent: UserNoteRecord | undefined, synced: UserNoteRecord) {
  if (current === sent) return synced;
  const peer = sent && !current.deletedAt && !sent.deletedAt && !synced.deletedAt
    ? peerDraftChanges(sent, synced)
    : synced;
  const note = peer ? mergeNote(current, peer, true, true) : current;
  return { ...note, syncBase: { ...current.syncBase, ...synced.syncBase } };
}

function mergeInFlightSnapshot(current: SyncSnapshot, sent: SyncSnapshot, synced: SyncSnapshot, deviceId: string) {
  const merged = mergeSnapshots(current, { ...synced, notes: {} }, deviceId);
  const notes = { ...merged.notes };
  for (const [id, note] of Object.entries(synced.notes)) {
    const currentNote = current.notes[id];
    notes[id] = currentNote ? mergeInFlightNote(currentNote, sent.notes[id], note) : note;
  }
  return { ...merged, notes, lastSyncedAt: synced.lastSyncedAt };
}

export function createSyncQueue(
  run: (mode: SyncMode) => Promise<void>,
  onBusyChange: (busy: boolean) => void
) {
  let pending: SyncMode | undefined;
  let draining: Promise<void> | undefined;

  return (mode: SyncMode): Promise<void> => {
    if (pending !== 'push') pending = mode;
    if (!draining) {
      draining = Promise.resolve().then(async () => {
        try {
          while (pending) {
            const next = pending;
            pending = undefined;
            await run(next);
          }
        } finally {
          draining = undefined;
          onBusyChange(false);
        }
      });
      onBusyChange(true);
    }
    return draining;
  };
}

export async function syncCurrentSnapshot(
  mode: SyncMode,
  {
    getSnapshot,
    getConfig,
    publishSnapshot,
    updateConfig,
    deviceId,
  }: {
    getSnapshot: () => SyncSnapshot | null;
    getConfig: () => SyncConfig;
    publishSnapshot: (snapshot: SyncSnapshot) => Promise<void>;
    updateConfig: (config: SyncConfig) => void;
    deviceId: string;
  }
) {
  const sent = getSnapshot();
  const config = getConfig();
  if (!sent || sent.syncKey !== config.syncKey) return;
  const sync = mode === 'pull' ? pullFromServer : syncWithServer;
  const result = await sync(sent, config, deviceId);
  if (getConfig() !== config) return;
  if (!result.ok) return result;

  const current = getSnapshot();
  if (!current || current.syncKey !== sent.syncKey) return;
  if (result.createdGistId) updateConfig({ ...config, gistId: result.createdGistId });
  if (result.merged !== sent) {
    const merged = current === sent ? result.merged : mergeInFlightSnapshot(current, sent, result.merged, deviceId);
    await publishSnapshot(merged);
  }
  return result;
}
