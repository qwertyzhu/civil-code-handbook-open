import type {
  CompanionDocItem,
  StatuteArticle,
  UserNoteRecord,
} from '../types';
import { hubFetch, type HubConnection } from './hubApi';
import { getLocalTodayIso } from './legalDeadline';
import { isExcludedFromDefaultAiMount, resolveStatuteStatus } from './statuteVersion';

export type AiProviderKind =
  | 'deepseek'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'ollama'
  | 'custom';

export type LegacyAiProviderKind =
  | AiProviderKind
  | 'openrouter'
  | 'xai'
  | 'siliconflow'
  | 'zhipu'
  | 'dashscope';

export interface AiTutorConfig {
  provider: AiProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
  enableThinking: boolean;
}

export interface HubAiStatus {
  provider: LegacyAiProviderKind;
  baseUrl: string;
  model: string;
  hasServerKey: boolean;
  maskedKey: string;
}

export const AI_PROVIDER_PRESETS: Record<
  AiProviderKind,
  { label: string; defaultBaseUrl: string; defaultModel: string; hint: string; isLocalDefault?: boolean }
> = {
  deepseek: {
    label: 'DeepSeek 官方 API',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    hint: '官方直连（联网外部服务）；日常用 deepseek-chat，复杂推演可用 deepseek-reasoner。',
  },
  openai: {
    label: 'OpenAI 官方 API',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    hint: '官方 OpenAI 协议（联网外部服务），自动适配推理模型参数。',
  },
  anthropic: {
    label: 'Anthropic Claude 官方 API',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    hint: '原生 /v1/messages 协议（联网外部服务）。',
  },
  gemini: {
    label: 'Google Gemini 官方 API',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    hint: 'Google AI Studio OpenAI 兼容端点（联网外部服务）。',
  },
  ollama: {
    label: '本机 Ollama（本地/局域网模型）',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'qwen3.5:latest',
    hint: '仅连接本机或自建局域网地址，不向外部云端发送内容。',
    isLocalDefault: true,
  },
  custom: {
    label: '自定义兼容接口（OpenAI / Anthropic 协议）',
    defaultBaseUrl: '',
    defaultModel: '',
    hint: '静默兼容其他第三方 OpenAI/Anthropic 协议接口或自建网关；如涉及未脱敏客户信息，请勿发送至第三方聚合/中转通道。',
  },
};

export function normalizeProviderKind(raw: string | undefined | null): AiProviderKind {
  if (
    raw === 'deepseek' ||
    raw === 'openai' ||
    raw === 'anthropic' ||
    raw === 'gemini' ||
    raw === 'ollama' ||
    raw === 'custom'
  ) {
    return raw;
  }
  return raw ? 'custom' : 'deepseek';
}

const AI_CONFIG_KEY = 'civil_code_ai_tutor_config_v2';

export function loadAiTutorConfig(): AiTutorConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Omit<AiTutorConfig, 'provider'>> & {
        provider?: string;
      };
      const prov = normalizeProviderKind(p.provider);
      const preset = AI_PROVIDER_PRESETS[prov];
      return {
        provider: prov,
        baseUrl: p.baseUrl ?? preset.defaultBaseUrl,
        apiKey: p.apiKey || '',
        model: p.model || preset.defaultModel,
        enableThinking: p.enableThinking ?? false,
      };
    }
  } catch {
    // ignore
  }
  return {
    provider: 'deepseek',
    baseUrl: AI_PROVIDER_PRESETS.deepseek.defaultBaseUrl,
    apiKey: '',
    model: AI_PROVIDER_PRESETS.deepseek.defaultModel,
    enableThinking: false,
  };
}

export function saveAiTutorConfig(cfg: AiTutorConfig): void {
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(cfg));
}

export interface AiDestinationInfo {
  isLocal: boolean;
  hostLabel: string;
  label: string;
  viaHub: boolean;
  warning: string;
}

export function isLocalOrLanHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) {
      return true;
    }
    if (/^10\./.test(h) || /^192\.168\./.test(h)) return true;
    const m172 = /^172\.(\d{1,3})\./.exec(h);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
    return false;
  } catch {
    return false;
  }
}

