import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  CloudCog,
  ExternalLink,
  FileDown,
  Highlighter,
  Link2,
  PenLine,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  ArticleProgressRecord,
  NoteCategory,
  StatuteArticle,
  StatuteHighlightRecord,
  SyncSnapshot,
  UserNoteRecord,
} from '../types';
import { exportObsidianMarkdown } from '../lib/syncEngine';

interface NotebookHubViewProps {
  snapshot: SyncSnapshot;
  articlesByNo: Map<number, StatuteArticle>;
  onJumpCivilArticle: (articleNo: number) => void;
  onJumpCompanion: (docId: string, itemId: string) => void;
  onDeleteNote: (noteId: string) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onOpenSyncTab: () => void;
}

type HubFilter =
  | 'all_notes'
  | NoteCategory
  | 'highlights'
  | 'focus_articles';

export const NotebookHubView: React.FC<NotebookHubViewProps> = ({
  snapshot,
  articlesByNo,
  onJumpCivilArticle,
  onJumpCompanion,
  onDeleteNote,
  onDeleteHighlight,
  onOpenSyncTab,
}) => {
  const [filter, setFilter] = useState<HubFilter>('all_notes');
  const [query, setQuery] = useState('');

  const activeNotes = useMemo<UserNoteRecord[]>(
    () =>
      Object.values(snapshot.notes)
        .filter((n) => !n.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [snapshot.notes]
  );

  const activeHighlights = useMemo<StatuteHighlightRecord[]>(
    () =>
      Object.values(snapshot.highlights || {})
        .filter((h) => !h.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [snapshot.highlights]
  );

  const focusArticles = useMemo<ArticleProgressRecord[]>(
    () =>
      Object.values(snapshot.progress)
        .filter((p) => p.status === 'focus' || p.status === 'mastered')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [snapshot.progress]
  );

  const q = query.trim();

  const filteredNotes = useMemo(() => {
    return activeNotes.filter((n) => {
      if (
        filter !== 'all_notes' &&
        filter !== 'highlights' &&
        filter !== 'focus_articles' &&
        n.category !== filter
      ) {
        return false;
      }
      if (!q) return true;
      const art = articlesByNo.get(n.articleNo);
      return (
        String(n.articleNo) === q ||
        n.title.includes(q) ||
        n.content.includes(q) ||
        (art?.summaryTitle || '').includes(q)
      );
    });
  }, [activeNotes, filter, q, articlesByNo]);

  const filteredHighlights = useMemo(() => {
    return activeHighlights.filter((h) => {
      if (!q) return true;
      return (
        String(h.articleNo) === q ||
        h.quote.includes(q) ||
        (h.companionTitle || '').includes(q)
      );
    });
  }, [activeHighlights, q]);

  const handleDownloadMd = () => {
    const md = exportObsidianMarkdown(snapshot, articlesByNo);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `民法典个人办案秘籍汇编_${snapshot.syncKey}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 pb-20 lg:pb-8">
      {/* 顶部个人办案知识资产横幅（纸墨/墨夜平实风） */}
      <div className="rounded-[14px] bg-surface text-ink p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 border border-line">
        <div>
          <div className="flex items-center gap-2 text-accent text-xs font-semibold">
            <BookMarked className="w-4 h-4" />
            <span>个人双链笔记与划线汇总</span>
          </div>
          <h1 className="font-statute text-xl sm:text-2xl font-bold mt-1 text-ink">
            实务双链笔记 · 荧光划线 · 重点标星
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            集中检索与复盘你在全本 1,260 条及配套司解、关联单行法中沉淀的代理词口径、非诉排雷模板、类案纪要与原文字句荧光划线。
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={handleDownloadMd}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-on-accent text-xs font-semibold transition"
          >
            <FileDown className="w-3.5 h-3.5" /> 导出 Markdown
          </button>
          <button
            type="button"
            onClick={onOpenSyncTab}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"
          >
            <CloudCog className="w-3.5 h-3.5" /> Notion / NAS 云备份
          </button>
        </div>
      </div>

      {/* 检索与分类筛选栏 */}
      <div className="rounded-2xl bg-white border border-slate-200/90 p-4 space-y-3 shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索你写过的笔记、案号、合同条款、划线原文或条号（如 585）…"
            className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:border-amber-500"
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          {[
            { id: 'all_notes' as const, label: `📝 全部笔记 (${activeNotes.length})` },
            {
              id: '诉讼要件/代理词' as const,
              label: `⚔️ 诉讼/代理词 (${activeNotes.filter((n) => n.category === '诉讼要件/代理词').length})`,
            },
            {
              id: '非诉审查红线' as const,
              label: `✍️ 非诉红线 (${activeNotes.filter((n) => n.category === '非诉审查红线').length})`,
            },
            {
              id: '类案纪要' as const,
              label: `📚 类案纪要 (${activeNotes.filter((n) => n.category === '类案纪要').length})`,
            },
            {
              id: 'highlights' as const,
              label: `🖍️ 荧光划线 (${activeHighlights.length})`,
            },
            {
              id: 'focus_articles' as const,
              label: `⭐ 重点/已贯通条文 (${focusArticles.length})`,
            },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 rounded-xl font-semibold transition ${
                filter === t.id
                  ? 'bg-slate-900 text-amber-300'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 视图 1：荧光笔划线列表 */}
      {filter === 'highlights' && (
        <div className="space-y-3">
          {filteredHighlights.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-xs sm:text-sm text-slate-500">
              暂无线条摘录。在精读《民法典》或配套司法解释时，<strong>直接用鼠标或手指选中法条任意字句</strong>，即可弹出「重点划线 / 问 AI 此句 / 摘录批注」工具条！
            </div>
          ) : (
            filteredHighlights.map((hl) => {
              const art = articlesByNo.get(hl.articleNo);
              return (
                <div
                  key={hl.id}
                  className="rounded-2xl bg-white border border-slate-200/90 p-4 flex items-start justify-between gap-3 shadow-2xs"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-xs">
                      <Highlighter className="w-3.5 h-3.5 text-amber-600" />
                      <button
                        type="button"
                        onClick={() => {
                          if (hl.targetKind === 'companion' && hl.companionItemId) {
                            const docId = hl.companionItemId.replace(/-\d+$/, '');
                            onJumpCompanion(docId, hl.companionItemId);
                          } else {
                            onJumpCivilArticle(hl.articleNo);
                          }
                        }}
                        className="font-bold text-slate-900 hover:text-amber-800 hover:underline"
                      >
                        {hl.targetKind === 'companion' && hl.companionTitle
                          ? `${hl.companionTitle} ↗`
                          : `《民法典》第${hl.articleNo}条【${art?.summaryTitle || ''}】 ↗`}
                      </button>
                    </div>
                    <p
                      className={`text-xs sm:text-sm leading-relaxed px-2.5 py-1.5 rounded-lg ${
                        hl.color === 'rose'
                          ? 'bg-rose-100/70 text-rose-950 border-l-4 border-rose-500'
                          : 'bg-amber-100/70 text-slate-900 border-l-4 border-amber-500'
                      }`}
                    >
                      “{hl.quote}”
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteHighlight(hl.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 shrink-0"
                    title="移除此划线"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 视图 2：重点标星与已贯通条文速查清单 */}
      {filter === 'focus_articles' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {focusArticles.length === 0 ? (
            <div className="md:col-span-2 rounded-2xl bg-white border border-slate-200 p-10 text-center text-xs sm:text-sm text-slate-500">
              暂无重点标星条文。阅读法条时点击右上角「⭐ 办案重点」，系统会自动将其收入此处并同步生成 FSRS 复习闪卡！
            </div>
          ) : (
            focusArticles.map((prog) => {
              const art = articlesByNo.get(prog.articleNo);
              if (!art) return null;
              return (
                <button
                  key={prog.articleNo}
                  type="button"
                  onClick={() => onJumpCivilArticle(prog.articleNo)}
                  className="text-left rounded-2xl bg-white border border-slate-200 hover:border-amber-400 p-4 space-y-1.5 transition flex items-start justify-between gap-3 group"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-xs">
                      <span
                        className={`px-2 py-0.5 rounded font-bold ${
                          prog.status === 'mastered'
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-amber-100 text-amber-950'
                        }`}
                      >
                        {prog.status === 'mastered' ? '✅ 已贯通' : '⭐ 办案重点'}
                      </span>
                      <span className="font-bold text-slate-900 group-hover:text-amber-800 text-sm">
                        第{art.articleNo}条【{art.summaryTitle}】
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {art.fullText}
                    </p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-amber-600 shrink-0 mt-1" />
                </button>
              );
            })
          )}
        </div>
      )}

      {/* 视图 3：个人实务笔记流 */}
      {filter !== 'highlights' && filter !== 'focus_articles' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredNotes.length === 0 ? (
            <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-2">
              <PenLine className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">暂无匹配的实务笔记</div>
              <p className="text-xs text-slate-500">
                你可以在任意条文右侧随手记录办案要点，或在「AI 问答」后点击「存入本条双链笔记」一键沉淀至此。
              </p>
            </div>
          ) : (
            filteredNotes.map((n) => {
              const art = articlesByNo.get(n.articleNo);
              return (
                <div
                  key={n.id}
                  className="rounded-2xl bg-white border border-slate-200/90 p-4 sm:p-5 flex flex-col justify-between space-y-3 shadow-xs"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-950 font-bold">
                          {n.category}
                        </span>
                        <button
                          type="button"
                          onClick={() => onJumpCivilArticle(n.articleNo)}
                          className="font-bold text-indigo-900 hover:underline"
                        >
                          第{n.articleNo}条【{art?.summaryTitle || ''}】↗
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteNote(n.id)}
                        className="text-slate-400 hover:text-rose-600"
                        title="删除笔记"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {n.title && (
                      <h3 className="font-bold text-slate-900 text-sm">{n.title}</h3>
                    )}

                    <div className="text-xs sm:text-sm text-slate-700 whitespace-pre-wrap leading-relaxed line-clamp-6">
                      {n.content.split(/(\[\[\s*(?:第)?\d{1,4}(?:条)?\s*\]\])/g).map((part, pIdx) => {
                        const m = part.match(/^\[\[\s*(?:第)?(\d{1,4})(?:条)?\s*\]\]$/);
                        if (m) {
                          const targetNo = Number(m[1]);
                          const targetArt = articlesByNo.get(targetNo);
                          return (
                            <button
                              key={pIdx}
                              type="button"
                              onClick={() => onJumpCivilArticle(targetNo)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.2 mx-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold text-xs transition"
                            >
                              <Link2 className="w-3 h-3" />第{targetNo}条
                              {targetArt ? `·${targetArt.summaryTitle.slice(0, 6)}` : ''}
                            </button>
                          );
                        }
                        return <React.Fragment key={pIdx}>{part}</React.Fragment>;
                      })}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-400">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {n.linkedArticles.map((lNo) => (
                        <button
                          key={lNo}
                          type="button"
                          onClick={() => onJumpCivilArticle(lNo)}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 font-semibold hover:bg-amber-100"
                        >
                          <Link2 className="w-3 h-3" />第{lNo}条
                        </button>
                      ))}
                      {n.sourceUrl && (
                        <a
                          href={n.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-indigo-700 font-semibold hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" /> 参考源↗
                        </a>
                      )}
                    </div>
                    <span>{new Date(n.updatedAt).toLocaleDateString('zh-CN')}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
