import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Brain,
  CheckCircle2,
  Eye,
  Flame,
  Gavel,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type {
  ArticleProgressRecord,
  ClaimSandboxCase,
  FlashcardRecord,
  FsrsRating,
  MasteryStatus,
  PracticeCompletionRecord,
  StatuteArticle,
} from '../types';
import { previewNextIntervalLabel } from '../lib/fsrs';
import {
  getActiveCards,
  getDueCards,
  reconcileDailyRoundIds,
  watchFlashcardDueTimes,
} from '../lib/flashcardDueQueue';
import { renderClozeSentence, renderFormattedLegalText } from '../lib/formatText';

interface DailyStudyModalProps {
  open: boolean;
  articles: StatuteArticle[];
  progress: Record<number, ArticleProgressRecord>;
  flashcards: Record<string, FlashcardRecord>;
  sandboxes: ClaimSandboxCase[];
  practiceRecords: Record<string, PracticeCompletionRecord>;
  onClose: () => void;
  onReviewCard: (cardId: string, rating: FsrsRating) => void;
  onMarkMastery: (articleNo: number, status: MasteryStatus) => void;
  onJumpToArticle: (articleNo: number) => void;
  onJumpToArenaSandbox: () => void;
}

export const DailyStudyModal: React.FC<DailyStudyModalProps> = ({
  open,
  articles,
  progress,
  flashcards,
  sandboxes,
  practiceRecords,
  onClose,
  onReviewCard,
  onMarkMastery,
  onJumpToArticle,
  onJumpToArenaSandbox,
}) => {
  const [stage, setStage] = useState<1 | 2 | 3>(1);
  const [flipped, setFlipped] = useState(false);
  const [artIdx, setArtIdx] = useState(0);
  const [revealedBlanks, setRevealedBlanks] = useState<Record<string, boolean>>({});
  const [showGuide, setShowGuide] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pinnedRoundIds, setPinnedRoundIds] = useState<string[]>([]);

  const activeCards = useMemo(
    () => getActiveCards(Object.values(flashcards)),
    [flashcards]
  );

  // 动态监听闪卡到期时间、窗口重新聚焦与页面可见性变化；每次重新打开弹窗立即刷新
  useEffect(() => {
    if (!open) return;
    return watchFlashcardDueTimes(activeCards, setNowMs);
  }, [open, activeCards]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const allDueCards = useMemo(
    () => getDueCards(activeCards, nowMs),
    [activeCards, nowMs]
  );

  // 锁定本轮（最多 5 张）ID 顺序，避免后台定时到期/同步插队打乱当前正在翻面的卡片
  useEffect(() => {
    if (!open) {
      setPinnedRoundIds([]);
      setFlipped(false);
      return;
    }
    setPinnedRoundIds((prev) => {
      const next = reconcileDailyRoundIds(prev, allDueCards, 5);
      if (next.length === prev.length && next.every((id, i) => id === prev[i])) {
        return prev;
      }
      return next;
    });
  }, [open, allDueCards]);

  const dueCards = useMemo(() => {
    const byId = new Map(allDueCards.map((c) => [c.id, c]));
    const pinned = pinnedRoundIds
      .map((id) => byId.get(id))
      .filter((c): c is FlashcardRecord => Boolean(c));
    return pinned.length > 0 ? pinned : allDueCards.slice(0, 5);
  }, [allDueCards, pinnedRoundIds]);

  const currentCardId = dueCards[0]?.id ?? null;

  // 当前卡片切换（评分、远端删除或新开一轮）时强制重新遮盖背面
  useEffect(() => {
    setFlipped(false);
  }, [currentCardId, open]);

  // 精选今日 3 条尚未标记“已贯通”的 S 级核心实务条文
  const dailyCoreArticles = useMemo(() => {
    const unmasteredS = articles.filter(
      (a) => a.importanceTier === 'S' && progress[a.articleNo]?.status !== 'mastered'
    );
    return (unmasteredS.length > 0 ? unmasteredS : articles.slice(0, 3)).slice(0, 3);
  }, [articles, progress]);

  const nextUnfinishedSandbox = useMemo(
    () => sandboxes.find((s) => !practiceRecords[s.id]?.completed) || sandboxes[0],
    [sandboxes, practiceRecords]
  );

  if (!open) return null;

  const currentCard = dueCards[0] || null;
  const targetArt = dailyCoreArticles[artIdx] || dailyCoreArticles[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="每日 15 分钟主动研习闭环"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      style={{ backgroundColor: 'var(--backdrop-scrim)' }}
      onClick={onClose}
    >
      <div
        className="desk-search-enter w-full max-w-2xl max-h-[88vh] rounded-[18px] bg-surface shadow-desk border border-line flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部三步闭环进度栏（纸墨/墨夜平实排版） */}
        <div className="px-5 py-4 bg-surface text-ink border-b border-line space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Flame className="w-5 h-5 text-accent shrink-0" />
              <h2 className="font-statute font-bold text-sm sm:text-base truncate">
                每日 15 分钟主动研习闭环
              </h2>
            </div>
            <button
              type="button"
              aria-label="关闭每日研习弹窗"
              onClick={onClose}
              className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-alt"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            {[
              {
                id: 1 as const,
                label:
                  allDueCards.length > dueCards.length
                    ? `① 闪卡 (${dueCards.length}/${allDueCards.length})`
                    : `① 闪卡 (${dueCards.length})`,
                icon: Brain,
              },
              { id: 2 as const, label: '② 核心盲测 (3条)', icon: Sparkles },
              { id: 3 as const, label: '③ 案情微练', icon: Gavel },
            ].map((s) => {
              const Icon = s.icon;
              const active = stage === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStage(s.id)}
                  className={`min-h-[38px] py-2 px-2.5 rounded-lg border font-semibold flex items-center justify-center gap-1.5 transition ${
                    active
                      ? 'bg-accent border-accent text-on-accent'
                      : 'bg-canvas border-line text-muted hover:text-ink hover:bg-surface-alt'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate tabular-nums">{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* 阶段 1：间隔重复闪卡 */}
          {stage === 1 && (
            <div className="space-y-4">
              {!currentCard ? (
                <div className="rounded-2xl bg-emerald-50/60 border border-emerald-200 p-6 text-center space-y-3">
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <div className="font-bold text-slate-900">
                    本组到期记忆闪卡已全部唤醒完成！
                  </div>
                  <button
                    type="button"
                    onClick={() => setStage(2)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-amber-300 text-xs font-bold"
                  >
                    进入第二步：攻克今日 3 条 S 级核心法条 <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-950 font-semibold">
                      {currentCard.cardType} · 第{currentCard.articleNo}条
                    </span>
                    <span className="tabular-nums">
                      本轮最多 5 张 · 剩 {dueCards.length} 张
                      {allDueCards.length > dueCards.length
                        ? `（总到期 ${allDueCards.length} 张）`
                        : ''}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900 text-sm sm:text-base leading-relaxed py-2">
                    {currentCard.front}
                  </div>
                  {!flipped ? (
                    <button
                      type="button"
                      onClick={() => setFlipped(true)}
                      className="w-full py-3 rounded-xl bg-slate-900 text-amber-300 text-xs sm:text-sm font-bold"
                    >
                      先在脑中默背要件，点击翻面核对
                    </button>
                  ) : (
                    <div className="space-y-3 pt-3 border-t border-slate-100">
                      <div className="rounded-xl bg-emerald-50/50 border border-emerald-200 p-3.5 text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed max-h-56 overflow-y-auto">
                        {currentCard.back}
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        {(
                          [
                            { r: 1 as FsrsRating, l: '遗忘重来', cls: 'bg-rose-50 border-rose-200 text-rose-900' },
                            { r: 2 as FsrsRating, l: '略感吃力', cls: 'bg-amber-50 border-amber-200 text-amber-900' },
                            { r: 3 as FsrsRating, l: '准确掌握', cls: 'bg-emerald-50 border-emerald-200 text-emerald-900' },
                            { r: 4 as FsrsRating, l: '烂熟于心', cls: 'bg-indigo-50 border-indigo-200 text-indigo-900' },
                          ] as const
                        ).map((b) => (
                          <button
                            key={b.r}
                            type="button"
                            onClick={() => {
                              setFlipped(false);
                              onReviewCard(currentCard.id, b.r);
                            }}
                            className={`py-2 rounded-xl border text-xs font-bold ${b.cls}`}
                          >
                            <div>{b.l}</div>
                            <div className="text-[10px] font-normal opacity-75">
                              {previewNextIntervalLabel(currentCard, b.r)}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 阶段 2：S 级核心条文主动挖空盲测 */}
          {stage === 2 && targetArt && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5">
                  {dailyCoreArticles.map((a, i) => (
                    <button
                      key={a.articleNo}
                      type="button"
                      onClick={() => {
                        setArtIdx(i);
                        setRevealedBlanks({});
                        setShowGuide(false);
                      }}
                      className={`px-2.5 py-1 rounded-lg font-bold ${
                        i === artIdx
                          ? 'bg-slate-900 text-amber-300'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      第 {i + 1} 条（#{a.articleNo}）
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onJumpToArticle(targetArt.articleNo);
                  }}
                  className="text-indigo-700 hover:underline font-semibold"
                >
                  进入本条完整工作台 →
                </button>
              </div>

              <div className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 bg-slate-50/70">
                <div className="font-bold text-slate-900 text-sm sm:text-base">
                  {targetArt.articleLabel}【{targetArt.summaryTitle}】
                </div>
                <div className="text-sm sm:text-[15px] text-slate-900 leading-relaxed space-y-2">
                  {targetArt.paragraphs.map((p, pIdx) => (
                    <p key={pIdx}>
                      {renderClozeSentence(
                        p.text,
                        `daily-${targetArt.articleNo}-${pIdx}`,
                        revealedBlanks,
                        (k) => setRevealedBlanks((prev) => ({ ...prev, [k]: true }))
                      )}
                    </p>
                  ))}
                </div>
              </div>

              {!showGuide ? (
                <button
                  type="button"
                  onClick={() => setShowGuide(true)}
                  className="w-full py-2.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5"
                >
                  <Eye className="w-4 h-4" />
                  默想完毕，点击核对【诉讼原被告要件 & 非诉合同红线】
                </button>
              ) : (
                <div className="rounded-xl bg-white border border-slate-200 p-4 space-y-2 text-xs sm:text-sm text-slate-800 leading-relaxed">
                  {targetArt.deepGuide ? (
                    <>
                      <div>
                        <strong className="text-rose-900">【诉讼要件】</strong>
                        {renderFormattedLegalText(
                          targetArt.deepGuide.litigationPlaintiffElements[0] || ''
                        )}
                      </div>
                      <div>
                        <strong className="text-slate-900">【核心抗辩】</strong>
                        {renderFormattedLegalText(
                          targetArt.deepGuide.litigationDefensePoints[0] || ''
                        )}
                      </div>
                      <div>
                        <strong className="text-emerald-900">【非诉红线】</strong>
                        {renderFormattedLegalText(
                          targetArt.deepGuide.nonLitigationRedlines[0] || ''
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      {targetArt.autoLitigationTips.map((t, i) => (
                        <div key={i}>• {renderFormattedLegalText(t)}</div>
                      ))}
                      {targetArt.autoNonLitigationTips.map((t, i) => (
                        <div key={`n-${i}`}>• {renderFormattedLegalText(t)}</div>
                      ))}
                    </>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onMarkMastery(targetArt.articleNo, 'focus')}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold"
                >
                  <Star className="w-3.5 h-3.5" /> 标为办案重点（自动生成闪卡）
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onMarkMastery(targetArt.articleNo, 'mastered');
                    if (artIdx < dailyCoreArticles.length - 1) {
                      setArtIdx(artIdx + 1);
                      setRevealedBlanks({});
                      setShowGuide(false);
                    } else {
                      setStage(3);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 已贯通本条，下一步
                </button>
              </div>
            </div>
          )}

          {/* 阶段 3：实战微练 */}
          {stage === 3 && nextUnfinishedSandbox && (
            <div className="rounded-2xl border border-slate-200 p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900 font-bold">
                  今日实战推演：{nextUnfinishedSandbox.category}
                </span>
                <span className="text-slate-500">难度：{nextUnfinishedSandbox.difficulty}</span>
              </div>
              <h3 className="font-bold text-slate-900 text-base">
                {nextUnfinishedSandbox.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                {nextUnfinishedSandbox.facts}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToArenaSandbox();
                }}
                className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5"
              >
                前往办案训练场完成本案原被告请求权勾选推演 <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
