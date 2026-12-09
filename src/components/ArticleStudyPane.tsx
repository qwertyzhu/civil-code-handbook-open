import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns2,
  Copy,
  ExternalLink,
  Eye,
  FileCheck2,
  GitBranch,
  Gavel,
  Globe,
  HelpCircle,
  Highlighter,
  History,
  Layers,
  Link2,
  PenLine,
  Plus,
  Scale,
  ShieldAlert,
  Sparkles,
  Swords,
  Trash2,
  Type,
} from 'lucide-react';
import type {
  AuthoritativeCase,
  CitationCartItem,
  CompanionDocItem,
  CompanionLegalDoc,
  MasteryStatus,
  NoteCategory,
  StatuteArticle,
  StatuteHighlightRecord,
  ThematicRoute,
  UserNoteRecord,
} from '../types';
import {
  formatCourtInterpCitation,
  formatCourtStatuteCitation,
  groupLegalClauses,
  renderClozeSentence,
  renderFormattedLegalText,
  renderStatuteSentence,
} from '../lib/formatText';
import { getOldLawMappingsForCivilArticle } from '../lib/oldLawMap';
import { isOfficialPortalHomepage, resolveStatuteStatus } from '../lib/statuteVersion';

interface ArticleStudyPaneProps {
  article: StatuteArticle;
  splitCompanionOpen?: boolean;
  articlesByNo: Map<number, StatuteArticle>;
  companionItemsById: Map<string, CompanionDocItem>;
  companionDocsById: Map<string, CompanionLegalDoc>;
  allCases: AuthoritativeCase[];
  mastery: MasteryStatus;
  notes: UserNoteRecord[];
  allActiveNotes: UserNoteRecord[];
  highlights: StatuteHighlightRecord[];
  cartKeys: Set<string>;
  quoteInject?: { id: string; quote: string } | null;
  focusCaseRequest?: { id: string; caseId: string } | null;
  activeRoute: ThematicRoute | null;
  historyBackArticleNo: number | null;
  onSelectArticle: (articleNo: number, pushHistory?: boolean) => void;
  onOpenCompanionDoc: (docId: string, highlightItemId?: string) => void;
  onOpenSplitCompanion: (docId: string, highlightItemId?: string) => void;
  onToggleCartItem: (item: CitationCartItem) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onPopHistory: () => void;
  onExitRoute: () => void;
  onChangeMastery: (articleNo: number, status: MasteryStatus) => void;
  onSaveNote: (
    articleNo: number,
    category: NoteCategory,
    title: string,
    content: string,
    sourceUrl?: string,
    existingId?: string
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onCreateFlashcard: (articleNo: number, cardType: string, front: string, back: string) => void;
  onAskAiArticle: (article: StatuteArticle) => void;
  onAskAiCompanionItem: (item: CompanionDocItem) => void;
  asOfDate?: string;
}

const MASTERY_META: { value: MasteryStatus; label: string; activeCls: string }[] = [
  { value: 'unread', label: '未读', activeCls: 'bg-surface border border-line text-ink font-semibold' },
  { value: 'studying', label: '研习中', activeCls: 'bg-surface-alt border border-line text-ink font-semibold' },
  { value: 'focus', label: '重点', activeCls: 'bg-accent-soft border border-accent/40 text-accent font-semibold' },
  { value: 'mastered', label: '已贯通', activeCls: 'bg-good-bg border border-good-line text-good font-semibold' },
];

/**
 * 将笔记中的 [[585]] 或 [[第585条]] 渲染为可点击双链按钮
 */
function renderBiLinkedText(
  text: string,
  articlesByNo: Map<number, StatuteArticle>,
  onJump: (no: number) => void
) {
  const parts = text.split(/(\[\[\s*(?:第)?\d{1,4}(?:条)?\s*\]\])/g);
  return parts.map((part, idx) => {
    const m = part.match(/^\[\[\s*(?:第)?(\d{1,4})(?:条)?\s*\]\]$/);
    if (m) {
      const targetNo = Number(m[1]);
      const targetArt = articlesByNo.get(targetNo);
      return (
        <button
          key={idx}
          onClick={() => onJump(targetNo)}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 rounded bg-amber-100 text-amber-900 hover:bg-amber-200 text-xs font-semibold transition"
          title={targetArt ? `第${targetNo}条：${targetArt.summaryTitle}` : `跳转第${targetNo}条`}
        >
          <Link2 className="w-3 h-3" />第{targetNo}条
          {targetArt ? `·${targetArt.summaryTitle.slice(0, 6)}` : ''}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const ArticleStudyPane: React.FC<ArticleStudyPaneProps> = ({
  article,
  splitCompanionOpen = false,
  articlesByNo,
  companionItemsById,
  companionDocsById,
  allCases,
  mastery,
  notes,
  allActiveNotes,
  highlights,
  cartKeys,
  quoteInject,
  focusCaseRequest,
  activeRoute,
  historyBackArticleNo,
  onSelectArticle,
  onOpenCompanionDoc,
  onOpenSplitCompanion,
  onToggleCartItem,
  onDeleteHighlight,
  onPopHistory,
  onExitRoute,
  onChangeMastery,
  onSaveNote,
  onDeleteNote,
  onCreateFlashcard,
  onAskAiArticle,
  onAskAiCompanionItem,
  asOfDate,
}) => {
  const [showAllInterps, setShowAllInterps] = useState(false);
  const [noteCategory, setNoteCategory] = useState<NoteCategory>('诉讼要件/代理词');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteSourceUrl, setNoteSourceUrl] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteEditorOpen, setNoteEditorOpen] = useState(false);
  const [showCardModal, setShowCardModal] = useState(false);
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardCreatedToast, setCardCreatedToast] = useState(false);
  const [verifyToast, setVerifyToast] = useState<string | null>(null);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);
  const [highlightedCaseId, setHighlightedCaseId] = useState<string | null>(null);
  const [highlightSignals, setHighlightSignals] = useState(true);
  const [clozeMode, setClozeMode] = useState(false);
  const [revealedBlanks, setRevealedBlanks] = useState<Record<string, boolean>>({});
  const [largeFont, setLargeFont] = useState(false);
  const [immersiveMode, setImmersiveMode] = useState(false);
  const [immersiveGuideRevealed, setImmersiveGuideRevealed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  const oldLawEntries = useMemo(
    () => getOldLawMappingsForCivilArticle(article.articleNo),
    [article.articleNo]
  );

  const articleHighlights = useMemo(
    () =>
      highlights.filter(
        (h) => h.targetKind === 'civil' && h.articleNo === article.articleNo && !h.deletedAt
      ),
    [highlights, article.articleNo]
  );

  // 切换条文时自动重置局部编辑态与展开态，防止误将旧条文编辑中的笔记保存到新条文下
  useEffect(() => {
    setEditingNoteId(null);
    setNoteEditorOpen(false);
    setNoteTitle('');
    setNoteContent('');
    setNoteSourceUrl('');
    setShowAllInterps(false);
    setExpandedCaseId(
      focusCaseRequest && article.cases.some((c) => c.id === focusCaseRequest.caseId)
        ? focusCaseRequest.caseId
        : null
    );
    setRevealedBlanks({});
    setImmersiveGuideRevealed(false);
  }, [article.articleNo]);

  // 响应来自 AI 引证按钮的具体案例定位请求：展开全文并滚动高亮对应案例卡片
  useEffect(() => {
    if (!focusCaseRequest?.caseId) return;
    if (!article.cases.some((c) => c.id === focusCaseRequest.caseId)) return;
    const targetId = focusCaseRequest.caseId;
    setExpandedCaseId(targetId);
    setHighlightedCaseId(targetId);
    const scrollTimer = setTimeout(() => {
      document.getElementById(`case-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    const clearTimer = setTimeout(() => {
      setHighlightedCaseId((curr) => (curr === targetId ? null : curr));
    }, 2400);
    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [focusCaseRequest?.id, article.articleNo]);

  useEffect(() => {
    if (!quoteInject?.quote) return;
    setNoteEditorOpen(true);
    setNoteContent((prev) =>
      prev.trim() ? `${prev}\n> 「${quoteInject.quote}」\n` : `> 「${quoteInject.quote}」\n`
    );
    setTimeout(() => {
      document.getElementById('sec-notes')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      noteInputRef.current?.focus();
    }, 60);
  }, [quoteInject?.id]);

  useEffect(() => {
    if (!showCardModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowCardModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCardModal]);

  const scrollToSection = (secId: string) => {
    document.getElementById(secId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openExternalVerify = async (url: string, queryToCopy?: string, label?: string) => {
    if (queryToCopy) {
      try {
        await navigator.clipboard.writeText(queryToCopy);
        setVerifyToast(`已自动复制检索词「${queryToCopy}」，在打开的官方页直接粘贴即可核验`);
        setTimeout(() => setVerifyToast(null), 3500);
      } catch {
        // ignore
      }
    } else if (label) {
      setVerifyToast(`正在浏览器打开：${label}`);
      setTimeout(() => setVerifyToast(null), 2000);
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const clauseGroups = useMemo(
    () => groupLegalClauses(article.paragraphs),
    [article.paragraphs]
  );

  const copyCitation = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  // 计算当前跨编专题路线中的位置
  const routeStepInfo = useMemo(() => {
    if (!activeRoute) return null;
    const idx = activeRoute.steps.findIndex((s) => s.articleNo === article.articleNo);
    if (idx === -1) return null;
    return {
      index: idx,
      total: activeRoute.steps.length,
      current: activeRoute.steps[idx],
      prev: idx > 0 ? activeRoute.steps[idx - 1] : null,
      next: idx < activeRoute.steps.length - 1 ? activeRoute.steps[idx + 1] : null,
    };
  }, [activeRoute, article.articleNo]);

  // 反向双链：在其他条文笔记中通过 [[当前条号]] 引用了本条的笔记
  const backlinkNotes = useMemo(
    () =>
      allActiveNotes.filter(
        (n) => n.articleNo !== article.articleNo && n.linkedArticles.includes(article.articleNo)
      ),
    [allActiveNotes, article.articleNo]
  );

  // 完整案例对象匹配
  const detailedCases = useMemo(() => {
    const ids = new Set(article.cases.map((c) => c.id));
    return allCases.filter((c) => ids.has(c.id));
  }, [article.cases, allCases]);

  // 解析挂载的司法解释条文、跨法域单行法条文及本章必读配套法规全书
  const resolvedInterps = useMemo(() => {
    return (article.judicialInterpRefs || [])
      .map((ref) => {
        const item = companionItemsById.get(ref.id);
        return item ? { ...item, isExplicitCite: ref.isExplicitCite } : null;
      })
      .filter((x): x is CompanionDocItem => x !== null);
  }, [article.judicialInterpRefs, companionItemsById]);

  const resolvedSisterItems = useMemo(() => {
    return (article.sisterLawRefs || [])
      .map((id) => companionItemsById.get(id) || null)
      .filter((x): x is CompanionDocItem => x !== null);
  }, [article.sisterLawRefs, companionItemsById]);

  const chapterCompanionDocs = useMemo(() => {
    return (article.chapterCompanionDocIds || [])
      .map((id) => companionDocsById.get(id) || null)
      .filter((x): x is CompanionLegalDoc => x !== null);
  }, [article.chapterCompanionDocIds, companionDocsById]);

  const displayedInterps = showAllInterps
    ? resolvedInterps
    : resolvedInterps.slice(0, 4);

  const handleOpenQuickCard = () => {
    setCardFront(`《民法典》第${article.articleNo}条【${article.summaryTitle}】的核心规则与实务适用要点是什么？`);
    const interpSummary = resolvedInterps[0]
      ? `\n\n【关联司解】《${resolvedInterps[0].shortTitle}》${resolvedInterps[0].articleLabel}：${resolvedInterps[0].content.slice(0, 140)}…`
      : '';
    setCardBack(`${article.fullText}${interpSummary}`);
    setShowCardModal(true);
  };

  const submitNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    onSaveNote(
      article.articleNo,
      noteCategory,
      noteTitle.trim(),
      noteContent.trim(),
      noteSourceUrl.trim() || undefined,
      editingNoteId || undefined
    );
    setNoteTitle('');
    setNoteContent('');
    setNoteSourceUrl('');
    setEditingNoteId(null);
    setNoteEditorOpen(false);
  };

  return (
    <div
      className={
        splitCompanionOpen
          ? 'grid grid-cols-1 gap-5 pb-20 lg:pb-8'
          : 'grid grid-cols-1 xl:grid-cols-12 gap-5 pb-20 lg:pb-8'
      }
    >
      {/* 中左主栏：法条解构 + 司法解释同屏联动 + 诉讼/非诉要件拆解 */}
      <div className={splitCompanionOpen ? 'min-w-0 space-y-5' : 'xl:col-span-8 min-w-0 space-y-5'}>
        {/* 若处于跨编实务专题路线中，顶部显示专题导引接力条 */}
        {activeRoute && routeStepInfo && (
          <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white p-4 shadow-md border border-amber-500/30">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-xs text-amber-300 font-semibold">
                <GitBranch className="w-4 h-4" />
                <span>
                  跨编专题串联研习中：{activeRoute.title}（第 {routeStepInfo.index + 1} /{' '}
                  {routeStepInfo.total} 站 · {routeStepInfo.current.role}）
                </span>
              </div>
              <button
                onClick={onExitRoute}
                className="text-xs text-slate-300 hover:text-white underline"
              >
                退出专题模式
              </button>
            </div>
            <p className="text-xs text-slate-200 mt-1.5 leading-relaxed">
              💡 本站串联要义：{routeStepInfo.current.note}
            </p>
            <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-slate-700/80 text-xs">
              {routeStepInfo.prev ? (
                <button
                  onClick={() => onSelectArticle(routeStepInfo.prev!.articleNo)}
                  className="inline-flex items-center gap-1 text-amber-200 hover:text-amber-100 font-medium"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> 上一站：第{routeStepInfo.prev.articleNo}条（
                  {routeStepInfo.prev.role}）
                </button>
              ) : (
                <span className="text-slate-500">专题起点</span>
              )}
              {routeStepInfo.next ? (
                <button
                  onClick={() => onSelectArticle(routeStepInfo.next!.articleNo)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 transition"
                >
                  下一站：第{routeStepInfo.next.articleNo}条（{routeStepInfo.next.role}）
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="text-emerald-400 font-semibold">🎉 已抵达专题终点</span>
              )}
            </div>
          </div>
        )}

        {/* 案头书精读主卡：面包屑 → 语义标题 → 法条原文（工具条退居正文下方） */}
        <div className="rounded-[14px] bg-surface border border-line p-5 sm:p-8 lg:p-9">
          {/* 1. 章节面包屑与前后翻条 */}
          <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-muted pb-3.5 border-b border-line">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              {historyBackArticleNo && (
                <button
                  type="button"
                  onClick={onPopHistory}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-soft text-accent font-medium hover:opacity-90 mr-1"
                >
                  <ArrowLeft className="w-3 h-3" /> 返回第{historyBackArticleNo}条
                </button>
              )}
              <span className="font-medium text-ink">{article.bookTitle}</span>
              {article.partTitle && (
                <>
                  <span aria-hidden="true">/</span>
                  <span>{article.partTitle}</span>
                </>
              )}
              {article.chapterTitle && (
                <>
                  <span aria-hidden="true">/</span>
                  <span>{article.chapterTitle}</span>
                </>
              )}
              {article.sectionTitle && (
                <>
                  <span aria-hidden="true">/</span>
                  <span>{article.sectionTitle}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={article.articleNo <= 1}
                onClick={() => onSelectArticle(article.articleNo - 1, false)}
                className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line text-ink hover:bg-surface-alt disabled:opacity-35 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> 上一条
              </button>
              <button
                type="button"
                disabled={article.articleNo >= 1260}
                onClick={() => onSelectArticle(article.articleNo + 1, false)}
                className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line text-ink hover:bg-surface-alt disabled:opacity-35 transition"
              >
                下一条 <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 2. 语义页标题 + 精简状态（仅保留条号与掌握度，不压迫原文） */}
          <div className="mt-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap text-xs">
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-accent-soft text-accent border border-accent/25 font-semibold tracking-wide tabular-nums">
                  {article.articleLabel} · #{article.articleNo}
                </span>
                <span className="text-muted">
                  {article.importanceTier === 'S'
                    ? 'S级核心'
                    : article.importanceTier === 'A'
                    ? 'A级高频'
                    : 'B级体系'}
                  {' · '}
                  {article.normCategory}
                </span>
                {article.timeLimits.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-warn font-medium">
                    <Clock className="w-3 h-3" /> {article.timeLimits.join(' / ')}
                  </span>
                )}
              </div>
              <h1 className="font-statute text-[28px] sm:text-[36px] font-bold text-ink leading-[1.28] tracking-tight">
                {article.summaryTitle}
              </h1>
            </div>

            <div className="inline-flex rounded-lg bg-canvas border border-line p-0.5 gap-0.5 shrink-0 self-start sm:self-end">
              {MASTERY_META.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => onChangeMastery(article.articleNo, m.value)}
                  className={`desk-stamp-pop px-2.5 py-1 rounded-md text-xs transition whitespace-nowrap ${
                    mastery === m.value
                      ? m.activeCls
                      : 'text-muted hover:text-ink border border-transparent'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. 法条原文首屏优先展示（宋体 / 17–18px / 1.9 行高 / 34–42 全角字行宽，原文逐字不变） */}
          <div
            data-statute-zone="civil"
            data-article-no={article.articleNo}
            className="mt-6 pt-6 border-t border-line space-y-5 max-w-[44em]"
          >
            {clauseGroups.map((cg) => {
              const clauseCopyId = `clause-${cg.clauseIndex}`;
              return (
                <div
                  key={cg.clauseIndex}
                  className={`font-statute text-ink space-y-2.5 ${
                    largeFont || immersiveMode
                      ? 'text-[19px] sm:text-[20px] leading-[1.95]'
                      : 'text-[17px] sm:text-[18px] leading-[1.9]'
                  }`}
                >
                  <div className="flex items-start gap-3 group">
                    {clauseGroups.length > 1 && (
                      <span
                        title={cg.clauseLabel}
                        className="font-sans inline-flex items-center justify-center px-1.5 h-5 rounded bg-surface-alt border border-line text-muted text-[11px] font-medium shrink-0 mt-2 tabular-nums"
                      >
                        {cg.clauseIndex}款
                      </span>
                    )}
                    <div className="flex-1">
                      {clozeMode
                        ? renderClozeSentence(
                            cg.mainText,
                            `art-${article.articleNo}-c${cg.clauseIndex}`,
                            revealedBlanks,
                            (k) => setRevealedBlanks((prev) => ({ ...prev, [k]: true }))
                          )
                        : renderStatuteSentence(
                            cg.mainText,
                            article.articleNo,
                            highlightSignals,
                            (no) => onSelectArticle(no, true),
                            {
                              sourceKind: 'civil',
                              userHighlights: articleHighlights,
                            }
                          )}
                      {clauseGroups.length > 1 && !immersiveMode && (
                        <button
                          type="button"
                          onClick={() =>
                            copyCitation(
                              clauseCopyId,
                              formatCourtStatuteCitation(article, cg, clauseGroups.length)
                            )
                          }
                          className="font-sans ml-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-canvas hover:bg-accent-soft border border-line text-[11px] text-muted hover:text-accent align-middle transition"
                        >
                          {copiedKey === clauseCopyId ? '✓ 已引本款' : `引${cg.clauseLabel}`}
                        </button>
                      )}
                    </div>
                  </div>

                  {cg.subItems.length > 0 && (
                    <div className="pl-5 sm:pl-9 space-y-2 text-ink/95">
                      {cg.subItems.map((sub, sIdx) => (
                        <div key={sIdx}>
                          {clozeMode
                            ? renderClozeSentence(
                                sub,
                                `art-${article.articleNo}-c${cg.clauseIndex}-s${sIdx}`,
                                revealedBlanks,
                                (k) => setRevealedBlanks((prev) => ({ ...prev, [k]: true }))
                              )
                            : renderStatuteSentence(
                                sub,
                                article.articleNo,
                                highlightSignals,
                                (no) => onSelectArticle(no, true),
                                {
                                  sourceKind: 'civil',
                                  userHighlights: articleHighlights,
                                }
                              )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* 划词提示与当前法条荧光笔划线清单 */}
            {articleHighlights.length > 0 ? (
              <div className="pt-3 border-t border-line space-y-1.5 font-sans">
                <div className="text-[11px] font-semibold text-muted flex items-center gap-1">
                  <Highlighter className="w-3 h-3 text-accent" />
                  本条个人荧光划线（{articleHighlights.length} 处 · 选中原文任意字句可新增）：
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {articleHighlights.map((hl) => (
                    <span
                      key={hl.id}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs ${
                        hl.color === 'rose'
                          ? 'bg-accent-soft text-accent'
                          : 'bg-warn-bg text-warn'
                      }`}
                    >
                      <span className="truncate max-w-[260px]">“{hl.quote}”</span>
                      <button
                        type="button"
                        onClick={() => onDeleteHighlight(hl.id)}
                        className="text-muted hover:text-accent ml-0.5"
                        title="取消此划线"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="pt-2 text-[11px] text-muted font-sans">
                划选上方任意原文词句，可快捷划线、摘录批注或针对该句发起 AI 问答。
              </div>
            )}
          </div>

          {/* 4. 正文下方克制操作条（不抢占首屏原文） */}
          <div className="mt-6 pt-4 border-t border-line flex items-center justify-between gap-2.5 flex-wrap text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => copyCitation('full-art', formatCourtStatuteCitation(article))}
                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-canvas hover:bg-surface-alt border border-line text-ink font-medium transition"
                title="复制符合法院诉讼文书排版规范的完整引文"
              >
                {copiedKey === 'full-art' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-good" /> 已复制引文
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-muted" /> 复制引文
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  onToggleCartItem({
                    key: `civil-${article.articleNo}`,
                    kind: 'civil',
                    articleNo: article.articleNo,
                    shortLabel: `《民法典》第${article.articleNo}条`,
                    formalRef: `《中华人民共和国民法典》${article.articleLabel}`,
                    fullCitation: formatCourtStatuteCitation(article),
                    summaryHint: article.summaryTitle,
                  })
                }
                className={`desk-stamp-pop min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-medium transition ${
                  cartKeys.has(`civil-${article.articleNo}`)
                    ? 'bg-accent-soft border-accent/40 text-accent font-semibold'
                    : 'bg-canvas hover:bg-surface-alt border-line text-ink'
                }`}
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                {cartKeys.has(`civil-${article.articleNo}`) ? '已在引文篮' : '+ 引文篮'}
              </button>

              <button
                type="button"
                onClick={() => onAskAiArticle(article)}
                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-accent hover:bg-accent-hover text-on-accent font-semibold transition"
              >
                <Sparkles className="w-3.5 h-3.5" /> AI 解析本条
              </button>

              <button
                type="button"
                onClick={handleOpenQuickCard}
                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-canvas hover:bg-surface-alt border border-line text-muted hover:text-ink font-medium transition"
              >
                转闪卡
              </button>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <div className="inline-flex rounded-lg bg-canvas border border-line p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setImmersiveMode(false)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition ${
                    !immersiveMode
                      ? 'bg-surface border border-line text-ink font-semibold'
                      : 'text-muted hover:text-ink border border-transparent'
                  }`}
                >
                  <Swords className="w-3 h-3" /> 实战
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImmersiveMode(true);
                    setImmersiveGuideRevealed(false);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition ${
                    immersiveMode
                      ? 'bg-surface border border-line text-ink font-semibold'
                      : 'text-muted hover:text-ink border border-transparent'
                  }`}
                >
                  <Brain className="w-3 h-3" /> 沉浸
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setClozeMode((v) => !v);
                  setRevealedBlanks({});
                }}
                className={`min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition ${
                  clozeMode
                    ? 'bg-accent-soft border-accent/40 text-accent font-semibold'
                    : 'bg-canvas border-line text-muted hover:text-ink'
                }`}
              >
                <HelpCircle className="w-3 h-3" />
                {clozeMode ? '退默写' : '挖空'}
              </button>
              <button
                type="button"
                onClick={() => setHighlightSignals((v) => !v)}
                className={`min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition ${
                  highlightSignals
                    ? 'bg-surface-alt border-line text-ink'
                    : 'bg-canvas border-line text-muted'
                }`}
              >
                <Eye className="w-3 h-3" />
                {highlightSignals ? '高亮开' : '高亮关'}
              </button>
              <button
                type="button"
                onClick={() => setLargeFont((v) => !v)}
                className={`min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition ${
                  largeFont
                    ? 'bg-surface-alt border-line text-ink font-semibold'
                    : 'bg-canvas border-line text-muted'
                }`}
              >
                <Type className="w-3 h-3" />
                {largeFont ? '大字' : '标准'}
              </button>

              {!immersiveMode && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      openExternalVerify(
                        'https://flk.npc.gov.cn/detail?id=ff808081729d1efe01729d50b5c500bf&title=%E4%B8%AD%E5%8D%8E%E4%BA%BA%E6%B0%91%E5%85%B1%E5%92%8C%E5%9B%BD%E6%B0%91%E6%B3%95%E5%85%B8',
                        `中华人民共和国民法典 ${article.articleLabel}`,
                        '国家法律法规数据库'
                      )
                    }
                    className="min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-canvas hover:bg-surface-alt border border-line text-muted hover:text-ink text-[11px] transition"
                    title="复制条号并打开国家法律法规数据库核对官方原文"
                  >
                    <Globe className="w-3 h-3" /> 法规库↗
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openExternalVerify(
                        'https://rmfyalk.court.gov.cn/',
                        `民法典${article.articleLabel} ${article.summaryTitle.slice(0, 6)}`,
                        '人民法院案例库'
                      )
                    }
                    className="min-h-[30px] inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-canvas hover:bg-surface-alt border border-line text-muted hover:text-ink text-[11px] transition"
                    title="复制检索词并前往人民法院案例库检索参考案例"
                  >
                    <ExternalLink className="w-3 h-3" /> 案例库↗
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 5. 规范属性微注与旧法沿革提示 */}
          {(article.isDefaultRule || article.hasProviso || article.hasGoodFaith) && (
            <div className="mt-3 flex items-center gap-2 flex-wrap text-[11px] text-muted">
              {article.isDefaultRule && (
                <span className="px-2 py-0.5 rounded bg-good-bg text-good border border-good-line">
                  非诉可特约（约定优先）
                </span>
              )}
              {article.hasProviso && (
                <span className="px-2 py-0.5 rounded bg-surface-alt text-ink border border-line">
                  含但书抗辩出口
                </span>
              )}
              {article.hasGoodFaith && (
                <span className="px-2 py-0.5 rounded bg-surface-alt text-ink border border-line">
                  涉善意相对人保护
                </span>
              )}
            </div>
          )}

          {oldLawEntries.length > 0 && !immersiveMode && (
            <div className="mt-3 space-y-1.5">
              {oldLawEntries.map((oe, oIdx) => (
                <div
                  key={oIdx}
                  className={`rounded-lg px-3 py-2 text-[11px] leading-relaxed flex items-start gap-1.5 border ${
                    oe.changeTag === '重大反转'
                      ? 'bg-accent-soft border-accent/35 text-ink'
                      : 'bg-canvas border-line text-muted'
                  }`}
                >
                  <History className="w-3.5 h-3.5 shrink-0 mt-0.5 text-warn" />
                  <span>
                    <strong className="text-ink">
                      [{oe.changeTag}] 原《{oe.oldLawName}》第{oe.oldArticleNo}条沿革：
                    </strong>
                    {oe.evolutionNote}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* 交叉引用双向图谱条 */}
          {(article.cites.length > 0 || article.citedBy.length > 0) && (
            <div className="mt-4 pt-3.5 border-t border-slate-100 space-y-2 text-xs">
              {article.cites.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-slate-500 font-medium inline-flex items-center gap-1">
                    <Link2 className="w-3.5 h-3.5 text-amber-600" /> 本条准用/关联条文：
                  </span>
                  {article.cites.map((no) => {
                    const refArt = articlesByNo.get(no);
                    return (
                      <button
                        key={no}
                        onClick={() => onSelectArticle(no, true)}
                        className="px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 font-medium transition"
                      >
                        第{no}条{refArt ? `·${refArt.summaryTitle.slice(0, 8)}` : ''}
                      </button>
                    );
                  })}
                </div>
              )}
              {article.citedBy.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-slate-500 font-medium inline-flex items-center gap-1">
                    <GitBranch className="w-3.5 h-3.5 text-indigo-600" /> 引用本条的其他法条：
                  </span>
                  {article.citedBy.map((no) => {
                    const refArt = articlesByNo.get(no);
                    return (
                      <button
                        key={no}
                        onClick={() => onSelectArticle(no, true)}
                        className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200/80 font-medium transition"
                      >
                        第{no}条{refArt ? `·${refArt.summaryTitle.slice(0, 8)}` : ''}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {/* 认知研习锚点直达栏（读完条文一键定位实务要件、对应司解、指导案例或写笔记） */}
          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-1.5 flex-wrap text-xs">
            <span className="text-slate-400 font-medium mr-0.5">本条速跳：</span>
            <button
              type="button"
              onClick={() => scrollToSection('sec-practice-guide')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-700 hover:text-amber-950 font-semibold transition"
            >
              ⚔️ 诉讼与非诉拆解
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('sec-companion-interps')}
              className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-semibold transition"
            >
              ⚖️ 对应司解 ({resolvedInterps.length})
              {resolvedSisterItems.length > 0 ? ` · 关联法 (${resolvedSisterItems.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('sec-cases')}
              className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 font-semibold transition"
            >
              📚 指导案例 ({detailedCases.length})
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('sec-notes')}
              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold transition"
            >
              ✍️ 办案笔记 ({notes.length})
            </button>
          </div>
        </div>

        {/* 维度②（紧跟法条原文）：诉讼攻防要件 vs 非诉合同审查红线（符合“读法条→拆要件→看风控”认知动线） */}
        <div
          id="sec-practice-guide"
          className="scroll-mt-18 rounded-2xl bg-white border border-slate-200/90 shadow-xs p-4 sm:p-6"
        >
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Gavel className="w-5 h-5 text-amber-600" />
              <h2 className="font-bold text-slate-900 text-base">
                理论与实务融合：诉讼攻防要件 & 非诉审查红线
              </h2>
            </div>
            {article.deepGuide && (
              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-semibold">
                深度办案精解
              </span>
            )}
          </div>

          {immersiveMode && !immersiveGuideRevealed ? (
            <button
              type="button"
              onClick={() => setImmersiveGuideRevealed(true)}
              className="w-full py-6 px-4 rounded-xl bg-amber-50/70 hover:bg-amber-100/70 border border-dashed border-amber-300 text-center space-y-1.5 transition cursor-pointer"
            >
              <div className="text-xs sm:text-sm font-bold text-amber-950 flex items-center justify-center gap-1.5">
                <Brain className="w-4 h-4 text-amber-600" />
                沉浸主动思考闸门（防止“看答案产生假性懂感”）
              </div>
              <p className="text-xs text-slate-600">
                请先在脑中独立拆解本条的：① 原告请求权构成要件与举证责任、② 被告抗辩切入点、③ 合同起草红线，想好后点击此处展开核对！
              </p>
            </button>
          ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 左卡：诉讼攻防视角 */}
            <div className="rounded-xl bg-rose-50/40 border border-rose-200/70 p-4 space-y-3">
              <div className="flex items-center gap-1.5 font-bold text-rose-950 text-sm">
                <ShieldAlert className="w-4 h-4 text-rose-600" />
                <span>诉讼实务视角（要件事实与举证抗辩）</span>
              </div>
              {article.deepGuide ? (
                <div className="space-y-3 text-xs sm:text-sm text-slate-800 leading-relaxed">
                  <div>
                    <div className="font-semibold text-rose-900 mb-1">
                      【原告主张要件与举证】
                    </div>
                    <ul className="list-disc pl-4 space-y-1">
                      {article.deepGuide.litigationPlaintiffElements.map((it, i) => (
                        <li key={i}>{renderFormattedLegalText(it)}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-900 mb-1">
                      【被告核心抗辩与反证切入】
                    </div>
                    <ul className="list-disc pl-4 space-y-1">
                      {article.deepGuide.litigationDefensePoints.map((it, i) => (
                        <li key={i}>{renderFormattedLegalText(it)}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <ul className="list-disc pl-4 space-y-1.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
                  {article.autoLitigationTips.length > 0 ? (
                    article.autoLitigationTips.map((tip, i) => (
                      <li key={i}>{renderFormattedLegalText(tip)}</li>
                    ))
                  ) : (
                    <li>作为体系辅助或定义性条文，诉讼中应结合具体请求权基础条文协同援引。</li>
                  )}
                </ul>
              )}
            </div>

            {/* 右卡：非诉风控与合同审查视角 */}
            <div className="rounded-xl bg-emerald-50/45 border border-emerald-200/70 p-4 space-y-3">
              <div className="flex items-center gap-1.5 font-bold text-emerald-950 text-sm">
                <FileCheck2 className="w-4 h-4 text-emerald-600" />
                <span>非诉实务视角（合同起草与风控红线）</span>
              </div>
              {article.deepGuide ? (
                <ul className="list-disc pl-4 space-y-1.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
                  {article.deepGuide.nonLitigationRedlines.map((it, i) => (
                    <li key={i}>{renderFormattedLegalText(it)}</li>
                  ))}
                </ul>
              ) : (
                <ul className="list-disc pl-4 space-y-1.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
                  {article.autoNonLitigationTips.map((tip, i) => (
                    <li key={i}>{renderFormattedLegalText(tip)}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {article.deepGuide?.legislativeEvolution && (
            <div className="mt-4 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <span className="font-bold text-slate-900">📚 立法沿革与教义学定位：</span>
              {article.deepGuide.legislativeEvolution}
            </div>
          )}
          </>
          )}
        </div>

        {/* 维度③：大民法体系同屏联动（优先展示本条精准对应司解，其次跨法域单行法，底部附本章法规全书胶囊） */}
        <div
          id="sec-companion-interps"
          className="scroll-mt-18 rounded-2xl bg-white border border-slate-200/90 shadow-xs p-4 sm:p-6 space-y-5"
        >
          {/* 翼一：本条直接挂接的最高法司法解释条文同屏对照 */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale className="w-5 h-5 text-indigo-600" />
                <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                  本条精准对应最高法司法解释条文
                </h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-800">
                  {resolvedInterps.length} 条
                </span>
              </div>
            </div>

            {resolvedInterps.length === 0 ? (
              <p className="text-xs text-slate-500 leading-relaxed">
                本条属于体系基础或定义性规定，无单独点名的细化条文；你可直接点击下方胶囊进入<strong>本章配套司法解释或关联单行法</strong>按体系通读。
              </p>
            ) : (
              <div className="space-y-3">
                {displayedInterps.map((ji) => (
                  <div
                    key={ji.id}
                    className="rounded-xl border border-indigo-100 bg-indigo-50/35 p-3.5 sm:p-4"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onOpenCompanionDoc(ji.docId, ji.id)}
                          className="font-bold text-indigo-950 hover:text-amber-800 hover:underline text-xs sm:text-sm text-left"
                          title="点击打开该部司法解释全文并定位到此条上下文"
                        >
                          《{ji.shortTitle}》{ji.articleLabel} ↗
                        </button>
                        <span className="text-[11px] text-slate-500">{ji.docNo}</span>
                        {ji.sectionTitle && (
                          <span className="px-1.5 py-0.5 rounded bg-white text-slate-600 text-[11px] border border-slate-200">
                            {ji.sectionTitle}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onOpenSplitCompanion(ji.docId, ji.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition"
                          title="不离开当前法条，在右侧滑出整部司法解释并排对照研读"
                        >
                          <Columns2 className="w-3 h-3" /> 同屏对照
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onToggleCartItem({
                              key: `comp-${ji.id}`,
                              kind: 'companion',
                              companionDocId: ji.docId,
                              companionItemId: ji.id,
                              shortLabel: `《${ji.shortTitle}》${ji.articleLabel}`,
                              formalRef: `《${(ji.fullTitle || ji.shortTitle).replace(
                                /^《|》$/g,
                                ''
                              )}》${ji.docNo?.includes('法释') ? `（${ji.docNo}）` : ''}${
                                ji.articleLabel
                              }`,
                              fullCitation: formatCourtInterpCitation(ji),
                              summaryHint: ji.content.slice(0, 60),
                            })
                          }
                          className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded border text-[11px] font-semibold transition ${
                            cartKeys.has(`comp-${ji.id}`)
                              ? 'bg-amber-500 border-amber-500 text-slate-950'
                              : 'bg-white hover:bg-amber-50 border-indigo-200 text-indigo-900'
                          }`}
                        >
                          <BookmarkPlus className="w-3 h-3" />
                          {cartKeys.has(`comp-${ji.id}`) ? '已在篮中' : '+引文篮'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onAskAiCompanionItem(ji)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-amber-300 text-[11px] font-semibold transition"
                        >
                          <Sparkles className="w-3 h-3" /> AI 解读
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenCompanionDoc(ji.docId, ji.id)}
                          className="px-2 py-0.5 rounded bg-white hover:bg-amber-50 border border-slate-200 text-slate-700 text-[11px] font-medium transition"
                        >
                          读整部司解
                        </button>
                        {ji.officialUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              openExternalVerify(
                                ji.officialUrl!,
                                ji.officialUrl!.includes('flk.npc.gov.cn')
                                  ? `${ji.shortTitle} ${ji.docNo}`
                                  : undefined,
                                ji.shortTitle
                              )
                            }
                            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-white hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[11px] font-medium transition"
                          >
                            <ExternalLink className="w-3 h-3" />{' '}
                            {isOfficialPortalHomepage(ji.officialUrl) ? '官网检索入口↗' : '官方原文↗'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            copyCitation(ji.id, formatCourtInterpCitation(ji))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-indigo-100 border border-indigo-200 text-indigo-900 text-[11px] font-medium transition"
                        >
                          {copiedKey === ji.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" /> 已复制引文
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> 复制司解引文
                            </>
                          )}
                        </button>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            ji.isExplicitCite
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {ji.isExplicitCite ? '条文直引' : '制度联动'}
                        </span>
                      </div>
                    </div>
                    <p className="mt-2 text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                      {renderStatuteSentence(
                        ji.content,
                        ji.itemNo,
                        false,
                        (no) => onSelectArticle(no, true),
                        {
                          sourceKind: 'companion',
                          onJumpSelfDocItem: (no) => {
                            const target = companionDocsById
                              .get(ji.docId)
                              ?.items.find((x) => x.itemNo === no);
                            if (target) onOpenCompanionDoc(ji.docId, target.id);
                          },
                        }
                      )}
                    </p>
                  </div>
                ))}

                {resolvedInterps.length > 4 && (
                  <button
                    onClick={() => setShowAllInterps((v) => !v)}
                    className="w-full py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1"
                  >
                    {showAllInterps ? (
                      <>
                        收起部分司法解释 <ChevronUp className="w-4 h-4" />
                      </>
                    ) : (
                      <>
                        展开其余 {resolvedInterps.length - 4} 条关联司法解释{' '}
                        <ChevronDown className="w-4 h-4" />
                      </>
                    )}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 翼二：跨法域单行法与民事诉讼/证据程序法条文联动 */}
          {resolvedSisterItems.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-emerald-600" />
                <h3 className="font-bold text-slate-900 text-sm sm:text-base">
                  跨法域特别单行法 / 诉讼与证据程序法同屏联动
                </h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-900">
                  {resolvedSisterItems.length} 条
                </span>
              </div>
              <div className="space-y-2.5">
                {resolvedSisterItems.slice(0, 6).map((si) => (
                  <div
                    key={si.id}
                    className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => onOpenCompanionDoc(si.docId, si.id)}
                        className="font-bold text-emerald-950 hover:underline text-xs sm:text-sm text-left"
                      >
                        《{si.shortTitle}》{si.articleLabel} ↗
                      </button>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onAskAiCompanionItem(si)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-amber-300 text-[11px] font-semibold transition"
                        >
                          <Sparkles className="w-3 h-3" /> AI 解读
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyCitation(si.id, formatCourtInterpCitation(si))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-[11px] font-medium"
                        >
                          {copiedKey === si.id ? '✓ 已复制' : '复制标准引文'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenCompanionDoc(si.docId, si.id)}
                          className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px]"
                        >
                          查看本法全文
                        </button>
                      </div>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                      {renderStatuteSentence(
                        si.content,
                        si.itemNo,
                        false,
                        (no) => onSelectArticle(no, true),
                        {
                          sourceKind: 'companion',
                          onJumpSelfDocItem: (no) => {
                            const target = companionDocsById
                              .get(si.docId)
                              ?.items.find((x) => x.itemNo === no);
                            if (target) onOpenCompanionDoc(si.docId, target.id);
                          },
                        }
                      )}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 翼三：本编/本章配套必读司法解释与关联法规全书直达（紧凑书签栏，不喧宾夺主） */}
          {chapterCompanionDocs.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-amber-600" />
                  <h4 className="font-bold text-slate-800 text-xs sm:text-sm">
                    本编/本章配套必读司解与单行法全书（点击逐条通读）
                  </h4>
                </div>
                <span className="text-[11px] text-slate-400">
                  全库共收录 {companionDocsById.size} 部版本
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {chapterCompanionDocs.map((doc) => {
                  const st = resolveStatuteStatus(doc, asOfDate);
                  return (
                    <button
                      key={doc.docId}
                      type="button"
                      onClick={() => onOpenSplitCompanion(doc.docId)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs transition group ${
                        st.status === 'not_yet_effective'
                          ? 'border-amber-300 bg-amber-50/70 hover:border-amber-500'
                          : 'border-slate-200 hover:border-amber-400 bg-slate-50/80 hover:bg-amber-50/60'
                      }`}
                      title={`${doc.overview}（${st.badgeText} · 点击在右侧开启同屏并排对照）`}
                    >
                      <Columns2 className="w-3.5 h-3.5 text-indigo-600" />
                      <span className="font-bold text-slate-800 group-hover:text-amber-950">
                        《{doc.shortTitle}》
                      </span>
                      {st.status !== 'effective' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-950 text-[10px] font-bold">
                          {st.status === 'not_yet_effective' ? '尚未施行' : st.badgeText}
                        </span>
                      )}
                      <span className="text-[11px] text-amber-700 font-semibold">
                        同屏 {doc.itemCount}条
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 右侧辅助栏：快速研习入口 + 权威案例要旨 + 可折叠个人双链笔记 */}
      <div className={splitCompanionOpen ? 'min-w-0 space-y-4' : 'xl:col-span-4 min-w-0 space-y-4'}>
        {/* 快速研习入口：优先提供一键对读关联司解与本条即测动作 */}
        <div className="rounded-2xl bg-white border border-slate-200/90 shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-600" />
              <h3 className="font-bold text-slate-900 text-sm">快速研习入口</h3>
            </div>
            <span className="text-[11px] text-slate-400">对读 · 自测</span>
          </div>

          {resolvedInterps.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">一键同屏对读关联司解</div>
              {resolvedInterps.slice(0, 2).map((ji) => (
                <button
                  key={ji.id}
                  type="button"
                  onClick={() => onOpenSplitCompanion(ji.docId, ji.id)}
                  className="w-full text-left rounded-xl border border-slate-200 hover:border-amber-400 bg-slate-50/70 hover:bg-amber-50/60 px-3 py-2 text-xs transition flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      《{ji.shortTitle}》{ji.articleLabel}
                    </div>
                    <div className="text-[11px] text-slate-600 line-clamp-1 mt-0.5">
                      {ji.content}
                    </div>
                  </div>
                  <Columns2 className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
                </button>
              ))}
            </div>
          ) : chapterCompanionDocs.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">同屏对照本章配套法规</div>
              <div className="flex flex-wrap gap-1.5">
                {chapterCompanionDocs.slice(0, 2).map((doc) => (
                  <button
                    key={doc.docId}
                    type="button"
                    onClick={() => onOpenSplitCompanion(doc.docId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-amber-400 bg-slate-50 hover:bg-amber-50 text-xs font-medium text-slate-800 transition"
                  >
                    <Columns2 className="w-3.5 h-3.5 text-indigo-600" />
                    《{doc.shortTitle}》
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-xl bg-amber-50/50 border border-amber-200/70 p-2.5 space-y-2">
            <div className="text-[11px] font-semibold text-amber-950 flex items-center gap-1">
              <Brain className="w-3.5 h-3.5 text-amber-700" />
              一题即测：能否脱稿复述第{article.articleNo}条【{article.summaryTitle}】的要件与例外？
            </div>
            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setClozeMode((v) => !v);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`px-2.5 py-1 rounded-lg border font-semibold transition ${
                  clozeMode
                    ? 'bg-slate-900 border-slate-900 text-amber-300'
                    : 'bg-white border-amber-300 text-amber-950 hover:bg-amber-100'
                }`}
              >
                {clozeMode ? '退出挖空自测' : '挖空自测本条'}
              </button>
              <button
                type="button"
                onClick={handleOpenQuickCard}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 font-medium transition"
              >
                生成复习卡
              </button>
              <button
                type="button"
                onClick={() => onAskAiArticle(article)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-amber-50 text-slate-800 font-medium transition"
              >
                AI 拆解
              </button>
            </div>
          </div>
        </div>

        {/* 权威案例挂接卡 */}
        <div
          id="sec-cases"
          className="scroll-mt-18 rounded-2xl bg-white border border-slate-200/90 shadow-xs p-4"
        >
          <div className={`flex items-center justify-between ${detailedCases.length > 0 ? 'mb-3' : 'mb-1'}`}>
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-amber-600" />
              <h3 className="font-bold text-slate-900 text-sm">关联指导案例 / 典型案例要旨</h3>
            </div>
            <span className="text-xs text-slate-400">{detailedCases.length} 件</span>
          </div>

          {detailedCases.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              本条暂无内置案例，可在下方「写笔记」中以「类案纪要」补充沉淀。
            </p>
          ) : (
            <div className="space-y-2.5">
              {detailedCases.map((c) => {
                const isExp = expandedCaseId === c.id;
                const isHighlighted = highlightedCaseId === c.id;
                const isExample = Boolean(c.isTeachingExample || c.source.includes('教学示例'));
                return (
                  <div
                    id={`case-${c.id}`}
                    key={c.id}
                    className={`scroll-mt-20 rounded-xl border p-3 text-xs space-y-1.5 transition ${
                      isExample
                        ? 'border-slate-300/80 bg-slate-50/70'
                        : 'border-amber-200/70 bg-amber-50/35'
                    } ${isHighlighted ? 'ring-2 ring-amber-500 shadow-sm' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${
                          isExample
                            ? 'bg-slate-200/90 text-slate-700'
                            : 'bg-amber-200/70 text-amber-950'
                        }`}
                      >
                        {c.source}
                      </span>
                      <button
                        onClick={() => setExpandedCaseId(isExp ? null : c.id)}
                        className="text-amber-800 hover:underline font-medium"
                      >
                        {isExp ? '收起详情' : '展开全文'}
                      </button>
                    </div>
                    <div className="font-bold text-slate-900 text-[13px] leading-snug">
                      {c.title}
                    </div>
                    <p className="text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">
                        {isExample ? '【规则要点】' : '【裁判要旨】'}
                      </span>
                      {c.holdingGist}
                    </p>
                    {isExp && (
                      <div className="pt-2 mt-2 border-t border-amber-200/60 space-y-1.5 text-slate-700">
                        {c.facts && (
                          <p>
                            <span className="font-semibold text-slate-900">
                              {isExample ? '【示意场景】' : '【基本案情】'}
                            </span>
                            {c.facts}
                          </p>
                        )}
                        {c.analysis && (
                          <p>
                            <span className="font-semibold text-slate-900">【编者要点】</span>
                            {c.analysis}
                          </p>
                        )}
                      </div>
                    )}
                    {/* 外部权威核实跳转按钮组 */}
                    <div className="pt-2 mt-1.5 border-t border-amber-200/50 flex items-center gap-1.5 flex-wrap">
                      {c.verifyUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            openExternalVerify(
                              c.verifyUrl!,
                              c.verifyUrl!.includes('rmfyalk') ? c.verifyQuery || c.title : undefined,
                              c.verifyLabel || '最高法官方源'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-semibold text-[11px] transition"
                        >
                          <ExternalLink className="w-3 h-3 text-amber-700" />
                          {c.verifyLabel || '官方源核实'}↗
                        </button>
                      )}
                      {c.secondaryUrl && (
                        <a
                          href={c.secondaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] transition"
                        >
                          档案底稿↗
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          openExternalVerify(
                            `https://www.bing.com/search?q=${encodeURIComponent(
                              `site:court.gov.cn "${c.verifyQuery || c.title}"`
                            )}`,
                            undefined,
                            '最高法官网定向核查'
                          )
                        }
                        className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-white hover:bg-indigo-50 border border-slate-200 text-indigo-800 text-[11px] transition"
                        title="在浏览器定向检索 court.gov.cn 上的该案例发布页"
                      >
                        搜最高法官网↗
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 个人实务办案双链笔记区（默认折叠表单，按需展开；已存笔记直接展示） */}
        <div
          id="sec-notes"
          className="scroll-mt-18 rounded-2xl bg-white border border-slate-200/90 shadow-xs p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PenLine className="w-4 h-4 text-emerald-600" />
              <h3 className="font-bold text-slate-900 text-sm">
                个人双链笔记
                {notes.length > 0 && (
                  <span className="ml-1.5 text-xs font-normal text-slate-400">({notes.length})</span>
                )}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                if (noteEditorOpen && !editingNoteId) {
                  setNoteEditorOpen(false);
                } else {
                  setNoteEditorOpen(true);
                  setTimeout(() => noteInputRef.current?.focus(), 40);
                }
              }}
              aria-expanded={noteEditorOpen || Boolean(editingNoteId)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold transition"
            >
              {noteEditorOpen && !editingNoteId ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" /> 收起编辑
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" /> 写笔记
                </>
              )}
            </button>
          </div>

          {(noteEditorOpen || Boolean(editingNoteId)) && (
          <form onSubmit={submitNote} className="space-y-2.5 mt-3 pt-3 border-t border-slate-100">
            <div className="flex gap-1.5 flex-wrap">
              {(
                ['诉讼要件/代理词', '非诉审查红线', '类案纪要', '理论札记'] as NoteCategory[]
              ).map((cat) => (
                <button
                  type="button"
                  key={cat}
                  onClick={() => setNoteCategory(cat)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium transition ${
                    noteCategory === cat
                      ? 'bg-slate-900 text-amber-300'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <input
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="简短标题（选填，如：某案违约金抗辩口径 / 经销合同模板条款）"
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-amber-500"
            />

            <textarea
              ref={noteInputRef}
              rows={4}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder={`记录你在诉讼/非诉实务中针对第${article.articleNo}条的心得、类案案号或条款模板。\n提示：输入 [[153]] 或 [[585]] 可自动建立跨条文双向链接！`}
              className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 focus:outline-none focus:border-amber-500 leading-relaxed"
            />

            <input
              type="url"
              value={noteSourceUrl}
              onChange={(e) => setNoteSourceUrl(e.target.value)}
              placeholder="🔗 外部核实链接（选填：如人民法院案例库/北大法宝/裁判文书/公报网址，点击可直跳）"
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-amber-500"
            />

            <div className="flex items-center justify-between">
              {editingNoteId ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingNoteId(null);
                    setNoteEditorOpen(false);
                    setNoteTitle('');
                    setNoteContent('');
                    setNoteSourceUrl('');
                  }}
                  className="text-xs text-slate-500 hover:text-slate-700"
                >
                  取消编辑
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">支持 [[585]] 双链引用 · 本地优先保存</span>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-slate-900 text-amber-300 hover:bg-slate-800 text-xs font-semibold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                {editingNoteId ? '更新笔记' : '保存实务笔记'}
              </button>
            </div>
          </form>
          )}

          {/* 当前法条已存笔记列表 */}
          {notes.length > 0 && (
            <div className="mt-4 pt-3.5 border-t border-slate-100 space-y-2.5">
              {notes.map((n) => (
                <div
                  key={n.id}
                  className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold text-[10px]">
                      {n.category}
                    </span>
                    <div className="flex items-center gap-2 text-slate-400">
                      <button
                        onClick={() => {
                          setEditingNoteId(n.id);
                          setNoteEditorOpen(true);
                          setNoteCategory(n.category);
                          setNoteTitle(n.title);
                          setNoteContent(n.content);
                          setNoteSourceUrl(n.sourceUrl || '');
                          setTimeout(() => noteInputRef.current?.focus(), 40);
                        }}
                        className="hover:text-slate-800"
                      >
                        编辑
                      </button>
                      <button
                        onClick={() => onDeleteNote(n.id)}
                        className="hover:text-rose-600"
                        title="删除笔记"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {n.title && <div className="font-bold text-slate-900">{n.title}</div>}
                  <div className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {renderBiLinkedText(n.content, articlesByNo, (no) => onSelectArticle(no, true))}
                  </div>
                  {n.sourceUrl && (
                    <div className="pt-1">
                      <a
                        href={n.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" /> 打开外部参考源核实↗
                      </a>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* 反向链接笔记区（Backlinks） */}
          {backlinkNotes.length > 0 && (
            <div className="mt-4 pt-3.5 border-t border-dashed border-slate-200 space-y-2">
              <div className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5 text-amber-600" />
                反向链接：在其他条文中提及第{article.articleNo}条的笔记
              </div>
              {backlinkNotes.map((bn) => (
                <div
                  key={bn.id}
                  onClick={() => onSelectArticle(bn.articleNo, true)}
                  className="cursor-pointer rounded-lg bg-amber-50/50 hover:bg-amber-50 border border-amber-200/70 p-2.5 text-xs"
                >
                  <div className="font-semibold text-amber-950">
                    来自 第{bn.articleNo}条 · {bn.title || bn.category}
                  </div>
                  <p className="text-slate-600 line-clamp-2 mt-0.5">{bn.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 快速制卡弹窗 */}
      {showCardModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          onClick={() => setShowCardModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl border border-slate-200 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-base">
                ⚡ 将第{article.articleNo}条加入 FSRS 间隔复习卡池
              </h3>
              <button
                onClick={() => setShowCardModal(false)}
                className="text-xs text-slate-400 hover:text-slate-700"
              >
                关闭
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <label className="block font-semibold text-slate-700">正面设问（测试题干）</label>
              <textarea
                rows={3}
                value={cardFront}
                onChange={(e) => setCardFront(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-2.5 text-sm focus:outline-none focus:border-amber-500"
              />
              <label className="block font-semibold text-slate-700">背面答案与实务要点</label>
              <textarea
                rows={5}
                value={cardBack}
                onChange={(e) => setCardBack(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-2.5 text-sm focus:outline-none focus:border-amber-500"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowCardModal(false)}
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-600"
              >
                取消
              </button>
              <button
                onClick={() => {
                  if (!cardFront.trim() || !cardBack.trim()) return;
                  onCreateFlashcard(article.articleNo, '自建实务卡', cardFront.trim(), cardBack.trim());
                  setShowCardModal(false);
                  setCardCreatedToast(true);
                  setTimeout(() => setCardCreatedToast(false), 2400);
                }}
                className="px-4 py-1.5 rounded-xl bg-slate-900 text-amber-300 text-xs font-semibold hover:bg-slate-800"
              >
                加入今日复习队列
              </button>
            </div>
          </div>
        </div>
      )}

      {cardCreatedToast && (
        <div className="fixed bottom-20 lg:bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-slate-900 text-amber-300 text-xs font-semibold shadow-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" /> 已加入 FSRS 闪卡复习队列并同步
        </div>
      )}

      {verifyToast && (
        <div className="fixed bottom-20 lg:bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-indigo-950 text-amber-200 text-xs font-semibold shadow-lg flex items-center gap-2 max-w-md">
          <ExternalLink className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{verifyToast}</span>
        </div>
      )}
    </div>
  );
};
