export const NOTE_CONFLICT_SEPARATOR = '\n\n---\n> [本机离线并发草稿自动保留]：\n';

export function mergeNote(local, remote, localChanged, remoteChanged) {
  const timeDifference = (remote.updatedAt || 0) - (local.updatedAt || 0);
  const conflict = !remote.deletedAt && !local.deletedAt &&
    localChanged && remoteChanged &&
    local.content.trim() !== remote.content.trim() &&
    Math.abs(timeDifference) < 10 * 60 * 1000;
  const remoteFirst = localChanged === remoteChanged
    ? timeDifference > 0 || (conflict && timeDifference === 0 && remote.content > local.content)
    : remoteChanged;
  const primary = remoteFirst ? remote : local;
  const other = remoteFirst ? local : remote;
  if (!conflict || primary.content.includes(other.content.trim())) return primary;

  const drafts = primary.content.split(NOTE_CONFLICT_SEPARATOR);
  const initialCount = drafts.length;
  for (const draft of other.content.split(NOTE_CONFLICT_SEPARATOR)) {
    const trimmed = draft.trim();
    if (trimmed && !drafts.some((existing) => existing.includes(trimmed))) drafts.push(draft);
  }
  return drafts.length === initialCount ? primary : {
    ...primary,
    content: drafts.join(NOTE_CONFLICT_SEPARATOR),
    updatedAt: (primary.updatedAt || 0) + 1,
  };
}
