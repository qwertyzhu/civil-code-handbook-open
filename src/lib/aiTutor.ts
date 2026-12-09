import type {
  CompanionDocItem,
  StatuteArticle,
  UserNoteRecord,
} from '../types';
import { isStaticHostingWithoutExplicitHub, hubFetch, type HubConnection } from './hubApi';
import { getLocalTodayIso } from './legalDeadline';
import {
  isExcludedFromDefaultAiMount,
  resolveCivilCodeStatus,
  resolveStatuteStatus,
  type StatuteEffectiveStatus,
} from './statuteVersion';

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

export type AiCredentialMode = 'hub_managed' | 'client_explicit';

export interface AiTutorConfig {
  provider: AiProviderKind;
  baseUrl: string;
  apiKey: string;
  /** 显式 API Key 所绑定的标准化目标地址（protocol//host[:port]/path），防止切换服务商/URL 时串发 */
  apiKeyBoundTo?: string;
  /** 明确区分「仅用服务端托管密钥」与「客户端显式密钥」，避免静默混用 */
  credentialMode?: AiCredentialMode;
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

/**
 * 将 AI 接口地址标准化为 protocol//host[:nonDefaultPort]/normalizedPath，用于凭据绑定与会话隔离。
 */
export function normalizeAiDestinationKey(
  rawBaseUrl: string | undefined | null,
  provider?: AiProviderKind
): string {
  const raw = (rawBaseUrl ?? '').trim() || (provider ? AI_PROVIDER_PRESETS[provider].defaultBaseUrl : '');
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const protocol = u.protocol.toLowerCase();
    const hostname = u.hostname.toLowerCase();
    const isDefaultPort =
      (protocol === 'https:' && u.port === '443') ||
      (protocol === 'http:' && u.port === '80');
    const portPart = u.port && !isDefaultPort ? `:${u.port}` : '';
    const pathname = u.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
    return `${protocol}//${hostname}${portPart}${pathname}`;
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
}

/**
 * 不可变更新 AI 配置：一旦目标地址（协议/主机/端口/路径）或服务商变更，自动清空旧显式 apiKey。
 */
export function applyAiConfigPatch(
  prev: AiTutorConfig,
  patch: Partial<AiTutorConfig>
): { next: AiTutorConfig; keyCleared: boolean; destinationChanged: boolean } {
  const nextProvider = patch.provider ?? prev.provider;
  const nextBaseUrl = patch.baseUrl !== undefined ? patch.baseUrl : prev.baseUrl;
  const prevDest = normalizeAiDestinationKey(prev.baseUrl, prev.provider);
  const nextDest = normalizeAiDestinationKey(nextBaseUrl, nextProvider);
  const destinationChanged = prevDest !== nextDest || nextProvider !== prev.provider;

  if (nextProvider === 'ollama') {
    const hadKey = Boolean(prev.apiKey.trim());
    return {
      next: {
        ...prev,
        ...patch,
        provider: 'ollama',
        baseUrl: nextBaseUrl,
        apiKey: '',
        apiKeyBoundTo: '',
        credentialMode: undefined,
      },
      keyCleared: hadKey,
      destinationChanged,
    };
  }

  if (patch.apiKey !== undefined) {
    const trimmed = patch.apiKey.trim();
    return {
      next: {
        ...prev,
        ...patch,
        provider: nextProvider,
        baseUrl: nextBaseUrl,
        apiKey: patch.apiKey,
        apiKeyBoundTo: trimmed ? nextDest : '',
        credentialMode: trimmed
          ? 'client_explicit'
          : patch.credentialMode ?? (prev.credentialMode === 'hub_managed' ? 'hub_managed' : undefined),
      },
      keyCleared: Boolean(prev.apiKey.trim()) && !trimmed,
      destinationChanged,
    };
  }

  if (destinationChanged) {
    const hadKey = Boolean(prev.apiKey.trim());
    return {
      next: {
        ...prev,
        ...patch,
        provider: nextProvider,
        baseUrl: nextBaseUrl,
        apiKey: '',
        apiKeyBoundTo: '',
        credentialMode: patch.credentialMode ?? undefined,
      },
      keyCleared: hadKey,
      destinationChanged: true,
    };
  }

  const keepBound = prev.apiKey.trim() ? prev.apiKeyBoundTo || nextDest : '';
  return {
    next: {
      ...prev,
      ...patch,
      provider: nextProvider,
      baseUrl: nextBaseUrl,
      apiKeyBoundTo: keepBound,
    },
    keyCleared: false,
    destinationChanged: false,
  };
}

export function switchAiProviderConfig(
  prev: AiTutorConfig,
  prov: AiProviderKind,
  firstOllamaModel?: string
): { next: AiTutorConfig; keyCleared: boolean; destinationChanged: boolean } {
  const preset = AI_PROVIDER_PRESETS[prov];
  return applyAiConfigPatch(prev, {
    provider: prov,
    baseUrl: preset.defaultBaseUrl,
    model: prov === 'ollama' && firstOllamaModel ? firstOllamaModel : preset.defaultModel,
    credentialMode: undefined,
  });
}

/**
 * 合并总控服务端托管配置：严禁将浏览器本地为其他地址填写的显式 apiKey 静默保留并带往 Hub 上游。
 * - 若用户已显式启用本地密钥（client_explicit）且指向不同地址，则保留用户本地配置不覆盖；
 * - 否则采用服务端托管配置并强制清空客户端 apiKey（标记 hub_managed）。
 */
export function mergeHubAiStatusConfig(
  prev: AiTutorConfig,
  hubAiConfig: HubAiStatus | null,
  options: { forceAdoptHub?: boolean } = {}
): AiTutorConfig {
  if (!hubAiConfig?.hasServerKey) return prev;
  const hubProvider = normalizeProviderKind(hubAiConfig.provider);
  const hubDest = normalizeAiDestinationKey(hubAiConfig.baseUrl, hubProvider);
  const prevDest = normalizeAiDestinationKey(prev.baseUrl, prev.provider);
  const hasExplicitClientKey =
    Boolean(prev.apiKey.trim()) && prev.credentialMode === 'client_explicit';

  if (!options.forceAdoptHub && hasExplicitClientKey && prevDest === (prev.apiKeyBoundTo || prevDest)) {
    return prev;
  }

  return {
    ...prev,
    provider: hubProvider,
    baseUrl: hubAiConfig.baseUrl || hubDest,
    model: hubAiConfig.model || AI_PROVIDER_PRESETS[hubProvider].defaultModel,
    apiKey: '',
    apiKeyBoundTo: '',
    credentialMode: 'hub_managed',
  };
}

/**
 * 校验客户端显式 API Key 与当前标准化目标地址是否匹配（防跨上游串发最后一道闸门）。
 */
export function resolveEffectiveClientApiKey(config: AiTutorConfig): {
  apiKey: string;
  mismatch: boolean;
  destinationKey: string;
} {
  const destinationKey = normalizeAiDestinationKey(config.baseUrl, config.provider);
  if (config.provider === 'ollama' || config.credentialMode === 'hub_managed') {
    return { apiKey: '', mismatch: false, destinationKey };
  }
  const raw = (config.apiKey || '').trim();
  if (!raw) {
    return { apiKey: '', mismatch: false, destinationKey };
  }
  if (config.apiKeyBoundTo && config.apiKeyBoundTo !== destinationKey) {
    return { apiKey: '', mismatch: true, destinationKey };
  }
  return { apiKey: raw, mismatch: false, destinationKey };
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
      const baseUrl = p.baseUrl ?? preset.defaultBaseUrl;
      const destKey = normalizeAiDestinationKey(baseUrl, prov);
      const rawKey = prov === 'ollama' ? '' : (p.apiKey || '').trim();
      const storedBound = typeof p.apiKeyBoundTo === 'string' ? p.apiKeyBoundTo : '';
      const boundMatches = !storedBound || storedBound === destKey;
      const safeKey = rawKey && boundMatches ? p.apiKey || '' : '';
      const credentialMode: AiCredentialMode | undefined =
        prov === 'ollama'
          ? undefined
          : safeKey
          ? 'client_explicit'
          : p.credentialMode === 'hub_managed'
          ? 'hub_managed'
          : undefined;
      return {
        provider: prov,
        baseUrl,
        apiKey: safeKey,
        apiKeyBoundTo: safeKey ? destKey : '',
        credentialMode,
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
    apiKeyBoundTo: '',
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
  destinationKey: string;
  credentialLabel: string;
  label: string;
  viaHub: boolean;
  keyMismatch: boolean;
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
  const destinationKey = normalizeAiDestinationKey(effectiveUrl, config.provider);
  let hostLabel = effectiveUrl || '未配置接口地址';
  try {
    if (effectiveUrl) hostLabel = new URL(effectiveUrl).host;
  } catch {
    // keep raw label
  }
  const keyCheck = resolveEffectiveClientApiKey(config);
  const hubDest = hubStatus?.hasServerKey
    ? normalizeAiDestinationKey(hubStatus.baseUrl, normalizeProviderKind(hubStatus.provider))
    : '';
  const isLocal =
    config.provider === 'ollama'
      ? isLocalOrLanHost(effectiveUrl || 'http://127.0.0.1:11434')
      : isLocalOrLanHost(effectiveUrl);
  const viaHub = Boolean(
    hubStatus?.hasServerKey &&
      !keyCheck.apiKey &&
      !keyCheck.mismatch &&
      (!hubDest || !destinationKey || hubDest === destinationKey)
  );
  const credentialLabel =
    config.provider === 'ollama'
      ? '本地无密钥模式'
      : keyCheck.mismatch
      ? '密钥与当前地址不匹配（已拦截）'
      : keyCheck.apiKey
      ? '客户端显式 Key（已绑定当前地址）'
      : viaHub
      ? `服务端托管密钥 (${hubStatus?.maskedKey || 'Hub'})`
      : '未配置密钥';
  const isCustomExternal = config.provider === 'custom' && !isLocal;

  if (isLocal) {
    return {
      isLocal: true,
      hostLabel,
      destinationKey,
      credentialLabel,
      label: `本地 / 局域网模型 (${hostLabel})`,
      viaHub,
      keyMismatch: keyCheck.mismatch,
      warning: '请求仅发往本机或局域网推理服务，但仍建议核实目标地址归属；你输入的提问文本同样会发往该地址。',
    };
  }
  return {
    isLocal: false,
    hostLabel,
    destinationKey,
    credentialLabel,
    label: `外部云端 API (${hostLabel})${viaHub ? ' · 服务端托管' : keyCheck.apiKey ? ' · 显式密钥' : ''}`,
    viaHub,
    keyMismatch: keyCheck.mismatch,
    warning: isCustomExternal
      ? '当前为自定义外部接口：严禁发送未脱敏客户卷宗、当事人姓名/身份信息、银行账号或未公开和解底价。基础正则脱敏无法识别姓名或自由文本案情。'
      : '当前为外部联网接口：你输入的提问、案情细节及主动勾选的笔记均会发往该服务商；基础正则脱敏仅覆盖证件号/手机号/卡号/邮箱，不能替代人工脱敏复核。',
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

export type AiSessionPrivacyMode = 'public' | 'private';

export interface AiEvidenceItem {
  /** 本轮唯一可核验依据编号（如 S1、S2） */
  sourceId: string;
  kind: 'civil' | 'companion' | 'case';
  label: string;
  shortLabel: string;
  articleNo?: number;
  docId?: string;
  itemId?: string;
  caseId?: string;
  linkedArticleNo?: number;
  docNo?: string;
  versionLabel?: string;
  effectiveStatus?: StatuteEffectiveStatus;
  effectiveBadge?: string;
  asOfDate: string;
  officialUrl?: string;
  isTeachingExample?: boolean;
  text: string;
}

export interface AiEvidenceBundle {
  asOfDate: string;
  items: AiEvidenceItem[];
  /** 因缺少施行日（unknown）而未默认作为「施行中」挂载的关联法源说明 */
  unverifiedStatusLabels: string[];
  excludedNonEffectiveCount: number;
  hasTargetNonEffectiveWarning: boolean;
  targetWarningText?: string;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  createdAt: number;
  /** 本轮提问是否显式附带了个人笔记（用于追踪历史上下文中可能残留的笔记信息） */
  includedNoteIds?: string[];
  /** 所在会话隔离级别：public=仅公开法源，private=曾附带个人笔记 */
  privacyMode?: AiSessionPrivacyMode;
  providerHost?: string;
  /** 发送该轮次时的标准化目标地址 key，防跨目的地复用历史 */
  destinationKey?: string;
  /** 发送该轮次时的全局效力查询基准日 YYYY-MM-DD，防跨基准日复用历史 */
  asOfDate?: string;
  /** 本轮实际注入提示词的结构化证据清单，仅允许据此渲染可点击依据链接 */
  evidence?: AiEvidenceItem[];
}

export function normalizeNoteIdSet(noteIds?: readonly string[]): string[] {
  if (!Array.isArray(noteIds) || noteIds.length === 0) return [];
  return Array.from(new Set(noteIds.map((id) => String(id).trim()).filter(Boolean))).sort();
}

export function buildNoteSetSignature(noteIds?: readonly string[]): string {
  return normalizeNoteIdSet(noteIds).join(',');
}

export interface BuildAiSessionKeyOptions {
  noteIds?: readonly string[];
  asOfDate?: string;
  /** 私密会话代次：关闭抽屉或主动退出私密模式后递增，避免重开时静默续用关闭前的旧授权历史 */
  privateEpoch?: number;
}

export function buildAiSessionKey(
  target: AiContextTarget | null,
  config: Pick<AiTutorConfig, 'provider' | 'baseUrl'>,
  privacyMode: AiSessionPrivacyMode,
  options?: BuildAiSessionKeyOptions
): string {
  const anchorKey = !target
    ? 'global'
    : target.kind === 'civil'
    ? `civil-${target.article.articleNo}`
    : `comp-${target.item.id}`;
  const destKey = normalizeAiDestinationKey(config.baseUrl, config.provider) || config.provider;
  const noteSig = privacyMode === 'private' ? buildNoteSetSignature(options?.noteIds) : '';
  const epochPart =
    privacyMode === 'private' && typeof options?.privateEpoch === 'number' && options.privateEpoch > 0
      ? `:e${options.privateEpoch}`
      : '';
  const privacyPart =
    privacyMode === 'private'
      ? `${noteSig ? `private:${noteSig}` : 'private'}${epochPart}`
      : 'public';
  const datePart = options?.asOfDate?.trim() ? `::asof=${options.asOfDate.trim()}` : '';
  return `${anchorKey}::${destKey}::${privacyPart}${datePart}`;
}

/**
 * 发送前历史上下文过滤（纵深防御）：
 * 1. 目的地变更（destinationKey 不一致）自动断开历史，不将旧接口上下文带往新上游；
 * 2. 效力基准日变更（asOfDate 不一致）自动断开历史，防止旧时点问答混入新基准日追问；
 * 3. 公开会话严禁夹带任何含私密笔记的历史，一旦出现私密轮次整段断开；
 * 4. 私密会话显式传入 allowedNoteIds 时，要求历史中每轮私密来源均为当前已授权笔记集合的子集（换选 A→B 时整段断开）。
 */
export function selectOutboundHistory(
  turns: ChatTurn[],
  options: {
    privacyMode: AiSessionPrivacyMode;
    destinationKey: string;
    allowedNoteIds?: readonly string[];
    asOfDate?: string;
    maxTurns?: number;
  }
): ChatTurn[] {
  const maxTurns = options.maxTurns ?? 8;
  if (!Array.isArray(turns) || turns.length === 0) return [];
  const hasForeignDestination = turns.some(
    (t) => t.destinationKey && options.destinationKey && t.destinationKey !== options.destinationKey
  );
  if (hasForeignDestination) return [];

  const targetAsOf = options.asOfDate?.trim();
  if (targetAsOf && turns.some((t) => t.asOfDate && t.asOfDate !== targetAsOf)) {
    return [];
  }

  if (options.privacyMode === 'public') {
    const tainted = turns.some(
      (t) => t.privacyMode === 'private' || (t.includedNoteIds?.length || 0) > 0
    );
    if (tainted) return [];
  } else if (options.allowedNoteIds !== undefined) {
    const allowedSet = new Set(normalizeNoteIdSet(options.allowedNoteIds));
    const hasUnauthorizedTurn = turns.some((t) => {
      const turnNoteIds = normalizeNoteIdSet(t.includedNoteIds);
      if (turnNoteIds.length === 0) {
        return t.privacyMode === 'private';
      }
      return turnNoteIds.some((id) => !allowedSet.has(id));
    });
    if (hasUnauthorizedTurn) return [];
  }

  return turns.slice(-maxTurns);
}

/**
 * 构建本轮可校验的结构化公开法源证据清单；系统提示词与发送前预览共享同一份清单。
 */
export function buildAiEvidence(
  target: AiContextTarget,
  articlesByNo: Map<number, StatuteArticle>,
  companionItemsById: Map<string, CompanionDocItem>,
  asOfDateInput?: string
): AiEvidenceBundle {
  const asOfDate = asOfDateInput || getLocalTodayIso();
  const items: AiEvidenceItem[] = [];
  const unverifiedStatusLabels: string[] = [];
  let excludedNonEffectiveCount = 0;
  let seq = 1;
  const nextId = () => `S${seq++}`;

  const civilEff = resolveCivilCodeStatus(asOfDate);
  const civilNonEffective = civilEff.status !== 'effective';

  if (target.kind === 'civil') {
    const art = target.article;
    const civilWarningText = civilNonEffective
      ? `【⚠️ 主法效力强制提醒（截至 ${asOfDate}）】《中华人民共和国民法典》当前状态为「${civilEff.badgeText}」。${civilEff.detailText} 回答时必须先明确提示「本条截至 ${asOfDate} 尚未施行，仅供现行条文对照，不作为当时当然适用依据」。`
      : undefined;
    items.push({
      sourceId: nextId(),
      kind: 'civil',
      label: civilNonEffective
        ? `《中华人民共和国民法典》${art.articleLabel}（第${art.articleNo}条 · ${art.summaryTitle} · 效力：${civilEff.badgeText}）`
        : `《中华人民共和国民法典》${art.articleLabel}（第${art.articleNo}条 · ${art.summaryTitle}）`,
      shortLabel: `民法典第${art.articleNo}条`,
      articleNo: art.articleNo,
      effectiveStatus: civilEff.status,
      effectiveBadge: civilEff.badgeText,
      asOfDate,
      text: art.fullText,
    });

    const mountedInterps: CompanionDocItem[] = [];
    for (const ref of art.judicialInterpRefs || []) {
      const ji = companionItemsById.get(ref.id);
      if (!ji) continue;
      const st = resolveStatuteStatus(ji, asOfDate);
      if (isExcludedFromDefaultAiMount(ji, asOfDate)) {
        excludedNonEffectiveCount += 1;
        if (st.status === 'unknown') {
          unverifiedStatusLabels.push(`《${ji.shortTitle}》${ji.articleLabel}（${st.badgeText}）`);
        }
        continue;
      }
      mountedInterps.push(ji);
      if (mountedInterps.length >= 6) break;
    }
    for (const ji of mountedInterps) {
      const st = resolveStatuteStatus(ji, asOfDate);
      items.push({
        sourceId: nextId(),
        kind: 'companion',
        label: `《${ji.shortTitle}》（${ji.docNo}）${ji.articleLabel}`,
        shortLabel: `${ji.shortTitle}${ji.articleLabel}`,
        docId: ji.docId,
        itemId: ji.id,
        docNo: ji.docNo,
        versionLabel: ji.versionLabel,
        effectiveStatus: st.status,
        effectiveBadge: st.badgeText,
        asOfDate,
        officialUrl: ji.officialUrl,
        text: ji.content,
      });
    }

    const mountedSisters: CompanionDocItem[] = [];
    for (const id of art.sisterLawRefs || []) {
      const si = companionItemsById.get(id);
      if (!si) continue;
      const st = resolveStatuteStatus(si, asOfDate);
      if (isExcludedFromDefaultAiMount(si, asOfDate)) {
        excludedNonEffectiveCount += 1;
        if (st.status === 'unknown') {
          unverifiedStatusLabels.push(`《${si.shortTitle}》${si.articleLabel}（${st.badgeText}）`);
        }
        continue;
      }
      mountedSisters.push(si);
      if (mountedSisters.length >= 4) break;
    }
    for (const si of mountedSisters) {
      const st = resolveStatuteStatus(si, asOfDate);
      items.push({
        sourceId: nextId(),
        kind: 'companion',
        label: `《${si.shortTitle}》${si.docNo ? `（${si.docNo}）` : ''}${si.articleLabel}`,
        shortLabel: `${si.shortTitle}${si.articleLabel}`,
        docId: si.docId,
        itemId: si.id,
        docNo: si.docNo,
        versionLabel: si.versionLabel,
        effectiveStatus: st.status,
        effectiveBadge: st.badgeText,
        asOfDate,
        officialUrl: si.officialUrl,
        text: si.content,
      });
    }

    for (const c of (art.cases || []).slice(0, 3)) {
      const isExample = Boolean(c.isTeachingExample || c.source.includes('教学示例'));
      items.push({
        sourceId: nextId(),
        kind: 'case',
        label: `[${c.source}] ${c.title}`,
        shortLabel: isExample ? `教学示例·${c.title.slice(0, 10)}` : c.source.slice(0, 14),
        caseId: c.id,
        linkedArticleNo: art.articleNo,
        asOfDate,
        isTeachingExample: isExample,
        text: c.holdingGist,
      });
    }

    return {
      asOfDate,
      items,
      unverifiedStatusLabels: Array.from(new Set(unverifiedStatusLabels)),
      excludedNonEffectiveCount,
      hasTargetNonEffectiveWarning: civilNonEffective,
      targetWarningText: civilWarningText,
    };
  }

  const item = target.item;
  const eff = resolveStatuteStatus(item, asOfDate);
  const hasWarn = eff.status !== 'effective' || (civilNonEffective && (item.linkedArticles?.length || 0) > 0);
  const warningParts: string[] = [];
  if (eff.status !== 'effective') {
    warningParts.push(
      `【⚠️ 效力状态强制提醒（截至 ${asOfDate}）】本条所属版本当前状态为「${eff.badgeText}」。${eff.detailText} 回答时必须明确提示用户「不作为 ${asOfDate} 现行有效依据」，严禁直接当作现行法律适用！`
    );
  }
  if (civilNonEffective && (item.linkedArticles?.length || 0) > 0) {
    warningParts.push(
      `【⚠️ 关联《民法典》效力提醒（截至 ${asOfDate}）】下方反向关联的《民法典》条文状态为「${civilEff.badgeText}」，仅供对照阅读，不得作为 ${asOfDate} 当时当然适用依据。`
    );
  }
  const targetWarningText = warningParts.length > 0 ? warningParts.join('\n') : undefined;

  items.push({
    sourceId: nextId(),
    kind: 'companion',
    label: `《${item.fullTitle || item.shortTitle}》（${item.docNo} · 效力：${eff.badgeText}）${item.articleLabel}`,
    shortLabel: `${item.shortTitle}${item.articleLabel}`,
    docId: item.docId,
    itemId: item.id,
    docNo: item.docNo,
    versionLabel: item.versionLabel,
    effectiveStatus: eff.status,
    effectiveBadge: eff.badgeText,
    asOfDate,
    officialUrl: item.officialUrl,
    text: item.content,
  });

  for (const no of (item.linkedArticles || []).slice(0, 5)) {
    const cArt = articlesByNo.get(no);
    if (!cArt) continue;
    items.push({
      sourceId: nextId(),
      kind: 'civil',
      label: civilNonEffective
        ? `《民法典》第${no}条【${cArt.summaryTitle}】（效力：${civilEff.badgeText}）`
        : `《民法典》第${no}条【${cArt.summaryTitle}】`,
      shortLabel: `民法典第${no}条`,
      articleNo: no,
      effectiveStatus: civilEff.status,
      effectiveBadge: civilEff.badgeText,
      asOfDate,
      text: cArt.fullText,
    });
  }

  return {
    asOfDate,
    items,
    unverifiedStatusLabels: [],
    excludedNonEffectiveCount: 0,
    hasTargetNonEffectiveWarning: hasWarn,
    targetWarningText,
  };
}

export type AiCitationSegment =
  | { type: 'text'; text: string }
  | { type: 'verified'; raw: string; displayText: string; evidence: AiEvidenceItem }
  | { type: 'unverified'; raw: string; displayText: string; reason: string };

/**
 * 严格核验 AI 输出中的引用标记：
 * - 仅允许本轮 `evidence` 清单中真实存在的 `[[S1]]` 或已挂载的 `[[第585条]]` 渲染为可点击依据；
 * - 幻觉条号（如 [[第1500条]]）、存在但未在本轮发送的条号、或无效编号一律标为 unverified（不可点击）。
 */
export function parseAiCitationSegments(
  line: string,
  evidence: AiEvidenceItem[] = []
): AiCitationSegment[] {
  const bySourceId = new Map<string, AiEvidenceItem>();
  const civilByNo = new Map<number, AiEvidenceItem>();
  for (const ev of evidence) {
    bySourceId.set(ev.sourceId.toUpperCase(), ev);
    if (ev.kind === 'civil' && typeof ev.articleNo === 'number') {
      civilByNo.set(ev.articleNo, ev);
    }
  }

  const parts = line.split(/(\[\[\s*(?:S\d+|(?:第)?\d{1,4}(?:条)?)\s*\]\])/gi);
  const segments: AiCitationSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    const mSource = part.match(/^\[\[\s*(S\d+)\s*\]\]$/i);
    if (mSource) {
      const sid = mSource[1].toUpperCase();
      const ev = bySourceId.get(sid);
      if (ev) {
        segments.push({
          type: 'verified',
          raw: part,
          displayText: `${ev.sourceId}·${ev.shortLabel}`,
          evidence: ev,
        });
      } else {
        segments.push({
          type: 'unverified',
          raw: part,
          displayText: sid,
          reason: '本轮未挂载该依据编号',
        });
      }
      continue;
    }

    const mArt = part.match(/^\[\[\s*(?:第)?(\d{1,4})(?:条)?\s*\]\]$/);
    if (mArt) {
      const no = Number(mArt[1]);
      const ev = civilByNo.get(no);
      if (ev) {
        segments.push({
          type: 'verified',
          raw: part,
          displayText: `第${no}条`,
          evidence: ev,
        });
      } else {
        segments.push({
          type: 'unverified',
          raw: part,
          displayText: `第${no}条`,
          reason:
            no < 1 || no > 1260
              ? '条号超出《民法典》1–1260条范围'
              : '未在本轮依据清单中，待人工核对',
        });
      }
      continue;
    }

    segments.push({ type: 'text', text: part });
  }
  return segments;
}

export interface AiCitationSummary {
  status: 'grounded' | 'mixed' | 'unverified_only' | 'no_citations';
  verifiedCount: number;
  unverifiedCount: number;
  verifiedSourceIds: string[];
  unverifiedLabels: string[];
}

/**
 * 汇总整条 AI 回复中的可核验引用标记状态，明确区分「法源标记已定位」、
 * 「含未挂载/越界标记」与「未使用可定位引用标记（未自动核验）」。
 */
export function summarizeAiCitations(
  content: string,
  evidence: AiEvidenceItem[] = []
): AiCitationSummary {
  const verifiedSourceIds = new Set<string>();
  const unverifiedLabels = new Set<string>();
  let verifiedCount = 0;
  let unverifiedCount = 0;

  for (const line of String(content || '').split('\n')) {
    const segs = parseAiCitationSegments(line, evidence);
    for (const seg of segs) {
      if (seg.type === 'verified') {
        verifiedCount += 1;
        verifiedSourceIds.add(seg.evidence.sourceId);
      } else if (seg.type === 'unverified') {
        unverifiedCount += 1;
        unverifiedLabels.add(seg.displayText);
      }
    }
  }

  let status: AiCitationSummary['status'] = 'no_citations';
  if (verifiedCount > 0 && unverifiedCount === 0) status = 'grounded';
  else if (verifiedCount > 0 && unverifiedCount > 0) status = 'mixed';
  else if (unverifiedCount > 0) status = 'unverified_only';

  return {
    status,
    verifiedCount,
    unverifiedCount,
    verifiedSourceIds: Array.from(verifiedSourceIds),
    unverifiedLabels: Array.from(unverifiedLabels),
  };
}

export function normalizeQuoteForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\s，。；：、？！“”‘’"'（）()《》〈〉【】\[\]—\-·….,;:!?]/g, '');
}

/** 校验声称逐字引用的片段是否实际存在于对应证据原文中 */
export function verifyVerbatimQuote(quote: string, evidence: AiEvidenceItem): boolean {
  const q = normalizeQuoteForMatch(quote);
  if (q.length < 4) return false;
  return normalizeQuoteForMatch(evidence.text).includes(q);
}

export interface BuildLegalRagOptions {
  /** 仅包含用户显式勾选同意发送的个人笔记；默认空数组（严禁默认外发） */
  selectedNotes?: UserNoteRecord[];
  /** 是否对显式勾选的笔记启用基础本地正则脱敏 */
  redactSelectedNotes?: boolean;
  /** 效力判定基准日 YYYY-MM-DD（默认今日；仅默认挂载明确 effective 的关联法源） */
  asOfDate?: string;
  /** 可选：复用预构建的结构化证据清单，确保与发送前预览 100% 一致 */
  evidenceBundle?: AiEvidenceBundle;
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
  const bundle =
    options.evidenceBundle ||
    buildAiEvidence(target, articlesByNo, companionItemsById, options.asOfDate);
  const asOfDate = bundle.asOfDate;

  const blocks: string[] = [
    '你是一位精通《中华人民共和国民法典》、最高人民法院全系配套司法解释、商事单行法与民事诉讼证据规则的资深中国民商事诉讼与非诉律师导师。',
    '【严格执业与防幻觉铁律】：',
    '1. 你必须严格以【下方编号证据清单（S1, S2...）】为依据作答；严禁编造不在清单中的法条条号、司法解释或裁判文书案号，严禁把未施行/历史/已废止版本当作现行法直接适用。',
    '2. 回答应兼具法教义学深度与办案实战价值：区分【诉讼视角（请求权基础、构成要件、谁主张谁举证、常见抗辩）】与【非诉视角（意思自治特约空间、合同条款排雷与示范写法）】。',
    '3. 引用本轮清单中的依据时，必须使用双括号编号 `[[S1]]`、`[[S2]]`（前端仅对本轮真实挂载的依据渲染可点击核验按钮；切勿虚构编号）。对标为「教学示例」的条目不得表述为真实裁判案号。',
    '4. 若本轮清单不足以回答用户问题，必须明确说明「本地法库当前未挂载足够依据」，并建议用户切换相关条文或补充争点，不得凭记忆补造条文。',
    '',
    `================ 本轮已挂载公开法源清单（效力基准日：${asOfDate}） ================`,
  ];

  if (bundle.targetWarningText) {
    blocks.push(bundle.targetWarningText);
  }

  if (target.kind === 'civil') {
    const art = target.article;
    const mainEv = bundle.items[0];
    blocks.push(
      `【核心主条文】[${mainEv.sourceId}] ${mainEv.label}（${art.bookTitle} / ${art.chapterTitle}）：`,
      mainEv.text,
      `规范属性：${art.normCategory} ｜ 任意性可特约：${art.isDefaultRule ? '是（含约定优先空间）' : '否'} ｜ 含但书例外：${art.hasProviso ? '是' : '否'}`
    );

    const interpEvs = bundle.items.filter(
      (x) => x.kind === 'companion' && companionItemsById.get(x.itemId || '')?.groupKind === 'interp'
    );
    if (interpEvs.length > 0) {
      blocks.push('', `【同屏挂载最高法配套司法解释原文（截至 ${asOfDate} 明确施行中）】：`);
      for (const ev of interpEvs) {
        blocks.push(`- [${ev.sourceId}] ${ev.label}：${ev.text}`);
      }
    }

    const sisterEvs = bundle.items.filter(
      (x) => x.kind === 'companion' && companionItemsById.get(x.itemId || '')?.groupKind !== 'interp'
    );
    if (sisterEvs.length > 0) {
      blocks.push('', `【联动民商事单行法 / 诉讼证据程序法原文（截至 ${asOfDate} 明确施行中）】：`);
      for (const ev of sisterEvs) {
        blocks.push(`- [${ev.sourceId}] ${ev.label}：${ev.text}`);
      }
    }

    const caseEvs = bundle.items.filter((x) => x.kind === 'case');
    if (caseEvs.length > 0) {
      blocks.push('', '【关联参考案例与教学示例（注意区分真实指导/典型案例与教学示例）】：');
      for (const ev of caseEvs) {
        blocks.push(
          `- [${ev.sourceId}] ${ev.label}${ev.isTeachingExample ? '（非实录个案）' : ''}：${ev.text}`
        );
      }
    }
  } else {
    const mainEv = bundle.items[0];
    blocks.push(`【当前研习配套法规/司解条文】[${mainEv.sourceId}] ${mainEv.label}：`, mainEv.text);
    const linkedCivil = bundle.items.slice(1).filter((x) => x.kind === 'civil');
    if (linkedCivil.length > 0) {
      blocks.push('', '【本条反向关联的《民法典》条文原文】：');
      for (const ev of linkedCivil) {
        blocks.push(`- [${ev.sourceId}] ${ev.label}：${ev.text}`);
      }
    }
  }

  if (bundle.unverifiedStatusLabels.length > 0) {
    blocks.push(
      '',
      `【⚠️ 效力待核实（已排除默认挂载，未按施行中提供）】：${bundle.unverifiedStatusLabels.join('、')}。`
    );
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

  return blocks.join('\n');
}

export async function fetchHubAiStatus(
  hub: HubConnection
): Promise<{
  hubAiConfig: HubAiStatus | null;
  ollamaOnline: boolean;
  ollamaModels: string[];
}> {
  if (isStaticHostingWithoutExplicitHub(hub)) {
    return { hubAiConfig: null, ollamaOnline: false, ollamaModels: [] };
  }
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
  const keyCheck = resolveEffectiveClientApiKey(cfg);
  if (keyCheck.mismatch) {
    return {
      ok: false,
      error: '当前 API Key 绑定于原接口地址，已拦截保存；请重新填写当前目标地址的密钥。',
    };
  }
  try {
    const res = await hubFetch(hub, '/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: cfg.provider,
        baseUrl: cfg.baseUrl,
        apiKey: keyCheck.apiKey,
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
  privacyMode?: AiSessionPrivacyMode;
  allowedNoteIds?: readonly string[];
  asOfDate?: string;
  onDelta: (delta: string, thinkingDelta: string) => void;
}): Promise<void> {
  const {
    hub,
    config,
    systemPrompt,
    history,
    userQuestion,
    signal,
    privacyMode = 'public',
    allowedNoteIds,
    asOfDate,
    onDelta,
  } = params;

  const keyCheck = resolveEffectiveClientApiKey(config);
  if (keyCheck.mismatch) {
    throw new Error(
      '当前 API Key 绑定于旧接口地址，切换服务商或修改 Base URL 后已拦截发送；请重新填入适用于当前地址的密钥。'
    );
  }
  const effectiveApiKey = keyCheck.apiKey;
  const safeHistory = selectOutboundHistory(history, {
    privacyMode,
    destinationKey: keyCheck.destinationKey,
    allowedNoteIds,
    asOfDate,
    maxTurns: 8,
  });

  const messages = [
    { role: 'system', content: systemPrompt },
    ...safeHistory.map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: userQuestion },
  ];

  // 1. 优先通过 NAS / 总控服务端网关发起在线 API 流式调用（纯静态 GitHub Pages 未填远端 Hub 时跳过无意义 405）
  if (!isStaticHostingWithoutExplicitHub(hub)) {
    try {
      const res = await hubFetch(hub, '/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: config.provider,
          baseUrl: config.baseUrl,
          apiKey: effectiveApiKey,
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
  }

  // 2. 降级直连通道：单文件 HTML 或纯静态托管未连总控服务时，使用绑定到当前目标地址的显式 API Key 直连
  if (config.provider !== 'ollama' && effectiveApiKey) {
    const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
    let parsedHost = '';
    try {
      parsedHost = new URL(cleanBase).hostname.toLowerCase();
    } catch {
      parsedHost = '';
    }
    const isAnthropic =
      config.provider === 'anthropic' ||
      (config.provider === 'custom' && parsedHost === 'api.anthropic.com');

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
          'x-api-key': effectiveApiKey,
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
        Authorization: `Bearer ${effectiveApiKey}`,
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

  throw new Error('请先点击右上角「配置模型」填入适用于当前接口的 API Key，或连接自托管服务端。');
}
