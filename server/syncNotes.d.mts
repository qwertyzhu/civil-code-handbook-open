import type { UserNoteRecord } from '../src/types';

export const NOTE_CONFLICT_SEPARATOR: string;
export function mergeNote(
  local: UserNoteRecord, remote: UserNoteRecord, localChanged: boolean, remoteChanged: boolean
): UserNoteRecord;