export function describeAiDestination(
  config: AiTutorConfig,
  hubStatus: HubAiStatus | null
): AiDestinationInfo {
  const effectiveUrl = (config.baseUrl || hubStatus?.baseUrl || '').trim();
  let hostLabel = effectiveUrl || '未配置接口地址';
  try {
    if (effectiveUrl) hostLabel = new URL(effectiveUrl).host;
  } catch {
    // keep raw label
  }
  const isLocal = config.provider === 'ollama' ? isLocalOrLanHost(effectiveUrl || 'http://127.0.0.1:11434') : isLocalOrLanHost(effectiveUrl);
  const viaHub = Boolean(hubStatus?.hasServerKey && !config.apiKey.trim());
  const isCustomExternal = config.provider === 'custom' && !isLocal;

  if (isLocal) {
    return {
      isLocal: true,
      hostLabel,
      label: `本地 / 局域网模型 (${hostLabel})`,
      viaHub,
      warning: '请求仅发往本机或局域网推理服务，但仍建议核实目标地址归属。',
    };
  }
  return {
    isLocal: false,
    hostLabel,
    label: `外部云端 API (${hostLabel})${viaHub ? ' · 经服务端转发' : ''}`,
    viaHub,
    warning: isCustomExternal
      ? '当前为自定义外部接口：严禁发送未脱敏客户卷宗、当事人身份信息、银行账号或未公开和解底价。'
      : '当前为外部联网接口：问题及你主动勾选的笔记将发送至该服务商；请先完成脱敏复核。',
  };
}

/**
 * 基础本地正则脱敏（仅覆盖常见证件号/手机号/银行卡号/邮箱；无法替代人工审查当事人姓名与案情细节）。
 */
export function redactSensitiveNoteText(text: string): string {
  return text
    .replace(/\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g, '[已脱敏身份证号]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[已脱敏手机号]')
    .replace(/(?<!\d)\d{16,19}(?!\d)/g, '[已脱敏卡号/账号]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[已脱敏邮箱]');
}

export type AiContextTarget =
  | { kind: 'civil'; article: StatuteArticle }
  | { kind: 'companion'; item: CompanionDocItem };

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  createdAt: number;
  /** 本轮提问是否显式附带了个人笔记（用于追踪历史上下文中可能残留的笔记信息） */
  includedNoteIds?: string[];
  providerHost?: string;
}

export interface BuildLegalRagOptions {
  /** 仅包含用户显式勾选同意发送的个人笔记；默认空数组（严禁默认外发） */
  selectedNotes?: UserNoteRecord[];
  /** 是否对显式勾选的笔记启用基础本地正则脱敏 */
  redactSelectedNotes?: boolean;
  /** 效力判定基准日 YYYY-MM-DD（默认今日；用于排除尚未施行/已被替代的默认关联法源） */
  asOfDate?: string;
}

