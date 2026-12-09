import type { SeedFlashcard, SyncConfig, SyncSnapshot, UserNoteRecord } from '../types';
import { mergeNote } from '../../server/syncNotes.mjs';
import { createInitialFlashcard } from './fsrs';

const DB_NAME = 'civil_code_handbook_idb';
const DB_VERSION = 1;
const STORE_SNAPSHOT = 'snapshots';
const CONFIG_STORAGE_KEY = 'civil_code_sync_config_v1';
const DEVICE_ID_KEY = 'civil_code_device_id_v1';
const LS_SNAPSHOT_PREFIX = 'civil_code_snapshot_mirror_v1:';
const LEGACY_DEFAULT_SYNC_KEY = 'default-civil-code-workspace';

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export function detectDefaultDeviceName(): string {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone 手机端';
  if (/iPad/i.test(ua)) return 'iPad 平板端';
  if (/Android/i.test(ua)) return 'Android 手机端';
  if (/Mac/i.test(ua)) return 'Mac 电脑工作台';
  if (/Win/i.test(ua)) return 'Windows 电脑工作台';
  return '研习终端';
}

export function loadSyncConfig(): SyncConfig {
  let parsed: Partial<SyncConfig> | null = null;
  let legacyInstall = false;
  try {
    legacyInstall = Boolean(localStorage.getItem(DEVICE_ID_KEY) ||
      localStorage.getItem(`${LS_SNAPSHOT_PREFIX}${LEGACY_DEFAULT_SYNC_KEY}`));
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) parsed = JSON.parse(raw) as Partial<SyncConfig> | null;
  } catch {
    // ignore
  }
  const syncKey = parsed?.syncKey || (legacyInstall
    ? LEGACY_DEFAULT_SYNC_KEY
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(''));
  const config = {
    syncKey,
    deviceName: parsed?.deviceName || detectDefaultDeviceName(),
    enableServerSync: parsed?.enableServerSync ?? true,
    serverBaseUrl: parsed?.serverBaseUrl || '',
    hubAccessToken: parsed?.hubAccessToken || '',
    gistToken: parsed?.gistToken || '',
    gistId: parsed?.gistId || '',
  };
  if (!parsed?.syncKey) {
    try {
      saveSyncConfig(config);
    } catch {
      // ignore
    }
  }
  return config;
}

export function saveSyncConfig(cfg: SyncConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
}

export function createEmptySnapshot(syncKey: string, seedCards: SeedFlashcard[]): SyncSnapshot {
  const flashcards: SyncSnapshot['flashcards'] = {};
  for (const s of seedCards) {
    flashcards[s.id] = createInitialFlashcard(s);
  }
  return {
    schemaVersion: 1,
    syncKey,
    cursor: {
      articleNo: 1,
      bookId: 'book-1',
      chapterTitle: '第一章 基本规定',
      summaryTitle: '立法目的与宪法依据',
      activeTab: 'read',
      routeId: null,
      deviceId: getOrCreateDeviceId(),
      deviceName: detectDefaultDeviceName(),
      updatedAt: 0,
    },
    remotePeerCursor: null,
    progress: {},
    companionReadIds: {},
    highlights: {},
    notes: {},
    flashcards,
    practice: {},
    dailyStudyCount: {},
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOT)) {
        db.createObjectStore(STORE_SNAPSHOT);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadLocalSnapshot(
  syncKey: string,
  seedCards: SeedFlashcard[]
): Promise<SyncSnapshot> {
  let idbRecord: SyncSnapshot | undefined;
  try {
    const db = await openDb();
    idbRecord = await new Promise<SyncSnapshot | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOT, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOT).get(syncKey);
      req.onsuccess = () => resolve(req.result as SyncSnapshot | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('IndexedDB load fallback:', err);
  }

  let lsRecord: SyncSnapshot | undefined;
  try {
    const raw = localStorage.getItem(`${LS_SNAPSHOT_PREFIX}${syncKey}`);
    if (raw) {
      lsRecord = JSON.parse(raw) as SyncSnapshot;
    }
  } catch {
    // ignore
  }

  let chosen = idbRecord;
  if (!chosen && lsRecord) {
    chosen = lsRecord;
  } else if (chosen && lsRecord) {
    const lastSyncedAt = Math.max(chosen.lastSyncedAt || 0, lsRecord.lastSyncedAt || 0) || undefined;
    chosen = { ...mergeSnapshots(chosen, lsRecord, getOrCreateDeviceId()), lastSyncedAt };
  }

  if (chosen) {
    for (const s of seedCards) {
      if (!chosen.flashcards[s.id]) {
        chosen.flashcards[s.id] = createInitialFlashcard(s);
      }
    }
    return chosen;
  }
  return createEmptySnapshot(syncKey, seedCards);
}

export async function saveLocalSnapshot(snapshot: SyncSnapshot): Promise<void> {
  let savedMirror = false;
  try {
    localStorage.setItem(
      `${LS_SNAPSHOT_PREFIX}${snapshot.syncKey}`,
      JSON.stringify(snapshot)
    );
    savedMirror = true;
  } catch {
    // ignore quota errors
  }
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_SNAPSHOT, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.onerror = () => reject(tx.error);
        tx.objectStore(STORE_SNAPSHOT).put(snapshot, snapshot.syncKey);
      });
    } finally {
      db.close();
    }
  } catch (err) {
    if (!savedMirror) throw new Error('Could not save the snapshot locally', { cause: err });
    console.warn('IndexedDB write fallback to localStorage:', err);
  }
}

