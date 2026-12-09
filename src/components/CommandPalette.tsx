import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import type { CorpusData, UserNoteRecord } from '../types';
import {
  searchLegalCorpus,
  type SearchFilterMode,
  type SearchHit,
} from '../lib/legalSearch';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  corpus: CorpusData;
  notes: Record<string, UserNoteRecord>;
  asOfDate: string;
  onSelectArticle: (articleNo: number) => void;
  onSelectCompanionItem: (docId: string, itemId: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  corpus,
  notes,
  asOfDate,
  onSelectArticle,
  onSelectCompanionItem,
}) => {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<SearchFilterMode>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      lastFocusRef.current = document.activeElement as HTMLElement | null;
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    } else {
      setQuery('');
      lastFocusRef.current?.focus?.();
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, filterMode]);

  const activeNotes = useMemo(
    () => Object.values(notes).filter((n) => !n.deletedAt),
    [notes]
  );

  const totalItems = corpus.articles.length + corpus.stats.companionItemCount;
  const interpCount = corpus.companionDocs.filter((d) => d.groupKind === 'interp').length;
  const sisterCount = corpus.companionDocs.length - interpCount;

  const results = useMemo<SearchHit[]>(
    () => searchLegalCorpus(corpus, activeNotes, query, filterMode, asOfDate),
    [corpus, activeNotes, query, filterMode, asOfDate]
  );

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全局法条检索"
      className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:pt-14"
      style={{ backgroundColor: 'var(--backdrop-scrim)' }}
      onClick={onClose}
    >
      <div
        className="desk-search-enter w-full max-w-2xl rounded-[18px] bg-surface shadow-desk border border-line overflow-hidden flex flex-col max-h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-line bg-surface">
          <Search className="w-5 h-5 text-accent shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Escape') {
                onClose();
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((prev) => {
                  const next = results.length > 0 ? Math.min(results.length - 1, prev + 1) : 0;
                  const el = listRef.current?.querySelector(`[data-hit-idx="${next}"]`);
                  el?.scrollIntoView({ block: 'nearest' });
                  return next;
                });
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((prev) => {
                  const next = Math.max(0, prev - 1);
                  const el = listRef.current?.querySelector(`[data-hit-idx="${next}"]`);
                  el?.scrollIntoView({ block: 'nearest' });
                  return next;
                });
                return;
              }
              if (e.key === 'Enter' && results[selectedIndex]) {
                e.preventDefault();
                const top = results[selectedIndex];
                if (top.kind === 'civil') onSelectArticle(top.article.articleNo);
                else onSelectCompanionItem(top.item.docId, top.item.id);
                onClose();
              }
            }}
            placeholder={`混搜 ${totalItems.toLocaleString()} 条或简称直达：如 585、公司法23、通则解释65、合同法52…`}
            className="w-full bg-transparent text-base sm:text-lg text-ink placeholder:text-muted focus:outline-none"
          />
          <button
            type="button"
            aria-label="关闭检索面板"
            onClick={onClose}
            className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-alt"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 px-5 py-2.5 border-b border-line overflow-x-auto text-xs bg-canvas/70">
          {[
            { id: 'all', label: `全法域 (${corpus.companionDocs.length + 1}部)` },
            { id: 'civil', label: `民法典 (${corpus.articles.length})` },
            { id: 'interp', label: `司法解释 (${interpCount})` },
            { id: 'sister', label: `单行法/程序法 (${sisterCount})` },
            { id: 'notes', label: `笔记 (${activeNotes.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id as typeof filterMode)}
              className={`px-2.5 py-1 rounded-lg whitespace-nowrap font-medium border transition ${
                filterMode === tab.id
                  ? 'bg-accent text-on-accent border-accent font-semibold'
                  : 'bg-surface text-muted border-line hover:text-ink hover:bg-surface-alt'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div ref={listRef} className="overflow-y-auto divide-y divide-line">
          {results.length === 0 ? (
            <div className="py-12 text-center text-sm text-muted">
              未找到匹配的法典、配套司法解释、关联法或实务笔记
            </div>
          ) : (
            results.map((hit, idx) => {
              const prevGroup = idx > 0 ? results[idx - 1].group : null;
              const showGroupHeader = query.trim().length > 0 && hit.group !== prevGroup;
              const groupTitle =
                hit.group === 'exact'
                  ? '精准直达'
                  : hit.group === 'old_law'
                  ? '旧法沿革映射'
                  : hit.group === 'note'
                  ? '我的实务笔记'
                  : hit.group === 'civil'
                  ? '民法典条文'
                  : '司解与关联法';
              const isSelected = idx === selectedIndex;

              return (
                <React.Fragment
                  key={hit.kind === 'civil' ? `c-${hit.article.articleNo}-${idx}` : `d-${hit.item.id}-${idx}`}
                >
                  {showGroupHeader && (
                    <div className="px-5 py-1.5 bg-canvas text-[11px] font-semibold text-muted tracking-wider">
                      {groupTitle}
                    </div>
                  )}
                  {hit.kind === 'civil' ? (
                    <button
                      type="button"
                      data-hit-idx={idx}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => {
                        onSelectArticle(hit.article.articleNo);
                        onClose();
                      }}
                      className={`w-full text-left px-5 py-3 transition flex items-start justify-between gap-3 border-l-[3px] ${
                        isSelected
                          ? 'border-l-accent bg-accent-soft/75'
                          : 'border-l-transparent hover:bg-surface-alt/60'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span
                            className={`font-statute font-bold text-ink ${
                              hit.group === 'exact' ? 'text-base' : 'text-sm'
                            }`}
                          >
                            《民法典》第{hit.article.articleNo}条 · {hit.article.summaryTitle}
                          </span>
                          {hit.article.judicialInterpRefs.length > 0 && (
                            <span className="text-[11px] text-muted tabular-nums">
                              司解×{hit.article.judicialInterpRefs.length}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted mt-1 line-clamp-1">
                          {hit.matchHint} · {hit.article.bookTitle}
                        </p>
                      </div>
                      <span
                        className={`text-xs shrink-0 mt-1 font-medium ${
                          isSelected ? 'text-accent' : 'text-muted/60'
                        }`}
                      >
                        ↵
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-hit-idx={idx}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => {
                        onSelectCompanionItem(hit.item.docId, hit.item.id);
                        onClose();
                      }}
                      className={`w-full text-left px-5 py-3 transition flex items-start justify-between gap-3 border-l-[3px] ${
                        isSelected
                          ? 'border-l-accent bg-accent-soft/75'
                          : 'border-l-transparent hover:bg-surface-alt/60'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`font-statute font-bold text-ink ${
                              hit.group === 'exact' ? 'text-base' : 'text-sm'
                            }`}
                          >
                            《{hit.item.shortTitle}》{hit.item.articleLabel}
                          </span>
                          <span className="text-[11px] text-muted">
                            {hit.item.groupKind === 'interp' ? '司解' : '关联法'}
                          </span>
                          {hit.effectiveStatus !== 'effective' && (
                            <span className="px-1.5 py-0.5 rounded bg-warn-bg text-warn border border-warn-line text-[10px] font-semibold">
                              {hit.effectiveBadge}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted mt-1 line-clamp-1">
                          {hit.matchHint}
                        </p>
                      </div>
                      <span
                        className={`text-xs shrink-0 mt-1 font-medium ${
                          isSelected ? 'text-accent' : 'text-muted/60'
                        }`}
                      >
                        ↵
                      </span>
                    </button>
                  )}
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="px-5 py-2.5 bg-canvas border-t border-line flex items-center justify-between gap-2 flex-wrap text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-accent" /> 民法典 + {interpCount}部司解 + {sisterCount}部关联法版本
          </span>
          <span className="tabular-nums">↑↓ 选择 · Enter 直达 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
};