export function buildLegalRagSystemPrompt(
  target: AiContextTarget,
  articlesByNo: Map<number, StatuteArticle>,
  companionItemsById: Map<string, CompanionDocItem>,
  options: BuildLegalRagOptions = {}
): string {
  const selectedNotes = Array.isArray(options.selectedNotes)
    ? options.selectedNotes
    : [];
  const shouldRedact = Boolean(options.redactSelectedNotes);
  const asOfDate = options.asOfDate || getLocalTodayIso();
  const blocks: string[] = [
    '你是一位精通《中华人民共和国民法典》、最高人民法院全系配套司法解释、商事单行法与民事诉讼证据规则的资深中国民商事诉讼与非诉律师导师。',
    '【严格执业与防幻觉铁律】：',
    '1. 你必须严格以【下方注入的本地权威法规与司法解释原文】为首要依据进行拆解、答疑与推演；严禁编造不存在的法条条号、严禁把旧《合同法》《担保法》已废止规则当作现行法、严禁捏造虚假裁判文书案号。',
    '2. 回答应兼具法教义学深度与办案实战价值：区分【诉讼视角（请求权基础、构成要件、谁主张谁举证、常见抗辩）】与【非诉视角（意思自治特约空间、合同条款排雷与示范写法）】。',
    '3. 当你在正文中引用《民法典》具体条号时，请写作 `[[第585条]]` 这样的双括号格式（前端会自动将其渲染为可点击跳转的法条胶囊）。',
    '',
    '================ 当前研习锚定权威法源上下文 ================',
  ];

  if (target.kind === 'civil') {
    const art = target.article;
    blocks.push(
      `【核心主条文】《中华人民共和国民法典》（${art.bookTitle} / ${art.chapterTitle}）${art.articleLabel}（第${art.articleNo}条 · ${art.summaryTitle}）：`,
      art.fullText,
      `规范属性：${art.normCategory} ｜ 任意性可特约：${art.isDefaultRule ? '是（含约定优先空间）' : '否'} ｜ 含但书例外：${art.hasProviso ? '是' : '否'}`
    );

    const interps = (art.judicialInterpRefs || [])
      .map((r) => companionItemsById.get(r.id))
      .filter(
        (x): x is CompanionDocItem =>
          !!x && !isExcludedFromDefaultAiMount(x, asOfDate)
      )
      .slice(0, 6);

    if (interps.length > 0) {
      blocks.push('', `【同屏挂载最高法配套司法解释原文（截至 ${asOfDate} 施行中）】：`);
      for (const ji of interps) {
        blocks.push(`- 《${ji.shortTitle}》（${ji.docNo}）${ji.articleLabel}：${ji.content}`);
      }
    }

    const sisters = (art.sisterLawRefs || [])
      .map((id) => companionItemsById.get(id))
      .filter(
        (x): x is CompanionDocItem =>
          !!x && !isExcludedFromDefaultAiMount(x, asOfDate)
      )
      .slice(0, 4);

    if (sisters.length > 0) {
      blocks.push('', `【联动民商事单行法 / 诉讼证据程序法原文（截至 ${asOfDate} 施行中）】：`);
      for (const si of sisters) {
        blocks.push(`- 《${si.shortTitle}》${si.articleLabel}：${si.content}`);
      }
    }

    if (art.cases.length > 0) {
      blocks.push('', '【关联最高法指导案例 / 典型案例裁判要旨】：');
      for (const c of art.cases.slice(0, 3)) {
        blocks.push(`- [${c.source}] ${c.title}：${c.holdingGist}`);
      }
    }

    if (selectedNotes.length > 0) {
      blocks.push('', '【用户本次显式勾选附带的个人笔记（非公开法源，仅供结合分析）】：');
      for (const n of selectedNotes) {
        const rawTitle = n.title ? `${n.title}：` : '';
        const body = shouldRedact
          ? redactSensitiveNoteText(`${rawTitle}${n.content}`)
          : `${rawTitle}${n.content}`;
        blocks.push(`- [${n.category}] ${body}`);
      }
    }
  } else {
    const item = target.item;
    const eff = resolveStatuteStatus(item, asOfDate);
    if (eff.status !== 'effective') {
      blocks.push(
        `【⚠️ 效力状态强制提醒（截至 ${asOfDate}）】本条所属版本当前状态为「${eff.badgeText}」。${eff.detailText} 回答时必须明确提示用户，严禁将该版本当作 ${asOfDate} 现行有效法律直接适用！`
      );
    }
    blocks.push(
      `【当前研习配套法规/司解条文】《${item.fullTitle || item.shortTitle}》（${item.docNo} · 效力：${eff.badgeText}）${item.articleLabel}：`,
      item.content
    );
    if (item.linkedArticles.length > 0) {
      blocks.push('', '【本条反向关联的《民法典》条文原文】：');
      for (const no of item.linkedArticles.slice(0, 5)) {
        const cArt = articlesByNo.get(no);
        if (cArt) {
          blocks.push(`- 《民法典》第${no}条【${cArt.summaryTitle}】：${cArt.fullText}`);
        }
      }
    }
  }

  if (target.kind === 'companion' && selectedNotes.length > 0) {
    blocks.push('', '【用户本次显式勾选附带的个人笔记（非公开法源，仅供结合分析）】：');
    for (const n of selectedNotes) {
      const rawTitle = n.title ? `${n.title}：` : '';
      const body = shouldRedact
        ? redactSensitiveNoteText(`${rawTitle}${n.content}`)
        : `${rawTitle}${n.content}`;
      blocks.push(`- [${n.category}] ${body}`);
    }
  }

  return blocks.join('\n');
}

