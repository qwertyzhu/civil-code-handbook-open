import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Eraser,
  Link2,
  Loader2,
  Lock,
  Send,
  Server,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type {
  CompanionDocItem,
  NoteCategory,
  StatuteArticle,
  UserNoteRecord,
} from '../types';
import {
  AI_PROVIDER_PRESETS,
  buildLegalRagSystemPrompt,
  describeAiDestination,
  fetchHubAiStatus,
  loadAiTutorConfig,
  normalizeProviderKind,
  redactSensitiveNoteText,
  saveAiTutorConfig,
  saveHubAiConfigToServer,
  streamLegalAiAnswer,
  type AiContextTarget,
  type AiProviderKind,
  type AiTutorConfig,
  type ChatTurn,
  type HubAiStatus,
} from '../lib/aiTutor';
import { renderFormattedLegalText } from '../lib/formatText';
import type { HubConnection } from '../lib/hubApi';

interface AiTutorDrawerProps {
  open: boolean;
  target: AiContextTarget | null;
  prefillPrompt?: { id: string; text: string } | null;
  hub: HubConnection;
  articlesByNo: Map<number, StatuteArticle>;
  companionItemsById: Map<string, CompanionDocItem>;
  allActiveNotes: UserNoteRecord[];
  onClose: () => void;
  onJumpCivilArticle: (articleNo: number) => void;
  onSaveAiToNote: (
    articleNo: number,
    category: NoteCategory,
    title: string,
    content: string
  ) => void;
}

const QUICK_PROMPTS = [
  {
    label: '🔍 通俗拆解 + 立法本意',
    prompt:
      '请用通俗透彻的语言帮我拆解本条的核心含义、立法背后的利益衡量逻辑，以及与旧法相比有哪些关键变化或实务易错点？',
  },
  {
    label: '⚔️ 诉讼原被告攻防推演',
    prompt:
      '请分别站在【原告代理律师】与【被告代理律师】双重视角，详细梳理适用本条时的请求权构成要件、举证责任分配、高胜率抗辩反击切入点及证据清单。',
  },
  {
    label: '✍️ 非诉合同排雷与示范条款',
    prompt:
      '结合本条及配套司法解释，分析在起草或审查商业合同时最容易踩的风险坑点，并直接拟定一段可落地复用的标准安全示范条款。',
  },
  {
    label: '⚖️ 易混条文对比辨析',
    prompt:
      '请找出《民法典》及配套单行法中与本条最容易混淆的相近制度或条文，从适用前提、构成要件、法律后果及期间四个维度做结构化对比。',
  },
  {
    label: '🧩 出道实务小案例考我',
    prompt:
      '请基于本条及配套司法解释，现场编拟一道贴近中国法院真实审判实务的疑难小案例考考我（请先只给出案情事实和2个设问，暂时不要揭晓答案，等我回答后你再按请求权基础批改点评）。',
  },
  {
    label: '📜 串联配套司解深度串讲',
    prompt:
      '请将本条与上下文挂载的最高法配套司法解释、关联单行法条文串联起来，讲清楚司法解释是如何细化、补充或限缩本条适用的？',
  },
];

function renderAiMessageLine(
  line: string,
  articlesByNo: Map<number, StatuteArticle>,
  onJump: (no: number) => void
) {
  const parts = line.split(/(\[\[\s*(?:第)?\d{1,4}(?:条)?\s*\]\])/g);
  return parts.map((part, idx) => {
    const m = part.match(/^\[\[\s*(?:第)?(\d{1,4})(?:条)?\s*\]\]$/);
    if (m) {
      const no = Number(m[1]);
      const art = articlesByNo.get(no);
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onJump(no)}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.2 mx-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold text-xs transition"
        >
          <Link2 className="w-3 h-3" />第{no}条
          {art ? `·${art.summaryTitle.slice(0, 6)}` : ''}↗
        </button>
      );
    }
    return <React.Fragment key={idx}>{renderFormattedLegalText(part)}</React.Fragment>;
  });
}

