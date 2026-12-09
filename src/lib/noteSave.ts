import type { SyncSnapshot, UserNoteRecord } from '../types';
import { extractBiLinks, todayKey } from './localStore';

type NoteFields = Pick<UserNoteRecord, 'articleNo' | 'category' | 'title' | 'content' | 'sourceUrl'>;

export function saveNoteToSnapshot(
  snapshot: SyncSnapshot,
  { articleNo, category, title, content, sourceUrl }: NoteFields,
  existingId?: string
): SyncSnapshot {
  const existing = existingId ? snapshot.notes[existingId] : undefined;
  const linkedArticles = extractBiLinks(content);
  if (existing && !existing.deletedAt &&
    existing.articleNo === articleNo && existing.category === category &&
    existing.title === title && existing.content === content &&
    (existing.sourceUrl || '') === (sourceUrl || '') &&
    existing.linkedArticles?.length === linkedArticles.length &&
    linkedArticles.every((article, index) => article === existing.linkedArticles[index])) {
    return snapshot;
  }

  const now = Date.now();
  const id = existingId || `note-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const day = todayKey();
  return {
    ...snapshot,
    notes: {
      ...snapshot.notes,
      [id]: {
        id,
        articleNo,
        category,
        title,
        content,
        sourceUrl,
        linkedArticles,
        createdAt: existing?.createdAt || now,
        updatedAt: Math.max(now, (existing?.updatedAt || 0) + 1),
        deletedAt: null,
        syncBase: existing?.syncBase,
      },
    },
    dailyStudyCount: {
      ...snapshot.dailyStudyCount,
      [day]: (snapshot.dailyStudyCount[day] || 0) + 2,
    },
  };
}
