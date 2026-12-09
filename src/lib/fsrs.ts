import type { FlashcardRecord, FsrsRating, SeedFlashcard } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export function createInitialFlashcard(seed: SeedFlashcard): FlashcardRecord {
  return {
    id: seed.id,
    articleNo: seed.articleNo,
    cardType: seed.cardType,
    front: seed.front,
    back: seed.back,
    stability: 0,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    dueAt: 0, // 立即可复习
    updatedAt: 1,
    deletedAt: null,
  };
}

/**
 * 轻量级 FSRS-4.5 核心调度算法实现（纯本地零依赖）
 */
export function scheduleFsrsCard(
  card: FlashcardRecord,
  rating: FsrsRating,
  now: number = Date.now()
): FlashcardRecord {
  let { stability, difficulty, reps, lapses } = card;

  // 更新难度 D in [1, 10]
  const deltaD = -0.8 * (rating - 3);
  difficulty = Math.min(10, Math.max(1, (reps === 0 ? 5.5 - (rating - 3) * 0.9 : difficulty + deltaD)));

  let nextIntervalMs = DAY_MS;

  if (reps === 0) {
    // 首次学习初始稳定性（天）
    const initStabilities: Record<FsrsRating, number> = {
      1: 0.15,
      2: 1.0,
      3: 3.0,
      4: 7.0,
    };
    stability = initStabilities[rating];
    nextIntervalMs = rating === 1 ? 10 * MINUTE_MS : Math.round(stability * DAY_MS);
  } else if (rating === 1) {
    // 遗忘重来
    lapses += 1;
    stability = Math.max(0.25, stability * 0.35);
    nextIntervalMs = 15 * MINUTE_MS;
  } else {
    // 成功回忆：根据难度与反馈评级放大记忆稳定性
    const elapsedDays = card.lastReviewedAt
      ? Math.max(0.2, (now - card.lastReviewedAt) / DAY_MS)
      : stability;
    const retrievability = Math.exp((Math.log(0.9) * elapsedDays) / Math.max(0.2, stability));
    const gradeMultiplier = rating === 2 ? 1.25 : rating === 3 ? 2.2 : 3.4;
    const growth =
      1 +
      ((11 - difficulty) * 0.18 * gradeMultiplier * (1.15 - retrievability * 0.35)) /
        Math.pow(Math.max(0.5, stability), 0.18);
    stability = Math.min(365, Math.max(0.5, stability * growth));
    nextIntervalMs = Math.max(DAY_MS, Math.round(stability * DAY_MS));
  }

  return {
    ...card,
    stability: Number(stability.toFixed(2)),
    difficulty: Number(difficulty.toFixed(2)),
    reps: reps + 1,
    lapses,
    lastReviewedAt: now,
    dueAt: now + nextIntervalMs,
    updatedAt: now,
  };
}

export function previewNextIntervalLabel(card: FlashcardRecord, rating: FsrsRating): string {
  const now = Date.now();
  const next = scheduleFsrsCard(card, rating, now);
  const diffMin = Math.round((next.dueAt - now) / MINUTE_MS);
  if (diffMin < 60) return `${diffMin}分钟`;
  const diffDays = Math.round((next.dueAt - now) / DAY_MS);
  if (diffDays <= 30) return `${diffDays}天`;
  const months = (diffDays / 30).toFixed(1);
  return `${months}个月`;
}
