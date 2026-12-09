const MAX_TIMER_DELAY = 2_147_483_647;

type ScheduledCard = { dueAt: number; deletedAt?: number | null };

function dueTime(card: ScheduledCard) {
  return card.dueAt || 0;
}

export function getActiveCards<T extends { deletedAt?: number | null }>(cards: readonly T[]): T[] {
  return cards.filter((card) => !card.deletedAt);
}

export function getDueCards<T extends ScheduledCard>(cards: readonly T[], now: number): T[] {
  return cards
    .filter((card) => !card.deletedAt && dueTime(card) <= now)
    .sort((a, b) => dueTime(a) - dueTime(b));
}

/**
 * 维持「今日研习」本轮（默认最多 5 张）的稳定卡片 ID 队列：
 * - 保留仍在到期且未软删除的既有卡片顺序，防止后台同步/定时到期的新卡插队导致用户给错卡评分；
 * - 仅在空余槽位中按到期先后补足至 maxPerRound。
 */
export function reconcileDailyRoundIds<
  T extends { id: string; dueAt: number; deletedAt?: number | null }
>(prevRoundIds: readonly string[], allDueCards: readonly T[], maxPerRound = 5): string[] {
  const dueIdSet = new Set(allDueCards.map((c) => c.id));
  const next: string[] = [];
  const seen = new Set<string>();

  for (const id of prevRoundIds) {
    if (dueIdSet.has(id) && !seen.has(id)) {
      next.push(id);
      seen.add(id);
      if (next.length >= maxPerRound) return next;
    }
  }
  for (const card of allDueCards) {
    if (!seen.has(card.id)) {
      next.push(card.id);
      seen.add(card.id);
      if (next.length >= maxPerRound) break;
    }
  }
  return next;
}

export function watchFlashcardDueTimes(
  cards: readonly ScheduledCard[],
  onTimeChange: (now: number) => void,
  focusTarget: EventTarget = window,
  visibilityTarget: EventTarget = document
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const refresh = () => {
    clearTimeout(timer);
    const now = Date.now();
    let nextDueAt = Infinity;
    for (const card of cards) {
      if (card.deletedAt) continue;
      const dueAt = dueTime(card);
      if (dueAt > now && dueAt < nextDueAt) nextDueAt = dueAt;
    }
    timer = Number.isFinite(nextDueAt)
      ? setTimeout(refresh, Math.min(MAX_TIMER_DELAY, Math.max(0, nextDueAt - Date.now())))
      : undefined;
    onTimeChange(now);
  };

  focusTarget.addEventListener('focus', refresh);
  visibilityTarget.addEventListener('visibilitychange', refresh);
  refresh();

  return () => {
    clearTimeout(timer);
    focusTarget.removeEventListener('focus', refresh);
    visibilityTarget.removeEventListener('visibilitychange', refresh);
  };
}
