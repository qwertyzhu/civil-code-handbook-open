import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Briefcase,
  Check,
  Copy,
  ExternalLink,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CitationCartItem } from '../types';
import {
  loadBackupTargetsConfig,
  pushCitationCartToNotion,
  searchNotionPages,
  type NotionSearchPageItem,
} from '../lib/syncEngine';
import type { HubConnection } from '../lib/hubApi';

interface CitationCartDrawerProps {
  items: CitationCartItem[];
  hub: HubConnection;
  onOpenNotionSettings?: () => void;
  onRemove: (key: string) => void;
  onMove: (idx: number, dir: -1 | 1) => void;
  onClear: () => void;
  onJumpCivil: (articleNo: number) => void;
  onJumpCompanion: (docId: string, itemId: string) => void;
  onDraftWithAi: (combinedPrompt: string, anchorArticleNo: number) => void;
}

const CN_SEQ = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

export const CitationCartDrawer: React.FC<CitationCartDrawerProps> = ({
  items,
  hub,
  onOpenNotionSettings,
  onRemove,
  onMove,
  onClear,
  onJumpCivil,
  onJumpCompanion,
  onDraftWithAi,
}) => {
  const [open, setOpen] = useState(false);
  const [formatMode, setFormatMode] = useState<'full' | 'compact'>('full');
  const [copied, setCopied] = useState(false);

  const [notionOpen, setNotionOpen] = useState(false);
  const [caseTitle, setCaseTitle] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<NotionSearchPageItem[]>([]);
  const [pushing, setPushing] = useState(false);
  const [notionFeedback, setNotionFeedback] = useState<{
    ok: boolean;
    msg: string;
    url?: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const compiledText = useMemo(() => {
    if (items.length === 0) return '';
    if (formatMode === 'compact') {
      const refs = items.map((it) => it.formalRef);
      if (refs.length === 1) return `依据${refs[0]}之规定`;
      return `依据${refs.slice(0, -1).join('、')}及${refs[refs.length - 1]}之规定`;
    }
    return items
      .map((it, idx) => {
        const prefix = items.length > 1 ? `${CN_SEQ[idx] || idx + 1}、` : '';
        return `${prefix}${it.fullCitation}`;
      })
      .join('\n\n');
  }, [items, formatMode]);

  const handleSearchNotion = async () => {
    setSearching(true);
    setNotionFeedback(null);
    try {
      const cfg = loadBackupTargetsConfig();
      const res = await searchNotionPages(hub, searchQuery, cfg.notionToken);
      if (res.ok) {
        setSearchResults(res.results || []);
        if (!res.results || res.results.length === 0) {
          setNotionFeedback({
            ok: false,
            msg: '未搜到匹配页面（请确认已在 Notion「办案空间」右上角 ··· → Connections 中添加集成）',
          });
        }
      } else {
        setNotionFeedback({ ok: false, msg: res.error || '搜索 Notion 页面失败' });
      }
    } catch (err) {
      setNotionFeedback({
        ok: false,
        msg: `搜索失败：${err instanceof Error ? err.message : '请确认后台总控服务在线'}`,
      });
    } finally {
      setSearching(false);
    }
  };

  const handlePushToNotion = async (
    targetMode: 'database' | 'append_page',
    targetPage?: NotionSearchPageItem
  ) => {
    setPushing(true);
    setNotionFeedback(null);
    try {
      const cfg = loadBackupTargetsConfig();
      const res = await pushCitationCartToNotion(hub, {
        targetMode,
        targetPageId: targetPage?.id,
        targetPageUrl: targetPage?.url,
        notionDatabaseUrl: cfg.notionDatabaseUrl,
        notionToken: cfg.notionToken || undefined,
        caseTitle: caseTitle.trim() || undefined,
        compiledText,
        items,
      });
      if (res.ok) {
        setNotionFeedback({
          ok: true,
          msg:
            targetMode === 'append_page'
              ? `已将 ${items.length} 条法源组合追加写入 Notion 页面「${targetPage?.title || '目标案件页'}」！`
              : `已将 ${items.length} 条法源组合结构化归档至 Notion「律师研习笔记与办案摘录库」！`,
          url: res.notionUrl,
        });
      } else {
        setNotionFeedback({ ok: false, msg: res.error || '推送至 Notion 失败' });
      }
    } catch (err) {
      setNotionFeedback({
        ok: false,
        msg: `推送异常：${err instanceof Error ? err.message : '请确认后台总控服务在线'}`,
      });
    } finally {
      setPushing(false);
    }
  };

  if (items.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-18 lg:bottom-6 right-4 sm:right-6 z-40 inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-950 hover:bg-slate-900 text-amber-300 border border-amber-400/50 shadow-xl text-xs sm:text-sm font-bold transition cursor-pointer"
      >
        <Briefcase className="w-4 h-4 text-amber-400" />
        <span>办案引文篮 ({items.length})</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-6"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[88vh] rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-950 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-amber-400" />
                <h2 className="font-bold text-sm sm:text-base">
                  办案多条文组合引文篮（共 {items.length} 条法源）
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClear();
                    setOpen(false);
                  }}
                  className="text-xs text-slate-400 hover:text-rose-300 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 清空
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-500">
                  已选法条与司法解释顺位（可按“总则/基本义务→违约或侵权请求权→司解细则”调整顺序）：
                </div>
                {items.map((it, idx) => (
                  <div
                    key={it.key}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        if (it.kind === 'civil' && it.articleNo) {
                          onJumpCivil(it.articleNo);
                        } else if (it.companionDocId && it.companionItemId) {
                          onJumpCompanion(it.companionDocId, it.companionItemId);
                        }
                      }}
                      className="text-left min-w-0 flex-1 flex items-center gap-2 overflow-hidden hover:text-amber-800"
                    >
                      <span className="font-bold text-slate-900 shrink-0">{it.shortLabel}</span>
                      <span className="text-slate-500 truncate">{it.summaryHint}</span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onMove(idx, -1)}
                        className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"
                        title="上移"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === items.length - 1}
                        onClick={() => onMove(idx, 1)}
                        className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"
                        title="下移"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemove(it.key)}
                        className="p-1 rounded text-slate-400 hover:text-rose-600"
                        title="移出引文篮"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setFormatMode('full')}
                      className={`px-3 py-1 rounded-lg transition ${
                        formatMode === 'full'
                          ? 'bg-slate-900 text-amber-300'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      起诉状/代理词标准全引文
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormatMode('compact')}
                      className={`px-3 py-1 rounded-lg transition ${
                        formatMode === 'compact'
                          ? 'bg-slate-900 text-amber-300'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      法律意见书精简依据串
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNotionOpen((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                      notionOpen
                        ? 'bg-slate-900 text-amber-300 border-slate-900'
                        : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                    }`}
                  >
                    📓 推送至 Notion 案件页 / 笔记库
                  </button>
                </div>

                {notionOpen && (
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-bold text-indigo-950">
                        📓 Notion 案卷联动（一键归档至笔记库，或搜你的 Notion 案件页直接追加）
                      </span>
                      {onOpenNotionSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            onOpenNotionSettings();
                          }}
                          className="text-[11px] font-semibold text-indigo-700 hover:underline"
                        >
                          配置 Notion Token →
                        </button>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={caseTitle}
                        onChange={(e) => setCaseTitle(e.target.value)}
                        placeholder="可选标题：如「某买卖合同违约金调减案代理词法源组合」"
                        className="flex-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-white text-slate-800"
                      />
                      <button
                        type="button"
                        disabled={pushing}
                        onClick={() => handlePushToNotion('database')}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold disabled:opacity-50 shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {pushing ? '写入中…' : '归档至研习笔记库'}
                      </button>
                    </div>

                    <div className="pt-2 border-t border-indigo-200/70 space-y-2">
                      <div className="flex gap-2">
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              handleSearchNotion();
                            }
                          }}
                          placeholder="搜索你的 Notion 案件页（如：案件整理、劳务合同、其他案件…留空列最近页面）"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800"
                        />
                        <button
                          type="button"
                          disabled={searching}
                          onClick={handleSearchNotion}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white font-bold disabled:opacity-50 shrink-0"
                        >
                          <Search className="w-3.5 h-3.5" />
                          {searching ? '搜索中…' : '搜案件页'}
                        </button>
                      </div>

                      {searchResults.length > 0 && (
                        <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                          {searchResults.map((pg) => (
                            <div
                              key={pg.id}
                              className="flex items-center justify-between gap-2 bg-white rounded-lg border border-slate-200 px-2.5 py-1.5"
                            >
                              <span className="truncate font-semibold text-slate-800 min-w-0 flex-1">
                                📄 {pg.title}
                              </span>
                              <button
                                type="button"
                                disabled={pushing}
                                onClick={() => handlePushToNotion('append_page', pg)}
                                className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 disabled:opacity-50"
                              >
                                追加到此页
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {notionFeedback && (
                      <div
                        className={`rounded-lg px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 flex-wrap ${
                          notionFeedback.ok
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border border-rose-200'
                        }`}
                      >
                        <span>{notionFeedback.msg}</span>
                        {notionFeedback.url && (
                          <a
                            href={notionFeedback.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-bold underline shrink-0"
                          >
                            <ExternalLink className="w-3 h-3" /> 在 Notion 打开 ↗
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <textarea
                  readOnly
                  rows={formatMode === 'full' ? 7 : 3}
                  value={compiledText}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:text-sm text-slate-800 leading-relaxed focus:outline-none"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const firstCivil = items.find((x) => x.articleNo)?.articleNo || 577;
                  const prompt = `我已针对手头案件选定以下 ${items.length} 条《民法典》及配套司法解释依据组合：\n\n${items
                    .map((it, i) => `${i + 1}. ${it.fullCitation}`)
                    .join(
                      '\n'
                    )}\n\n请帮我做两件事：\n1. 检查这组请求权基础/抗辩依据在体系逻辑上是否严密，有无遗漏关键配套条文（如时效、管辖、举证或连带责任规则）？\n2. 基于这组法条，直接起草一段逻辑严密、可直接粘贴进【民事起诉状/代理词】或【合同法律审查意见】的“法律适用与说理论证”标准段落。`;
                  setOpen(false);
                  onDraftWithAi(prompt, firstCivil);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-950 hover:bg-indigo-900 text-amber-300 text-xs font-bold transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                用 AI 基于此法条组合起草代理词/论证段
              </button>

              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(compiledText);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-900" /> 已复制整套法律依据
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" /> 一键复制粘贴至 Word 文书
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
