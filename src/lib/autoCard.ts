import type { CompanionDocItem, FlashcardRecord, StatuteArticle } from '../types';
import { stripMarkdownBold } from './formatText';

/**
 * 零摩擦智能制卡引擎：
 * 当律师将某条《民法典》标记为「⭐ 办案重点」时，若卡池中尚无该条的闪卡，
 * 自动提取该条的构成要件、期间/但书信号、诉讼非诉提示及首条核心司解，合成一张高质量主动回忆闪卡！
 */
export function buildAutoFlashcardForArticle(
  article: StatuteArticle,
  topInterps: CompanionDocItem[],
  now: number = Date.now()
): FlashcardRecord {
  const cues: string[] = [];
  if (article.timeLimits.length > 0) {
    cues.push(`法定期间（共 ${article.timeLimits.length} 处）`);
  }
  if (article.hasProviso) {
    cues.push('但书抗辩例外');
  }
  if (article.isDefaultRule) {
    cues.push('合同特约空间');
  }
  const cueSuffix = cues.length > 0 ? `（重点默想：${cues.join('、')}）` : '';

  const front = `【办案重点速测】《民法典》第${article.articleNo}条【${article.summaryTitle}】的核心规范要件与诉讼/非诉实务要点是什么？${cueSuffix}`;

  const backParts: string[] = [
    `【法条原文】\n${article.fullText}`,
  ];

  if (article.deepGuide) {
    const p1 = article.deepGuide.litigationPlaintiffElements[0];
    const d1 = article.deepGuide.litigationDefensePoints[0];
    const r1 = article.deepGuide.nonLitigationRedlines[0];
    const takeaways = [
      p1 ? `• 原告要件：${stripMarkdownBold(p1)}` : '',
      d1 ? `• 被告抗辩：${stripMarkdownBold(d1)}` : '',
      r1 ? `• 非诉红线：${stripMarkdownBold(r1)}` : '',
    ].filter(Boolean);
    if (takeaways.length > 0) {
      backParts.push(`【诉讼与非诉核心拆解】\n${takeaways.join('\n')}`);
    }
  } else if (article.autoLitigationTips.length > 0 || article.autoNonLitigationTips.length > 0) {
    const tips = [
      ...article.autoLitigationTips.slice(0, 1).map((t) => `• 诉讼提示：${stripMarkdownBold(t)}`),
      ...article.autoNonLitigationTips.slice(0, 1).map((t) => `• 非诉提示：${stripMarkdownBold(t)}`),
    ];
    backParts.push(`【实务要点】\n${tips.join('\n')}`);
  }

  if (topInterps.length > 0) {
    const ji = topInterps[0];
    const snippet = ji.content.length > 180 ? `${ji.content.slice(0, 180)}…` : ji.content;
    backParts.push(`【核心配套司解】《${ji.shortTitle}》${ji.articleLabel}：${snippet}`);
  }

  return {
    id: `card-auto-${article.articleNo}`,
    articleNo: article.articleNo,
    cardType: '⭐ 重点自动卡',
    front,
    back: backParts.join('\n\n'),
    stability: 0,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    dueAt: 0, // 立即可纳入今日复习闭环
    updatedAt: now,
    deletedAt: null,
  };
}