export async function fetchHubAiStatus(
  hub: HubConnection
): Promise<{
  hubAiConfig: HubAiStatus | null;
  ollamaOnline: boolean;
  ollamaModels: string[];
}> {
  try {
    const res = await hubFetch(hub, '/api/ai/providers', {
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const data = await res.json();
      return {
        hubAiConfig: data.hubAiConfig || null,
        ollamaOnline: !!data.ollamaOnline,
        ollamaModels: data.ollamaModels || [],
      };
    }
  } catch {
    // ignore
  }
  return { hubAiConfig: null, ollamaOnline: false, ollamaModels: [] };
}

export async function saveHubAiConfigToServer(
  hub: HubConnection,
  cfg: AiTutorConfig
): Promise<{ ok: boolean; hubAiConfig?: HubAiStatus; error?: string }> {
  try {
    const res = await hubFetch(hub, '/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: cfg.provider,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
      }),
      signal: AbortSignal.timeout(4000),
    });
    return await res.json();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '无法连接总控服务端',
    };
  }
}

export async function streamLegalAiAnswer(params: {
  hub: HubConnection;
  config: AiTutorConfig;
  systemPrompt: string;
  history: ChatTurn[];
  userQuestion: string;
  signal: AbortSignal;
  onDelta: (delta: string, thinkingDelta: string) => void;
}): Promise<void> {
  const { hub, config, systemPrompt, history, userQuestion, signal, onDelta } =
    params;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-8).map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: userQuestion },
  ];

  // 1. 优先通过 NAS / 总控服务端网关发起在线 API 流式调用（免跨域 + 自动复用服务端托管 Key）
  try {
    const res = await hubFetch(hub, '/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: config.provider,
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        messages,
        enableThinking: config.enableThinking,
      }),
      signal,
    });

    if (res.status === 400 || res.status === 401) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error || `总控拒绝请求 (HTTP ${res.status})`);
    }
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          const parsed = JSON.parse(payload);
          if (parsed.error) {
            throw new Error(parsed.error);
          }
          if (parsed.delta || parsed.thinkingDelta) {
            onDelta(parsed.delta || '', parsed.thinkingDelta || '');
          }
        }
      }
      return;
    }
  } catch (err) {
    if (signal.aborted) return;
    if (
      err instanceof Error &&
      !/Failed to fetch|NetworkError|Load failed/i.test(err.message)
    ) {
      throw err;
    }
  }

  // 2. 降级直连通道：单文件 HTML 离线未连总控服务时，使用本机保存的 API Key 浏览器直连国内外接口
  if (config.provider !== 'ollama' && config.apiKey.trim()) {
    const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
    const isAnthropic =
      config.provider === 'anthropic' || cleanBase.includes('api.anthropic.com');

    if (isAnthropic) {
      const anthropicEndpoint = cleanBase.endsWith('/messages')
        ? cleanBase
        : cleanBase.endsWith('/v1')
        ? `${cleanBase}/messages`
        : `${cleanBase}/v1/messages`;
      const sysText = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');
      const chatMsgs = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        }));
      const directRes = await fetch(anthropicEndpoint, {
        method: 'POST',
        headers: {
          'x-api-key': config.apiKey.trim(),
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: 4096,
          ...(sysText ? { system: sysText } : {}),
          messages: chatMsgs,
          stream: true,
        }),
        signal,
      });
      if (!directRes.ok || !directRes.body) {
        throw new Error(`直连 Claude API 失败 (HTTP ${directRes.status})`);
      }
      const reader = directRes.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const p = JSON.parse(payload);
            if (p?.type === 'content_block_delta') {
              const d = p.delta || {};
              onDelta(
                d.type === 'text_delta' ? d.text || '' : '',
                d.type === 'thinking_delta' ? d.thinking || '' : ''
              );
            }
          } catch {
            // ignore
          }
        }
      }
      return;
    }

    const endpoint = cleanBase.endsWith('/chat/completions')
      ? cleanBase
      : `${cleanBase}/chat/completions`;
    const isReasoningNoTemp = /^(o1|o3|o4|gpt-5)/i.test(config.model.trim());
    const directRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: true,
        ...(isReasoningNoTemp ? {} : { temperature: 0.3 }),
      }),
      signal,
    });
    if (!directRes.ok || !directRes.body) {
      throw new Error(`直连在线 API 失败 (HTTP ${directRes.status})`);
    }
    const reader = directRes.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const p = JSON.parse(payload);
          const ch = p?.choices?.[0]?.delta;
          onDelta(ch?.content || '', ch?.reasoning_content || '');
        } catch {
          // ignore
        }
      }
    }
    return;
  }

  throw new Error('请先点击右上角「配置在线 API」填入你的第三方 API Key');
}
