import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  ExternalLink,
  Link2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  CitationCartItem,
  CompanionDocItem,
  CompanionLegalDoc,
  StatuteArticle,
} from '../types';
import { formatCourtInterpCitation, renderStatuteSentence } from '../lib/formatText';
import { resolveStatuteStatus } from '../lib/statuteVersion';

interface CompanionSplitDrawerProps {
  open: boolean;
  doc: CompanionLegalDoc | null;
  highlightItemId: string | null;
  asOfDate: string;
  anchorCivilArticle: StatuteArticle;
  companionReadIds: Record<string, number>;
  articlesByNo: Map<number, StatuteArticle>;
  cartKeys: Set<string>;
  onClose: () => void;
  onOpenFullLibrary: (docId: string, itemId?: string) => void;
  onToggleReadItem: (itemId: string) => void;
  onJumpCivilArticle: (articleNo: number) => void;
  onAskAiItem: (item: CompanionDocItem) => void;
  onToggleCartItem: (item: CitationCartItem) => void;
}

export const CompanionSplitDrawer: React.FC<CompanionSplitDrawerProps> = ({
  open,
  doc,
  highlightItemId,
  asOfDate,
  anchorCivilArticle,
  companionReadIds,
  articlesByNo,
  cartKeys,
  onClose,
  onOpenFullLibrary,
  onToggleReadItem,
  onJumpCivilArticle,
  onAskAiItem,
  onToggleCartItem,
}) => {
  const [filter, setFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const scrollItemIntoDrawer = useCallback((itemId: string) => {
    const container = listRef.current;
    const el = document.getElementById(`split-comp-${itemId}`);
    if (!container || !el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const targetTop =
      container.scrollTop + (eRect.top - cRect.top) - (container.clientHeight - el.clientHeight) / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    setFilter('');
    if (open && highlightItemId) {
      const t = window.setTimeout(() => scrollItemIntoDrawer(highlightItemId), 90);
      return () => window.clearTimeout(t);
    }
  }, [open, doc?.docId, highlightItemId, scrollItemIntoDrawer]);

  const items = useMemo(() => {
    if (!doc) return [];
    const q = filter.trim();
    if (!q) return doc.items;
    return doc.items.filter(
      (it) =>
        String(it.itemNo) === q ||
        it.articleLabel.includes(q) ||
        it.content.includes(q) ||
        it.sectionTitle.includes(q)
    );
  }, [doc, filter]);

  const jumpSelfNo = (no: number) => {
    if (!doc) return;
    const found = doc.items.find((x) => x.itemNo === no);
    if (!found) return;
    setFilter('');
    setTimeout(() => scrollItemIntoDrawer(found.id), 50);
  };

  if (!open || !doc) return null;
  const docStatus = resolveStatuteStatus(doc, asOfDate);

  return (
    <div
      role="complementary"
      aria-label="同屏对照法规抽屉"
      className="desk-drawer-enter fixed inset-y-0 right-0 z-40 w-full sm:w-[520px] lg:sticky lg:top-14 lg:inset-auto lg:z-20 lg:h-[calc(100vh-3.5rem)] lg:w-[440px] xl:w-[480px] 2xl:w-[560px] lg:shrink-0 bg-surface shadow-desk lg:shadow-none border-l border-line flex flex-col"
    >
      {/* 顶部同屏对照栏（纸墨双书并排对读，不遮蔽左侧原文） */}
      <div className="px-4 py-3.5 bg-surface border-b border-line text-ink flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-accent font-semibold">
            <Columns2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              同屏对读 · 左栏锚定民法典第{anchorCivilArticle.articleNo}条
            </span>
          </div>
          <h3 className="font-statute font-bold text-sm sm:text-base truncate mt-0.5 text-ink">
            《{doc.shortTitle}》（{doc.itemCount} 条）
          </h3>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFullLibrary(doc.docId, highlightItemId || undefined);
            }}
            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-canvas hover:bg-surface-alt border border-line text-xs font-medium text-ink inline-flex items-center gap-1"
            title="切换到全屏单行法/司解库视图"
          >
            全屏库 <ExternalLink className="w-3 h-3" />
          </button>
          <button
            type="button"
            aria-label="关闭同屏对照"
            onClick={onClose}
            className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-alt"
            title="关闭同屏对照 (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 非施行中版本提示条 */}
      {docStatus.status !== 'effective' && (
        <div className="px-3.5 py-2 bg-amber-50 border-b border-amber-300 text-[11px] text-amber-950 font-semibold shrink-0">
          ⚠ {docStatus.badgeText}：{docStatus.detailText}
        </div>
      )}

      {/* 本法快速检索栏 */}
      <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2 shrink-0">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`在《${doc.shortTitle}》内搜条号或关键词…`}
            className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* 条文流 */}
      <div ref={listRef} className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50/50 pb-20">
        {items.map((it) => {
          const isHighlighted = it.id === highlightItemId;
          const isRead = (companionReadIds[it.id] || 0) > 0;
          const cartKey = `comp-${it.id}`;
          const inCart = cartKeys.has(cartKey);

          return (
            <div
              id={`split-comp-${it.id}`}
              key={it.id}
              data-statute-zone="companion"
              data-article-no={anchorCivilArticle.articleNo}
              data-comp-id={it.id}
              data-comp-title={`《${it.shortTitle}》${it.articleLabel}`}
              className={`rounded-xl bg-white border p-3.5 space-y-2.5 transition ${
                isHighlighted
                  ? 'border-amber-500 ring-2 ring-amber-300/60'
                  : 'border-slate-200/90'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-slate-900 text-amber-300 font-bold text-xs">
                    {it.articleLabel}
                  </span>
                  {it.sectionTitle && (
                    <span className="text-[11px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                      {it.sectionTitle}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      onToggleCartItem({
                        key: cartKey,
                        kind: 'companion',
                        companionDocId: it.docId,
                        companionItemId: it.id,
                        shortLabel: `《${it.shortTitle}》${it.articleLabel}`,
                        formalRef: `《${(it.fullTitle || it.shortTitle).replace(/^《|》$/g, '')}》${
                          it.docNo?.includes('法释') ? `（${it.docNo}）` : ''
                        }${it.articleLabel}`,
                        fullCitation: formatCourtInterpCitation(it),
                        summaryHint: it.content.slice(0, 60),
                      })
                    }
                    className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-[11px] font-semibold border transition ${
                      inCart
                        ? 'bg-amber-500 border-amber-500 text-slate-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    <BookmarkPlus className="w-3 h-3" />
                    {inCart ? '已在引文篮' : '+引文篮'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onAskAiItem(it)}
                    className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-slate-900 text-amber-300 text-[11px] font-semibold"
                  >
                    <Sparkles className="w-3 h-3" /> AI
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(formatCourtInterpCitation(it, asOfDate));
                      setCopiedId(it.id);
                      setTimeout(() => setCopiedId(null), 1600);
                    }}
                    className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50"
                  >
                    {copiedId === it.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" /> 已复制
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> 引文
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleReadItem(it.id)}
                    className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-[11px] font-semibold ${
                      isRead ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    {isRead ? '已读' : '打卡'}
                  </button>
                </div>
              </div>

              <div className="text-xs sm:text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                {renderStatuteSentence(
                  it.content,
                  it.itemNo,
                  true,
                  (no) => onJumpCivilArticle(no),
                  {
                    sourceKind: 'companion',
                    onJumpSelfDocItem: jumpSelfNo,
                  }
                )}
              </div>

              {it.linkedArticles.length > 0 && (
                <div className="pt-2 border-t border-slate-100 flex items-center gap-1 flex-wrap text-[11px]">
                  <Link2 className="w-3 h-3 text-amber-600" />
                  {it.linkedArticles.slice(0, 6).map((no) => (
                    <button
                      key={no}
                      type="button"
                      onClick={() => onJumpCivilArticle(no)}
                      className={`px-1.5 py-0.5 rounded font-semibold ${
                        no === anchorCivilArticle.articleNo
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      民法典第{no}条{articlesByNo.get(no) ? `·${articlesByNo.get(no)!.summaryTitle.slice(0, 5)}` : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
