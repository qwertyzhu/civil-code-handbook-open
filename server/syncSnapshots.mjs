import { mergeNote } from './syncNotes.mjs';

/**
 * 服务端增量合并（确保手机与电脑同时离线操作后推送不会互相覆盖）
 */
function mergeServerSnapshots(existing, incoming, noteBases) {
  existing ||= {};

  const progress = { ...(existing.progress || {}) };
  for (const [k, item] of Object.entries(incoming.progress || {})) {
    const cur = progress[k];
    if (!cur || (item.updatedAt || 0) >= (cur.updatedAt || 0)) {
      progress[k] = item;
    } else if ((item.readCount || 0) > (cur.readCount || 0)) {
      progress[k] = { ...cur, readCount: Math.max(cur.readCount || 0, item.readCount || 0) };
    }
  }

  const notes = { ...(existing.notes || {}) };
  for (const [id, note] of Object.entries(incoming.notes || {})) {
    const cur = notes[id];
    const base = noteBases && Object.hasOwn(noteBases, id) ? noteBases[id] : undefined;
    let next = cur;
    if (cur && Number.isFinite(base) && typeof cur.content === 'string' && typeof note?.content === 'string') {
      if (cur.updatedAt === base) {
        next = note;
      } else if (note.updatedAt !== base) {
        next = mergeNote(cur, note, true, true);
      }
    } else if (!cur || (note.updatedAt || 0) >= (cur.updatedAt || 0)) {
      next = note;
    }
    if (next === cur) continue;
    if (Number.isFinite(cur?.updatedAt) && Number.isFinite(next?.updatedAt) && next.updatedAt <= cur.updatedAt) {
      if (canonicalJson(next) === canonicalJson(cur)) continue;
      next = { ...next, updatedAt: cur.updatedAt + 1 };
    }
    notes[id] = next;
  }

  const flashcards = { ...(existing.flashcards || {}) };
  for (const [id, card] of Object.entries(incoming.flashcards || {})) {
    const cur = flashcards[id];
    if (!cur || (card.updatedAt || 0) >= (cur.updatedAt || 0)) {
      flashcards[id] = card;
    }
  }

  const practice = { ...(existing.practice || {}) };
  for (const [id, rec] of Object.entries(incoming.practice || {})) {
    const cur = practice[id];
    const latest = !cur || (rec.updatedAt || 0) >= (cur.updatedAt || 0) ? rec : cur;
    practice[id] = {
      ...latest,
      attempts: Math.max(cur?.attempts || 0, rec.attempts || 0),
      score: Math.max(cur?.score || 0, rec.score || 0),
    };
  }

  const dailyStudyCount = { ...(existing.dailyStudyCount || {}) };
  for (const [day, count] of Object.entries(incoming.dailyStudyCount || {})) {
    dailyStudyCount[day] = Math.max(dailyStudyCount[day] || 0, count || 0);
  }

  const existingCursor = existing.cursor || { updatedAt: 0 };
  const incomingCursor = incoming.cursor || existingCursor;
  const latestCursor =
    (incomingCursor.updatedAt || 0) >= (existingCursor.updatedAt || 0)
      ? incomingCursor
      : existingCursor;

  const companionReadIds = { ...(existing.companionReadIds || {}) };
  for (const [id, ts] of Object.entries(incoming.companionReadIds || {})) {
    const curTs = companionReadIds[id] || 0;
    if (Math.abs(ts || 0) >= Math.abs(curTs)) {
      companionReadIds[id] = ts || 0;
    }
  }

  const highlights = { ...(existing.highlights || {}) };
  for (const [id, hl] of Object.entries(incoming.highlights || {})) {
    const cur = highlights[id];
    if (!cur || (hl.updatedAt || 0) >= (cur.updatedAt || 0)) {
      highlights[id] = hl;
    }
  }

  return {
    schemaVersion: 1,
    syncKey: incoming.syncKey || existing.syncKey,
    cursor: latestCursor,
    progress,
    companionReadIds,
    highlights,
    notes,
    flashcards,
    practice,
    dailyStudyCount,
  };
}

function canonicalJson(data) {
  return JSON.stringify(data, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value
  );
}

function comparableSnapshot(snapshot) {
  const { lastSyncedAt, ...content } = snapshot;
  return canonicalJson(content);
}

/** @param {unknown} noteBases */
export function prepareSnapshotUpdate(existingRow, syncKey, incoming, now = Date.now(), noteBases = null) {
  const existing = existingRow ? JSON.parse(existingRow.snapshot_json) : null;
  const bases = noteBases && typeof noteBases === 'object' && !Array.isArray(noteBases) ? noteBases : null;
  const merged = mergeServerSnapshots(existing, { ...incoming, syncKey }, bases);
  if (existing && comparableSnapshot(existing) === comparableSnapshot(merged)) {
    return { changed: false, snapshot: existing, updatedAt: existingRow.updated_at };
  }
  return { changed: true, snapshot: { ...merged, lastSyncedAt: now }, updatedAt: now };
}
