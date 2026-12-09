import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Library,
  Link2,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  CitationCartItem,
  CompanionDocItem,
  CompanionLegalDoc,
  StatuteArticle,
  StatuteHighlightRecord,
} from '../types';
import { formatCourtInterpCitation, renderStatuteSentence } from '../lib/formatText';
import { getLocalTodayIso } from '../lib/legalDeadline';
import {
  countStatuteFamilies,
  getSiblingVersions,
  isOfficialPortalHomepage,
  rankCompanionDocsByDate,
  resolveStatuteStatus,
  type StatuteEffectiveStatus,
} from '../lib/statuteVersion';

function statusPillClasses(status: StatuteEffectiveStatus, onDark = false): string {
  if (status === 'effective') {
    return onDark
      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
      : 'bg-emerald-50 text-emerald-800 border border-emerald-200';
  }
  if (status === 'not_yet_effective') {
    return onDark
      ? 'bg-amber-400/25 text-amber-200 border border-amber-300/60'
      : 'bg-amber-100 text-amber-950 border border-amber-300';
  }
  if (status === 'superseded' || status === 'repealed') {
    return onDark
      ? 'bg-slate-700 text-slate-300 border border-slate-500'
      : 'bg-slate-100 text-slate-600 border border-slate-300';
  }
  return onDark
    ? 'bg-rose-500/25 text-rose-200 border border-rose-400/50'
    : 'bg-rose-50 text-rose-800 border border-rose-200';
}

interface CompanionLibraryViewProps {
  docs: CompanionLegalDoc[];
  selectedDocId: string;
  highlightItemId?: string | null;
  asOfDate: string;
  onChangeAsOfDate: (dateIso: string) => void;
  companionReadIds: Record<string, number>;
  articlesByNo: Map<number, StatuteArticle>;
  returnCivilArticle?: StatuteArticle | null;
  cartKeys?: Set<string>;
  highlights?: StatuteHighlightRecord[];
  onSelectDoc: (docId: string) => void;
  onToggleReadItem: (itemId: string) => void;
  onJumpCivilArticle: (articleNo: number) => void;
  onReturnCivil?: () => void;
  onAskAiItem: (item: CompanionDocItem) => void;
  onToggleCartItem?: (item: CitationCartItem) => void;
}

const SHELF_CATEGORIES = [
  { id: 'all', prefix: '全景法源总览' },
  { id: '民法典直属综合司解', prefix: '民法典直属司解' },
  { id: '民商事专项司法解释', prefix: '合同/物权/家事/侵权专项司解' },
  { id: '民商事关联单行法', prefix: '民商事特别单行法' },
  { id: '民事诉讼与证据程序法', prefix: '民诉法与证据/仲裁规范' },
];

