import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getDueCards,
  reconcileDailyRoundIds,
  watchFlashcardDueTimes,
} from '../src/lib/flashcardDueQueue';

const now = 1_800_000_000_000;

beforeEach(() => { vi.useFakeTimers({ now }); });
afterEach(() => { vi.useRealTimers(); });

describe('flashcard due queue', () => {
  it('adds the earliest future card exactly at its due time, then schedules the next', () => {
    const cards = [
      { id: 'later', dueAt: now + 5000 },
      { id: 'next', dueAt: now + 2000 },
      { id: 'already-due', dueAt: now - 1000 },
    ];
    const onQueueChange = vi.fn();
    const stop = watchFlashcardDueTimes(
      cards,
      (time) => onQueueChange(getDueCards(cards, time).map((card) => card.id)),
      new EventTarget(),
      new EventTarget()
    );

    expect(onQueueChange.mock.calls).toEqual([[['already-due']]]);
    vi.advanceTimersByTime(1999);
    expect(onQueueChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(onQueueChange).toHaveBeenLastCalledWith(['already-due', 'next']);
    vi.advanceTimersByTime(3000);
    expect(onQueueChange).toHaveBeenLastCalledWith(['already-due', 'next', 'later']);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('refreshes on focus and visibility changes even when the pending timer has not fired', () => {
    const focus = new EventTarget();
    const visibility = new EventTarget();
    const cards = [{ dueAt: now + 2000 }, { dueAt: now + 5000 }, { dueAt: now + 10000 }];
    const onQueueChange = vi.fn();
    const stop = watchFlashcardDueTimes(
      cards, (time) => onQueueChange(getDueCards(cards, time).length), focus, visibility
    );

    vi.setSystemTime(now + 3000);
    focus.dispatchEvent(new Event('focus'));
    expect(onQueueChange).toHaveBeenLastCalledWith(1);
    vi.setSystemTime(now + 6000);
    visibility.dispatchEvent(new Event('visibilitychange'));
    expect(onQueueChange).toHaveBeenLastCalledWith(2);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    focus.dispatchEvent(new Event('focus'));
    visibility.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(10000);
    expect(vi.getTimerCount()).toBe(0);
    expect(onQueueChange).toHaveBeenCalledTimes(3);
  });

  it('does not arm a timer for an empty queue and handles delays beyond the browser timer limit', () => {
    const focus = new EventTarget();
    const visibility = new EventTarget();
    const empty = watchFlashcardDueTimes([], vi.fn(), focus, visibility);
    expect(getDueCards([], now)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    empty();

    const delay = 2_147_483_647;
    const cards = [{ dueAt: now + delay + 1000 }];
    const onQueueChange = vi.fn();
    const stop = watchFlashcardDueTimes(
      cards, (time) => onQueueChange(getDueCards(cards, time)), focus, visibility
    );
    vi.advanceTimersByTime(delay);
    expect(onQueueChange).toHaveBeenLastCalledWith([]);
    vi.advanceTimersByTime(1000);
    expect(onQueueChange).toHaveBeenLastCalledWith(cards);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('excludes soft-deleted cards from due queue and timers', () => {
    const cards = [
      { id: 'deleted-due', dueAt: now - 1000, deletedAt: now - 500 },
      { id: 'deleted-future', dueAt: now + 1000, deletedAt: now - 200 },
      { id: 'live-future', dueAt: now + 4000, deletedAt: null },
    ];
    const focus = new EventTarget();
    const visibility = new EventTarget();
    const seen: string[][] = [];
    const stop = watchFlashcardDueTimes(
      cards,
      (t) => seen.push(getDueCards(cards, t).map((c) => c.id)),
      focus,
      visibility
    );
    expect(seen).toEqual([[]]);
    vi.advanceTimersByTime(1500);
    expect(seen.length).toBe(1); // 未被已删除的 future 卡唤醒
    vi.advanceTimersByTime(2500);
    expect(seen[seen.length - 1]).toEqual(['live-future']);
    stop();
  });

  it('pins current daily round card order so newly due earlier cards never displace the flipped card', () => {
    const initialDue = [
      { id: 'c2', dueAt: now - 200 },
      { id: 'c3', dueAt: now - 100 },
    ];
    const round1 = reconcileDailyRoundIds([], initialDue, 5);
    expect(round1).toEqual(['c2', 'c3']);

    // 后台同步到达一张更早到期的 c1，但 c2 仍在翻面评选中，不得插队到 c2 前面
    const afterSync = [
      { id: 'c1', dueAt: now - 9000 },
      { id: 'c2', dueAt: now - 200 },
      { id: 'c3', dueAt: now - 100 },
      { id: 'c4', dueAt: now - 50 },
      { id: 'c5', dueAt: now - 10 },
      { id: 'c6', dueAt: now },
    ];
    const round2 = reconcileDailyRoundIds(round1, afterSync, 5);
    expect(round2).toEqual(['c2', 'c3', 'c1', 'c4', 'c5']);
    expect(round2[0]).toBe('c2');
    expect(round2.length).toBe(5);

    // 完成 c2 评分后，c2 移出 due，自动推进到 c3 并补入 c6
    const afterRateC2 = afterSync.filter((c) => c.id !== 'c2');
    const round3 = reconcileDailyRoundIds(round2, afterRateC2, 5);
    expect(round3).toEqual(['c3', 'c1', 'c4', 'c5', 'c6']);
  });
});