export const AiTutorDrawer: React.FC<AiTutorDrawerProps> = ({
  open,
  target,
  prefillPrompt,
  hub,
  articlesByNo,
  companionItemsById,
  allActiveNotes,
  onClose,
  onJumpCivilArticle,
  onSaveAiToNote,
}) => {
  const [config, setConfig] = useState<AiTutorConfig>(() => loadAiTutorConfig());
  const [hubStatus, setHubStatus] = useState<HubAiStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [savingHubCfg, setSavingHubCfg] = useState(false);
  const [hubSaveToast, setHubSaveToast] = useState<string | null>(null);

  const [sessions, setSessions] = useState<Record<string, ChatTurn[]>>({});
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedToastId, setSavedToastId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // 个人笔记默认严禁外发：仅发送用户针对当前条文显式勾选的笔记 ID
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>([]);
  const [redactNotes, setRedactNotes] = useState<boolean>(true);
  const [showOutboundPreview, setShowOutboundPreview] = useState<boolean>(false);
  const [providerChangedNotice, setProviderChangedNotice] = useState<boolean>(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollBottomRef = useRef<HTMLDivElement>(null);

  const sessionKey = useMemo(() => {
    if (!target) return 'global';
    return target.kind === 'civil'
      ? `civil-${target.article.articleNo}`
      : `comp-${target.item.id}`;
  }, [target]);

  const turns = sessions[sessionKey] || [];

  const anchorNotes = useMemo(() => {
    if (!target) return [];
    if (target.kind === 'civil') {
      return allActiveNotes.filter((n) => n.articleNo === target.article.articleNo);
    }
    const linkedSet = new Set(target.item.linkedArticles || []);
    return allActiveNotes.filter((n) => linkedSet.has(n.articleNo));
  }, [target, allActiveNotes]);

  const selectedNotes = useMemo(() => {
    if (selectedNoteIds.length === 0) return [];
    const picked = new Set(selectedNoteIds);
    return anchorNotes.filter((n) => picked.has(n.id));
  }, [anchorNotes, selectedNoteIds]);

  const destination = useMemo(
    () => describeAiDestination(config, hubStatus),
    [config, hubStatus]
  );

  const recentHistory = useMemo(() => turns.slice(-8), [turns]);

  const historyHasSharedNotes = useMemo(
    () => recentHistory.some((t) => (t.includedNoteIds?.length || 0) > 0),
    [recentHistory]
  );

  // 切换锚定条文或关闭抽屉时，清空已勾选笔记，避免跨条文误外发
  useEffect(() => {
    setSelectedNoteIds([]);
    setShowOutboundPreview(false);
    setProviderChangedNotice(false);
  }, [sessionKey]);

  // 若某条已勾选笔记被删除，自动移出勾选集合
  useEffect(() => {
    const validIds = new Set(anchorNotes.map((n) => n.id));
    setSelectedNoteIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [anchorNotes]);

  useEffect(() => {
    if (!open) return;
    fetchHubAiStatus(hub).then(({ hubAiConfig, ollamaModels: oModels }) => {
      setHubStatus(hubAiConfig);
      setOllamaModels(oModels);
      if (hubAiConfig?.hasServerKey) {
        const merged: AiTutorConfig = {
          ...config,
          provider: normalizeProviderKind(hubAiConfig.provider),
          baseUrl: hubAiConfig.baseUrl,
          model: hubAiConfig.model,
        };
        setConfig(merged);
        saveAiTutorConfig(merged);
      }
    });
  }, [open, hub]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    scrollBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, streaming]);

  useEffect(() => {
    if (prefillPrompt?.text) {
      setInput(prefillPrompt.text);
    }
  }, [prefillPrompt?.id]);

  const updateConfig = (patch: Partial<AiTutorConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveAiTutorConfig(next);
  };

  const handleSwitchProvider = (prov: AiProviderKind) => {
    const preset = AI_PROVIDER_PRESETS[prov];
    updateConfig({
      provider: prov,
      baseUrl: preset.defaultBaseUrl,
      model:
        prov === 'ollama' && ollamaModels[0] ? ollamaModels[0] : preset.defaultModel,
    });
    // 切换服务商时自动取消个人笔记勾选，避免旧授权沿用到新接口
    setSelectedNoteIds([]);
    if (turns.length > 0) {
      setProviderChangedNotice(true);
    }
  };

  const handleToggleNote = (noteId: string) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId]
    );
  };

  const handleStartFreshSession = () => {
    setSessions((prev) => ({ ...prev, [sessionKey]: [] }));
    setProviderChangedNotice(false);
    setErrorMsg(null);
  };

  const handleSaveToHub = async () => {
    setSavingHubCfg(true);
    setHubSaveToast(null);
    const res = await saveHubAiConfigToServer(hub, config);
    setSavingHubCfg(false);
    if (res.ok && res.hubAiConfig) {
      setHubStatus(res.hubAiConfig);
      setHubSaveToast('✅ 已保存至总控服务端！你的手机、iPad 与电脑现已全部自动共享此在线 API');
      setTimeout(() => {
        setHubSaveToast(null);
        setShowSettings(false);
      }, 2200);
    } else {
      setHubSaveToast(`⚠️ ${res.error || '保存失败，已暂存本机浏览器'}`);
    }
  };

  const targetTitle = useMemo(() => {
    if (!target) return '民法体系实务问答';
    if (target.kind === 'civil') {
      return `《民法典》第${target.article.articleNo}条【${target.article.summaryTitle}】`;
    }
    return `《${target.item.shortTitle}》${target.item.articleLabel}`;
  }, [target]);

  const ragStatsLabel = useMemo(() => {
    if (!target) return '';
    const notePart =
      selectedNotes.length > 0
        ? ` + 已勾选 ${selectedNotes.length} 条个人笔记${redactNotes ? '（基础脱敏）' : ''}`
        : ' · 不含个人笔记';
    if (target.kind === 'civil') {
      const iCount = target.article.judicialInterpRefs.length;
      const sCount = target.article.sisterLawRefs.length;
      return `公开法源：本条 + ${iCount} 条司解 + ${sCount} 条关联法${notePart}`;
    }
    return `公开法源：《${target.item.shortTitle}》本条及关联民法典第 ${target.item.linkedArticles.join('/')} 条${notePart}`;
  }, [target, selectedNotes.length, redactNotes]);

  const sendQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || !target || streaming) return;

    setErrorMsg(null);
    setInput('');
    const includedIds = selectedNotes.map((n) => n.id);
    const now = Date.now();
    const userTurn: ChatTurn = {
      id: `u-${now}`,
      role: 'user',
      content: q,
      createdAt: now,
      includedNoteIds: includedIds.length > 0 ? includedIds : undefined,
      providerHost: destination.hostLabel,
    };
    const assistantId = `a-${now + 1}`;
    const assistantTurn: ChatTurn = {
      id: assistantId,
      role: 'assistant',
      content: '',
      thinking: '',
      createdAt: now + 1,
      includedNoteIds: includedIds.length > 0 ? includedIds : undefined,
      providerHost: destination.hostLabel,
    };

    const prevTurns = sessions[sessionKey] || [];
    setSessions((prev) => ({
      ...prev,
      [sessionKey]: [...prevTurns, userTurn, assistantTurn],
    }));

    const systemPrompt = buildLegalRagSystemPrompt(
      target,
      articlesByNo,
      companionItemsById,
      {
        selectedNotes,
        redactSelectedNotes: redactNotes,
      }
    );

    const ac = new AbortController();
    abortRef.current = ac;
    setStreaming(true);

    try {
      await streamLegalAiAnswer({
        hub,
        config,
        systemPrompt,
        history: prevTurns,
        userQuestion: q,
        signal: ac.signal,
        onDelta: (delta, thinkingDelta) => {
          setSessions((prev) => {
            const list = [...(prev[sessionKey] || [])];
            const idx = list.findIndex((t) => t.id === assistantId);
            if (idx !== -1) {
              list[idx] = {
                ...list[idx],
                content: list[idx].content + delta,
                thinking: (list[idx].thinking || '') + thinkingDelta,
              };
            }
            return { ...prev, [sessionKey]: list };
          });
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleSaveTurnToNote = (turn: ChatTurn) => {
    if (!target || !turn.content.trim()) return;
    const anchorArticleNo =
      target.kind === 'civil'
        ? target.article.articleNo
        : target.item.linkedArticles[0] || 1;
    const noteTitle =
      target.kind === 'civil'
        ? `AI 实务深度解析：第${anchorArticleNo}条`
        : `AI 解析：《${target.item.shortTitle}》${target.item.articleLabel}`;

    onSaveAiToNote(anchorArticleNo, '理论札记', noteTitle, turn.content.trim());
    setSavedToastId(turn.id);
    setTimeout(() => setSavedToastId(null), 2200);
  };

  if (!open || !target) return null;

  const isAiConfigured = Boolean(
    hubStatus?.hasServerKey || config.apiKey.trim() || config.provider === 'ollama'
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI 实务问答抽屉"
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'rgba(34, 31, 27, 0.22)' }}
      onClick={onClose}
    >
      <div
        className="desk-drawer-enter w-full max-w-2xl h-full bg-surface shadow-desk border-l border-line flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 抽屉顶部栏（清晰显示锚定条文与目的地，配置折入齿轮） */}
        <div className="px-4 sm:px-5 py-3.5 bg-surface text-ink border-b border-line flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-accent shrink-0" />
              <h2 className="font-statute font-bold text-sm sm:text-base truncate">
                围绕 {targetTitle}
              </h2>
            </div>
            <p className="text-[11px] text-muted mt-0.5 truncate">
              {ragStatsLabel}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              aria-expanded={showSettings}
              className={`min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                showSettings
                  ? 'bg-accent text-on-accent border-accent font-semibold'
                  : 'bg-canvas text-ink border-line hover:bg-surface-alt'
              }`}
              title="配置模型接口（折入齿轮，不遮挡对话）"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span className="max-w-[120px] truncate">
                {isAiConfigured ? config.model || '已配置' : '配置模型'}
              </span>
            </button>

            {turns.length > 0 && (
              <button
                type="button"
                onClick={handleStartFreshSession}
                className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-alt"
                title="开启新会话（清空当前条文对话历史）"
              >
                <Eraser className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              aria-label="关闭 AI 抽屉"
              onClick={onClose}
              className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-alt"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 未配置模型时的轻量引导条（不默认铺开整块表单） */}
        {!isAiConfigured && !showSettings && (
          <div className="px-4 py-2.5 bg-canvas border-b border-line flex items-center justify-between gap-2 flex-wrap text-xs shrink-0">
            <span className="text-muted">
              当前未配置 AI 模型接口；查阅法典与本地笔记不受影响。
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 rounded-lg border border-line bg-surface text-ink hover:bg-surface-alt font-medium"
              >
                仅查本地法源
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="px-2.5 py-1 rounded-lg bg-accent text-on-accent hover:bg-accent-hover font-semibold"
              >
                配置模型
              </button>
            </div>
          </div>
        )}

        {/* 在线第三方 API 配置与 NAS 总控统一托管面板 */}
        {showSettings && (
          <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3 text-xs shrink-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-bold text-slate-900 flex items-center gap-1.5">
                <Cloud className="w-4 h-4 text-indigo-600" />
                在线第三方大模型 API 配置（推荐托管在 NAS 总控，手机电脑一次配置全端免填）
              </span>
              {hubStatus?.hasServerKey && (
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold text-[11px]">
                  ✓ 总控服务端已存密钥：{hubStatus.maskedKey}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  在线服务商预设
                </label>
                <select
                  value={config.provider}
                  onChange={(e) =>
                    handleSwitchProvider(e.target.value as AiProviderKind)
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
                >
                  {Object.entries(AI_PROVIDER_PRESETS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  模型名称 (Model)
                </label>
                {config.provider === 'ollama' && ollamaModels.length > 0 ? (
                  <select
                    value={config.model}
                    onChange={(e) => updateConfig({ model: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  >
                    {ollamaModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={config.model}
                    onChange={(e) => updateConfig({ model: e.target.value })}
                    placeholder="如 deepseek-chat / deepseek-reasoner / gpt-4o"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                )}
              </div>
            </div>

            {config.provider !== 'ollama' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    API 接口地址 (Base URL)
                  </label>
                  <input
                    value={config.baseUrl}
                    onChange={(e) => updateConfig({ baseUrl: e.target.value })}
                    placeholder="https://api.deepseek.com/v1"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    第三方 API Key
                  </label>
                  <input
                    type="password"
                    value={config.apiKey}
                    onChange={(e) => updateConfig({ apiKey: e.target.value })}
                    placeholder={
                      hubStatus?.hasServerKey
                        ? `已由总控托管 (${hubStatus.maskedKey})，留空即直接复用`
                        : '粘贴 sk-... 密钥'
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
              <span className="text-[11px] text-slate-500">
                {AI_PROVIDER_PRESETS[config.provider].hint}
              </span>
              <button
                type="button"
                disabled={savingHubCfg}
                onClick={handleSaveToHub}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold transition"
              >
                <Server className="w-3.5 h-3.5" />
                {savingHubCfg
                  ? '保存中…'
                  : '保存至总控服务端（手机电脑全端共享）'}
              </button>
            </div>

            {hubSaveToast && (
              <div className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                {hubSaveToast}
              </div>
            )}
          </div>
        )}

        {/* 对话内容流 */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50/50">
          <div className="rounded-2xl bg-white border border-amber-200/80 p-4 space-y-3 shadow-2xs">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Bot className="w-4 h-4 text-amber-600" />
              <span>已锚定 {targetTitle} 全套权威条文与司法解释上下文，点选高频指令或直接提问：</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp.label}
                  disabled={streaming}
                  onClick={() => sendQuestion(qp.prompt)}
                  className="text-left px-3 py-2 rounded-xl border border-slate-200 hover:border-amber-400 bg-slate-50/70 hover:bg-amber-50/60 text-xs font-semibold text-slate-800 transition disabled:opacity-40"
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>

          {turns.map((t, tIdx) =>
            t.role === 'user' ? (
              <div key={t.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-tr-xs bg-slate-900 text-white px-4 py-2.5 text-xs sm:text-sm leading-relaxed shadow-xs">
                  {t.content}
                </div>
              </div>
            ) : (
              <div
                key={t.id}
                className="rounded-2xl bg-white border border-slate-200/90 p-4 space-y-3 shadow-2xs"
              >
                {t.thinking && (
                  <details className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600">
                    <summary className="cursor-pointer font-semibold text-indigo-800">
                      💭 展开查看深度推理链 (Reasoning)
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap leading-relaxed text-[11px]">
                      {t.thinking}
                    </p>
                  </details>
                )}

                {t.content ? (
                  <div className="space-y-2 text-xs sm:text-sm text-slate-800 leading-relaxed">
                    {t.content.split('\n').map((line, lIdx) => {
                      const trimmed = line.trim();
                      if (!trimmed) return <div key={lIdx} className="h-1" />;
                      if (trimmed.startsWith('### ')) {
                        return (
                          <h4
                            key={lIdx}
                            className="font-bold text-slate-950 text-sm pt-2"
                          >
                            {trimmed.slice(4)}
                          </h4>
                        );
                      }
                      if (trimmed.startsWith('## ')) {
                        return (
                          <h3
                            key={lIdx}
                            className="font-bold text-slate-950 text-base pt-2 border-b border-slate-100 pb-1"
                          >
                            {trimmed.slice(3)}
                          </h3>
                        );
                      }
                      return (
                        <div key={lIdx} className="whitespace-pre-wrap">
                          {renderAiMessageLine(
                            line,
                            articlesByNo,
                            onJumpCivilArticle
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  streaming && (
                    <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                      <span>正在通过在线大模型结合本地权威法条与司解生成解析…</span>
                    </div>
                  )
                )}

                {t.content && !(streaming && tIdx === turns.length - 1) && (
                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-end gap-2 text-xs">
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(t.content);
                        setCopiedId(t.id);
                        setTimeout(() => setCopiedId(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 font-medium"
                    >
                      {copiedId === t.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" /> 已复制
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> 复制解析
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleSaveTurnToNote(t)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold transition"
                    >
                      {savedToastId === t.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" /> 已存入本条双链笔记
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="w-3.5 h-3.5" /> 存入本条双链笔记
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 font-medium">
              ⚠️ {errorMsg}
            </div>
          )}

          <div ref={scrollBottomRef} />
        </div>

        {/* 底部发送范围预览 + 个人笔记显式勾选栏 */}
        <div className="bg-slate-50 border-t border-slate-200 px-3 sm:px-4 py-2 text-[11px] shrink-0 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0 text-slate-700">
              <Lock
                className={`w-3.5 h-3.5 shrink-0 ${
                  destination.isLocal ? 'text-emerald-700' : 'text-amber-700'
                }`}
              />
              <span className="truncate font-medium">
                发往：{destination.label} · 公开法源
                {selectedNotes.length > 0 ? ` + ${selectedNotes.length} 条个人笔记` : '（默认不发个人笔记）'}
                {recentHistory.length > 0 ? ` + 最近 ${recentHistory.length} 条历史` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowOutboundPreview((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-semibold shrink-0"
            >
              <span>
                {anchorNotes.length > 0
                  ? `附带笔记 (${selectedNotes.length}/${anchorNotes.length}) / 预览`
                  : '发送范围预览'}
              </span>
              {showOutboundPreview ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronUp className="w-3 h-3" />
              )}
            </button>
          </div>

          {(historyHasSharedNotes || providerChangedNotice) && (
            <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-amber-950">
              <span className="flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                {providerChangedNotice
                  ? '已切换模型接口并取消笔记勾选；当前对话历史仍会随追问发送，建议开启新会话。'
                  : '当前对话历史包含此前附带过个人笔记的轮次；取消勾选仅影响新系统提示，历史问答仍会附带发送。'}
              </span>
              <button
                type="button"
                onClick={handleStartFreshSession}
                className="px-2 py-0.5 rounded bg-amber-900 text-white font-semibold shrink-0 hover:bg-amber-800"
              >
                新会话
              </button>
            </div>
          )}

          {showOutboundPreview && (
            <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-2 max-h-52 overflow-y-auto">
              <div className="text-slate-600">{destination.warning}</div>
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                <span className="font-bold text-slate-800">
                  显式选择要随本次提问发送的个人笔记（默认全不选）：
                </span>
                {anchorNotes.length > 0 && (
                  <label className="inline-flex items-center gap-1 text-slate-600 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={redactNotes}
                      onChange={(e) => setRedactNotes(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    基础正则脱敏（证件/手机/卡号/邮箱）
                  </label>
                )}
              </div>

              {anchorNotes.length === 0 ? (
                <div className="text-slate-400">当前条文暂无本地个人笔记，本次仅发送公开法律依据。</div>
              ) : (
                <div className="space-y-1.5">
                  {anchorNotes.map((n) => {
                    const checked = selectedNoteIds.includes(n.id);
                    const previewBody = redactNotes
                      ? redactSensitiveNoteText(n.content)
                      : n.content;
                    return (
                      <label
                        key={n.id}
                        className={`flex items-start gap-2 rounded-lg border p-2 cursor-pointer transition ${
                          checked
                            ? 'bg-amber-50/70 border-amber-300'
                            : 'bg-slate-50/60 border-slate-200 hover:bg-slate-100/70'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleNote(n.id)}
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-800 truncate">
                            [{n.category}] {n.title || '未命名笔记'}
                          </div>
                          <div className="text-slate-600 line-clamp-2 break-all">
                            {previewBody.slice(0, 140)}
                            {previewBody.length > 140 ? '…' : ''}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部提问输入栏 */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="p-3 sm:p-4 bg-white border-t border-slate-200 flex items-end gap-2 shrink-0 pb-safe"
        >
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendQuestion(input);
              }
            }}
            placeholder={`围绕 ${targetTitle} 提问（回车发送，Shift+回车换行）…`}
            className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:border-amber-500 resize-none"
          />
          {streaming ? (
            <button
              type="button"
              onClick={stopGeneration}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" /> 停止
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition"
            >
              <Send className="w-3.5 h-3.5" /> 提问
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