export function createLocalSnapshotPersistence(
  getCurrentSnapshot: () => SyncSnapshot | null,
  setSaveFailed: (failed: boolean) => void
) {
  const failedSnapshots = new WeakSet<SyncSnapshot>();

  async function persist(snapshot: SyncSnapshot) {
    failedSnapshots.delete(snapshot);
    let failed = false;
    try {
      await saveLocalSnapshot(snapshot);
    } catch {
      failed = true;
    }
    if (getCurrentSnapshot() !== snapshot) return;
    if (failed) failedSnapshots.add(snapshot);
    setSaveFailed(failed);
  }

  return {
    persist,
    retryFailed(snapshot: SyncSnapshot) {
      if (failedSnapshots.has(snapshot)) return persist(snapshot);
    },
  };
}

/**
 * 确定性逐项增量合并算法（Field & Record Level LWW + 异端接力游标识别 + 笔记防丢保护）
 * 手机离线学第三编、电脑离线学第二编，联网合并后两边进度与笔记同时完整保留！
 */
export function mergeSnapshots(
  local: SyncSnapshot,
  remote: Partial<SyncSnapshot> | null | undefined,
  currentDeviceId: string,
  noteChangedSinceBase: (note: UserNoteRecord, localNote: UserNoteRecord) => boolean = () => true
): SyncSnapshot {
  if (!remote) return local;

  const mergedProgress: SyncSnapshot['progress'] = { ...local.progress };
  if (remote.progress) {
    for (const [k, rItem] of Object.entries(remote.progress)) {
      const artNo = Number(k);
      const lItem = mergedProgress[artNo];
      if (!lItem || (rItem.updatedAt || 0) > (lItem.updatedAt || 0)) {
        mergedProgress[artNo] = rItem;
      } else if (rItem.readCount > lItem.readCount) {
        mergedProgress[artNo] = { ...lItem, readCount: Math.max(lItem.readCount, rItem.readCount) };
      }
    }
  }

  const mergedNotes: SyncSnapshot['notes'] = { ...local.notes };
  if (remote.notes) {
    for (const [id, rNote] of Object.entries(remote.notes)) {
      const lNote = mergedNotes[id];
      if (!lNote) {
        mergedNotes[id] = rNote;
        continue;
      }
      mergedNotes[id] = mergeNote(lNote, rNote, noteChangedSinceBase(lNote, lNote), noteChangedSinceBase(rNote, lNote));
    }
  }

  const mergedCards: SyncSnapshot['flashcards'] = { ...local.flashcards };
  if (remote.flashcards) {
    for (const [id, rCard] of Object.entries(remote.flashcards)) {
      const lCard = mergedCards[id];
      if (!lCard || (rCard.updatedAt || 0) > (lCard.updatedAt || 0)) {
        mergedCards[id] = rCard;
      }
    }
  }

  const mergedPractice: SyncSnapshot['practice'] = { ...local.practice };
  if (remote.practice) {
    for (const [id, rPrac] of Object.entries(remote.practice)) {
      const lPrac = mergedPractice[id];
      const latest = !lPrac || (rPrac.updatedAt || 0) > (lPrac.updatedAt || 0) ? rPrac : lPrac;
      mergedPractice[id] = {
        ...latest,
        attempts: Math.max(lPrac?.attempts || 0, rPrac.attempts || 0),
        score: Math.max(lPrac?.score || 0, rPrac.score || 0),
      };
    }
  }

  const mergedDaily: SyncSnapshot['dailyStudyCount'] = { ...local.dailyStudyCount };
  if (remote.dailyStudyCount) {
    for (const [day, count] of Object.entries(remote.dailyStudyCount)) {
      mergedDaily[day] = Math.max(mergedDaily[day] || 0, count || 0);
    }
  }

  // 阅读游标处理：如果远端游标来自另一台设备且更新时间更新，识别为跨端接力游标 (remotePeerCursor)
  let nextCursor = local.cursor;
  let remotePeerCursor = local.remotePeerCursor || null;

  if (remote.cursor && remote.cursor.updatedAt) {
    if (remote.cursor.deviceId !== currentDeviceId) {
      if (!remotePeerCursor || remote.cursor.updatedAt >= remotePeerCursor.updatedAt) {
        remotePeerCursor = remote.cursor;
      }
      // 若本机尚未产生阅读记录，直接定位到远端最新章节
      if (!local.cursor.updatedAt) {
        nextCursor = { ...remote.cursor };
      }
    } else if (remote.cursor.updatedAt > (local.cursor.updatedAt || 0)) {
      nextCursor = remote.cursor;
    }
  }

  const mergedCompanionRead: Record<string, number> = {
    ...(local.companionReadIds || {}),
  };
  if (remote.companionReadIds) {
    for (const [itemId, ts] of Object.entries(remote.companionReadIds)) {
      const localTs = mergedCompanionRead[itemId] || 0;
      if (Math.abs(ts || 0) > Math.abs(localTs)) {
        mergedCompanionRead[itemId] = ts || 0;
      }
    }
  }

  const mergedHighlights: NonNullable<SyncSnapshot['highlights']> = {
    ...(local.highlights || {}),
  };
  if (remote.highlights) {
    for (const [hId, rHl] of Object.entries(remote.highlights)) {
      const lHl = mergedHighlights[hId];
      if (!lHl || (rHl.updatedAt || 0) > (lHl.updatedAt || 0)) {
        mergedHighlights[hId] = rHl;
      }
    }
  }

  return {
    schemaVersion: 1,
    syncKey: local.syncKey,
    cursor: nextCursor,
    remotePeerCursor,
    progress: mergedProgress,
    companionReadIds: mergedCompanionRead,
    highlights: mergedHighlights,
    notes: mergedNotes,
    flashcards: mergedCards,
    practice: mergedPractice,
    dailyStudyCount: mergedDaily,
    lastSyncedAt: local.lastSyncedAt,
  };
}

export function mergeImportedSnapshot(local: SyncSnapshot, incoming: SyncSnapshot, deviceId: string): SyncSnapshot {
  const notes = Object.fromEntries(Object.entries(incoming.notes || {}).map(([id, note]) => [
    id, note.syncBase ? note : { ...note, syncBase: { legacySyncedAt: incoming.lastSyncedAt } },
  ]));
  return mergeSnapshots(local, { ...incoming, notes }, deviceId);
}

export function extractBiLinks(markdown: string): number[] {
  const nums = new Set<number>();
  const re = /\[\[\s*(?:第)?(\d{1,4})(?:条)?\s*\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 1260) nums.add(n);
  }
  return Array.from(nums).sort((a, b) => a - b);
}

export function todayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