export const CompanionLibraryView: React.FC<CompanionLibraryViewProps> = ({
  docs,
  selectedDocId,
  highlightItemId,
  asOfDate,
  onChangeAsOfDate,
  companionReadIds,
  articlesByNo,
  returnCivilArticle,
  cartKeys,
  highlights = [],
  onSelectDoc,
  onToggleReadItem,
  onJumpCivilArticle,
  onReturnCivil,
  onAskAiItem,
  onToggleCartItem,
}) => {
  const [shelfFilter, setShelfFilter] = useState<string>('all');
  const [docSearch, setDocSearch] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const [activeSection, setActiveSection] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mobileShelfOpen, setMobileShelfOpen] = useState(false);
  const readerTopRef = useRef<HTMLDivElement>(null);

  const todayIso = useMemo(() => getLocalTodayIso(), []);
  const familyCount = useMemo(() => countStatuteFamilies(docs), [docs]);
  const shelfTabs = useMemo(
    () =>
      SHELF_CATEGORIES.map((c) => {
        const count =
          c.id === 'all' ? docs.length : docs.filter((d) => d.category === c.id).length;
        return { id: c.id, label: `${c.prefix}（${count}部）` };
      }),
    [docs]
  );

  const selectedDoc = useMemo(
    () => docs.find((d) => d.docId === selectedDocId) || docs[0],
    [docs, selectedDocId]
  );
  const selectedDocStatus = useMemo(
    () => (selectedDoc ? resolveStatuteStatus(selectedDoc, asOfDate) : null),
    [selectedDoc, asOfDate]
  );
  const siblingVersions = useMemo(
    () => (selectedDoc ? getSiblingVersions(docs, selectedDoc) : []),
    [docs, selectedDoc]
  );

  useEffect(() => {
    setActiveSection('all');
    setItemFilter('');
  }, [selectedDoc?.docId]);

  const jumpToSelfItemNo = (itemNo: number) => {
    if (!selectedDoc) return;
    const target = selectedDoc.items.find((it) => it.itemNo === itemNo);
    if (!target) return;
    setActiveSection('all');
    setItemFilter('');
    setTimeout(() => {
      const el = document.getElementById(`comp-item-${target.id}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  useEffect(() => {
    if (highlightItemId) {
      setTimeout(() => {
        const el = document.getElementById(`comp-item-${highlightItemId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    }
  }, [highlightItemId, selectedDoc?.docId]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim();
    const matched = docs.filter((d) => {
      if (shelfFilter !== 'all' && d.category !== shelfFilter) return false;
      if (!q) return true;
      return (
        d.shortTitle.includes(q) ||
        d.fullTitle.includes(q) ||
        d.overview.includes(q) ||
        d.docNo.includes(q) ||
        (d.versionLabel || '').includes(q)
      );
    });
    return rankCompanionDocsByDate(matched, asOfDate);
  }, [docs, shelfFilter, docSearch, asOfDate]);

  const visibleItems = useMemo(() => {
    if (!selectedDoc) return [];
    const q = itemFilter.trim();
    return selectedDoc.items.filter((it) => {
      if (activeSection !== 'all' && (it.sectionTitle || '正文') !== activeSection) {
        return false;
      }
      if (!q) return true;
      return (
        String(it.itemNo) === q ||
        it.articleLabel.includes(q) ||
        it.content.includes(q) ||
        it.sectionTitle.includes(q)
      );
    });
  }, [selectedDoc, activeSection, itemFilter]);

  const copyCite = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const totalReadAcrossAll = useMemo(
    () => Object.values(companionReadIds).filter((ts) => ts > 0).length,
    [companionReadIds]
  );
  const totalCompanionItems = useMemo(
    () => docs.reduce((acc, d) => acc + d.itemCount, 0),
    [docs]
  );

  return (
    <div className="space-y-4 pb-20 lg:pb-8">
      {/* 跨法源心流保护条：从民法典跳过来查阅司解后，顶部常驻一键返回刚才读的法条 */}
      {returnCivilArticle && onReturnCivil && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs">
          <span className="text-amber-950 font-medium">
            📌 你刚才正在研读《民法典》第{returnCivilArticle.articleNo}条【{returnCivilArticle.summaryTitle}】
          </span>
          <button
            type="button"
            onClick={onReturnCivil}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回继续研读第{returnCivilArticle.articleNo}条
          </button>
        </div>
      )}

      {/* 顶部大民法全景书架总览头（纸墨/墨夜平实书架风） */}
      <div className="rounded-[14px] bg-surface text-ink p-5 sm:p-6 border border-line">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-accent text-xs font-semibold tracking-wide">
              <Library className="w-4 h-4" />
              <span>配套司法解释与民商事关联法规全本库</span>
            </div>
            <h1 className="font-statute text-xl sm:text-2xl font-bold mt-1 text-ink">
              {familyCount} 组法源 · {docs.length} 个版本 · {totalCompanionItems.toLocaleString()} 条
            </h1>
            <p className="text-xs sm:text-sm text-muted mt-1 leading-relaxed max-w-3xl">
              支持按「效力基准日」动态排序与同法多版本互切；未登记施行日一律标示「效力待核实」，尚未施行与历史版本均保留检索但清晰标注。
            </p>
          </div>
          <div className="shrink-0 rounded-xl bg-canvas px-4 py-2.5 text-right border border-line">
            <div className="text-[11px] text-muted">已精读打卡</div>
            <div className="text-xl font-bold text-accent tabular-nums">
              {totalReadAcrossAll}{' '}
              <span className="text-xs font-normal text-muted">/ {totalCompanionItems} 条</span>
            </div>
          </div>
        </div>

        {/* 四大法源分类筛选栏 + 截至某日效力视图切换 */}
        <div className="flex items-center justify-between gap-2 flex-wrap mt-4 pt-3.5 border-t border-line">
          <div className="flex items-center gap-1.5 flex-wrap">
            {shelfTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setShelfFilter(t.id);
                  setMobileShelfOpen(true);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                  shelfFilter === t.id
                    ? 'bg-accent border-accent text-on-accent'
                    : 'bg-canvas border-line text-muted hover:text-ink hover:bg-surface-alt'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-lg bg-canvas border border-line px-2.5 py-1 text-xs">
            <label htmlFor="statute-as-of" className="text-muted font-medium whitespace-nowrap">
              效力基准日：
            </label>
            <input
              id="statute-as-of"
              type="date"
              value={asOfDate}
              onChange={(e) => onChangeAsOfDate(e.target.value || todayIso)}
              className="bg-surface text-ink border border-line rounded-md px-1.5 py-0.5 text-xs tabular-nums"
            />
            {asOfDate !== todayIso && (
              <button
                type="button"
                onClick={() => onChangeAsOfDate(todayIso)}
                className="text-[11px] text-accent hover:underline font-semibold whitespace-nowrap"
              >
                回到今日
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 手机端专属折叠式法规切换条（避免 40 部书架把正文挤到 6 屏以下） */}
      {selectedDoc && (
        <div className="lg:hidden rounded-2xl bg-white border border-slate-200 p-3 flex items-center justify-between gap-2 shadow-2xs">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400 font-medium">当前精读法规</div>
            <div className="font-bold text-xs text-slate-900 truncate">
              《{selectedDoc.shortTitle}》（{selectedDoc.itemCount}条）
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileShelfOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-amber-300 text-xs font-bold shrink-0"
          >
            <span>{mobileShelfOpen ? '收起书架' : `切换法规 (${docs.length}部)`}</span>
            {mobileShelfOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}

      {/* 主体左右双栏：左侧 40 部法规书架 + 右侧全文逐条精读器 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 左侧书架清单（桌面常驻，手机按需展开） */}
        <div
          className={`${
            mobileShelfOpen ? 'block' : 'hidden'
          } lg:block lg:col-span-4 rounded-2xl bg-white border border-slate-200/90 p-3.5 space-y-2.5 h-fit lg:sticky lg:top-18 lg:max-h-[calc(100vh-5.5rem)] lg:overflow-y-auto`}
        >
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              placeholder="搜法规简称（如：担保、公司法、证据…）"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            {filteredDocs.map((doc) => {
              const isSelected = doc.docId === selectedDoc?.docId;
              const eff = resolveStatuteStatus(doc, asOfDate);
              const readCount = doc.items.filter(
                (it) => (companionReadIds[it.id] || 0) > 0
              ).length;
              const badgeColor =
                doc.groupKind === 'interp'
                  ? 'bg-indigo-100 text-indigo-900'
                  : doc.groupKind === 'law'
                  ? 'bg-emerald-100 text-emerald-900'
                  : 'bg-rose-100 text-rose-900';

              return (
                <button
                  key={doc.docId}
                  onClick={() => {
                    onSelectDoc(doc.docId);
                    setMobileShelfOpen(false);
                    setTimeout(() => {
                      readerTopRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start',
                      });
                    }, 50);
                  }}
                  className={`w-full text-left p-3 rounded-xl border transition space-y-1 ${
                    isSelected
                      ? 'bg-slate-900 border-slate-900 text-white shadow-xs'
                      : eff.status === 'not_yet_effective'
                      ? 'bg-amber-50/40 border-amber-200 hover:border-amber-400 text-slate-800'
                      : 'bg-white border-slate-100 hover:border-amber-300 hover:bg-amber-50/30 text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <div className="flex items-center gap-1 flex-wrap">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          isSelected ? 'bg-amber-400 text-slate-950' : badgeColor
                        }`}
                      >
                        {doc.category}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${statusPillClasses(
                          eff.status,
                          isSelected
                        )}`}
                      >
                        {eff.badgeText}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] tabular-nums ${
                        isSelected ? 'text-amber-300 font-semibold' : 'text-slate-400'
                      }`}
                    >
                      {readCount}/{doc.itemCount}
                    </span>
                  </div>
                  <div className="font-bold text-xs sm:text-sm leading-snug">
                    《{doc.shortTitle}》
                  </div>
                  <p
                    className={`text-[11px] line-clamp-2 leading-relaxed ${
                      isSelected ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {doc.overview}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 右侧：当前选中司法解释/关联单行法的全文逐条精读区 */}
        {selectedDoc && (
          <div ref={readerTopRef} className="lg:col-span-8 space-y-4 scroll-mt-18">
            {/* 法规题头卡片 */}
            <div className="rounded-2xl bg-white border border-slate-200/90 p-5 sm:p-6 space-y-3.5 shadow-xs">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-900 text-xs font-bold border border-indigo-200">
                      {selectedDoc.docNo}
                    </span>
                    {selectedDocStatus && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-xs font-bold ${statusPillClasses(
                          selectedDocStatus.status
                        )}`}
                      >
                        {selectedDocStatus.badgeText}
                      </span>
                    )}
                    {selectedDoc.relatedBooks.map((b) => (
                      <span
                        key={b}
                        className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 text-xs font-medium"
                      >
                        联动：{b}
                      </span>
                    ))}
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 pt-1">
                    《{selectedDoc.fullTitle}》
                    {selectedDoc.versionLabel ? (
                      <span className="text-sm font-medium text-slate-500 ml-1.5">
                        ({selectedDoc.versionLabel})
                      </span>
                    ) : null}
                  </h2>
                  <div className="text-[11px] text-slate-500 tabular-nums flex items-center gap-3 flex-wrap">
                    {selectedDoc.publishedOn && <span>公布/修正日：{selectedDoc.publishedOn}</span>}
                    <span>施行日：{selectedDoc.effectiveFrom || '未登记（待核实）'}</span>
                    {selectedDoc.effectiveUntil && (
                      <span>替代日（不含当日）：{selectedDoc.effectiveUntil}</span>
                    )}
                    <span>查询基准日：{asOfDate}</span>
                  </div>
                </div>

                {(() => {
                  const isHomepage = isOfficialPortalHomepage(selectedDoc.officialUrl);
                  return (
                    <a
                      href={selectedDoc.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (isHomepage) {
                          navigator.clipboard?.writeText(selectedDoc.fullTitle).catch(() => {});
                          const key = `official-${selectedDoc.docId}`;
                          setCopiedId(key);
                          window.setTimeout(
                            () => setCopiedId((prev) => (prev === key ? null : prev)),
                            2000
                          );
                        }
                      }}
                      title={
                        isHomepage
                          ? '点击将自动复制法规全称并打开国家法律法规数据库首页检索入口'
                          : '在新标签页打开该文件的官方发布页面'
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-amber-300 hover:bg-slate-800 text-xs font-semibold shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />{' '}
                      {isHomepage
                        ? copiedId === `official-${selectedDoc.docId}`
                          ? '已复制名称，前往检索↗'
                          : '国家法律法规数据库（检索入口）↗'
                        : '官方源核实全文↗'}
                    </a>
                  );
                })()}
              </div>

              {siblingVersions.length > 1 && (
                <div className="flex items-center gap-2 flex-wrap rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                  <span className="font-bold text-slate-700">同法多版本切换：</span>
                  {siblingVersions.map((ver) => {
                    const vs = resolveStatuteStatus(ver, asOfDate);
                    const active = ver.docId === selectedDoc.docId;
                    return (
                      <button
                        key={ver.docId}
                        type="button"
                        onClick={() => onSelectDoc(ver.docId)}
                        className={`px-2.5 py-1 rounded-lg border font-semibold transition ${
                          active
                            ? 'bg-slate-900 border-slate-900 text-amber-300'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-amber-400'
                        }`}
                      >
                        {ver.versionLabel || ver.docId} · {vs.badgeText}
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedDocStatus && selectedDocStatus.status !== 'effective' && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 font-medium">
                  ⚠ {selectedDocStatus.detailText}
                  {selectedDoc.revisionNote ? `（${selectedDoc.revisionNote}）` : ''}
                </div>
              )}

              <div className="rounded-xl bg-amber-50/60 border border-amber-200/80 p-3.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
                <strong className="text-amber-950">🎯 实务研习导读：</strong>
                {selectedDoc.overview}
              </div>

              {/* 章节筛选与本法内条文搜索 */}
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                {selectedDoc.sections.length > 1 && (
                  <select
                    value={activeSection}
                    onChange={(e) => setActiveSection(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
                  >
                    <option value="all">全部章节（共 {selectedDoc.itemCount} 条）</option>
                    {selectedDoc.sections.map((sec) => (
                      <option key={sec.title} value={sec.title}>
                        {sec.title}（{sec.count} 条）
                      </option>
                    ))}
                  </select>
                )}
                <input
                  value={itemFilter}
                  onChange={(e) => setItemFilter(e.target.value)}
                  placeholder={`在《${selectedDoc.shortTitle}》内搜条号（如 15 / 65）或关键词…`}
                  className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {/* 逐条精读卡片流 */}
            <div className="space-y-3">
              {visibleItems.map((item) => {
                const isRead = (companionReadIds[item.id] || 0) > 0;
                const isHighlighted = highlightItemId === item.id;
                const cartKey = `comp-${item.id}`;
                const inCart = !!cartKeys?.has(cartKey);
                const itemHighlights = highlights.filter(
                  (h) => h.targetKind === 'companion' && h.companionItemId === item.id
                );
                return (
                  <div
                    id={`comp-item-${item.id}`}
                    key={item.id}
                    data-statute-zone="companion"
                    data-article-no={item.linkedArticles[0] || selectedDoc.defaultCivilArticle || 1}
                    data-comp-id={item.id}
                    data-comp-title={`《${item.shortTitle}》${item.articleLabel}`}
                    className={`rounded-2xl bg-white border p-4 sm:p-5 space-y-3 transition ${
                      isHighlighted
                        ? 'border-amber-500 ring-2 ring-amber-300/60'
                        : isRead
                        ? 'border-emerald-200/90 bg-emerald-50/15'
                        : 'border-slate-200/90'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-amber-300 font-bold text-xs">
                          {item.articleLabel}（#{item.itemNo}）
                        </span>
                        {item.sectionTitle && (
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs">
                            {item.sectionTitle}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {onToggleCartItem && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleCartItem({
                                key: cartKey,
                                kind: 'companion',
                                companionDocId: item.docId,
                                companionItemId: item.id,
                                shortLabel: `《${item.shortTitle}》${item.articleLabel}`,
                                formalRef: `《${(item.fullTitle || item.shortTitle).replace(
                                  /^《|》$/g,
                                  ''
                                )}》${
                                  item.docNo?.includes('法释') ? `（${item.docNo}）` : ''
                                }${item.articleLabel}`,
                                fullCitation: formatCourtInterpCitation(item),
                                summaryHint: item.content.slice(0, 60),
                              })
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold transition ${
                              inCart
                                ? 'bg-amber-500 border-amber-500 text-slate-950'
                                : 'border-slate-200 hover:bg-amber-50 text-slate-700'
                            }`}
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                            {inCart ? '已在引文篮' : '+引文篮'}
                          </button>
                        )}

                        <button
                          onClick={() => onAskAiItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 text-xs font-bold transition"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> AI 问本条
                        </button>

                        <button
                          onClick={() =>
                            copyCite(item.id, formatCourtInterpCitation(item, asOfDate))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-amber-50 text-slate-700 text-xs font-medium transition"
                        >
                          {copiedId === item.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" /> 已复制引文
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-amber-600" /> 复制标准引文
                            </>
                          )}
                        </button>

                        <button
                          onClick={() => onToggleReadItem(item.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                            isRead
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {isRead ? '已学打卡' : '标记已学'}
                        </button>
                      </div>
                    </div>

                    <div className="text-sm sm:text-[15px] text-slate-900 whitespace-pre-line leading-relaxed">
                      {renderStatuteSentence(item.content, item.itemNo, true, onJumpCivilArticle, {
                        sourceKind: 'companion',
                        onJumpSelfDocItem: jumpToSelfItemNo,
                        userHighlights: itemHighlights,
                      })}
                    </div>

                    {/* 反向跳回《民法典》对应条文胶囊 */}
                    {item.linkedArticles.length > 0 && (
                      <div className="pt-2.5 border-t border-slate-100 flex items-center gap-1.5 flex-wrap text-xs">
                        <span className="text-slate-500 font-medium inline-flex items-center gap-1">
                          <Link2 className="w-3.5 h-3.5 text-amber-600" /> 对应《民法典》条文：
                        </span>
                        {item.linkedArticles.slice(0, 8).map((no) => {
                          const cArt = articlesByNo.get(no);
                          return (
                            <button
                              key={no}
                              onClick={() => onJumpCivilArticle(no)}
                              className="px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-950 font-semibold transition"
                            >
                              民法典第{no}条{cArt ? `·${cArt.summaryTitle.slice(0, 8)}` : ''}↗
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
