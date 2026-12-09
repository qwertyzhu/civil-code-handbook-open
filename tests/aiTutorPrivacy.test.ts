import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDER_PRESETS,
  applyAiConfigPatch,
  buildAiEvidence,
  buildAiSessionKey,
  buildLegalRagSystemPrompt,
  describeAiDestination,
  mergeHubAiStatusConfig,
  normalizeAiDestinationKey,
  normalizeProviderKind,
  parseAiCitationSegments,
  redactSensitiveNoteText,
  resolveEffectiveClientApiKey,
  selectOutboundHistory,
  streamLegalAiAnswer,
  summarizeAiCitations,
  switchAiProviderConfig,
  verifyVerbatimQuote,
  type AiTutorConfig,
  type ChatTurn,
} from '../src/lib/aiTutor';
import type { CompanionDocItem, StatuteArticle, UserNoteRecord } from '../src/types';

function makeArticle(no = 585): StatuteArticle {
  return {
    articleNo: no,
    articleLabel: `第五百八十五条`,
    summaryTitle: '违约金及调整',
    fullText: '当事人可以约定一方违约时应当根据违约情况向对方支付一定数额的违约金。',
    bookId: 'book-3',
    bookTitle: '第三编 合同',
    partTitle: '第一分编 通则',
    chapterTitle: '第八章 违约责任',
    sectionTitle: '',
    normCategory: '裁判规范',
    isDefaultRule: true,
    hasProviso: false,
    keywords: ['违约金'],
    cites: [],
    citedBy: [],
    judicialInterpRefs: [],
    sisterLawRefs: [],
    cases: [],
    corePoints: [],
    practiceTips: [],
  } as unknown as StatuteArticle;
}

function makeNote(id: string, secretMarker: string, contentExtra = ''): UserNoteRecord {
  return {
    id,
    articleNo: 585,
    category: '办案复盘',
    title: `测试笔记-${id}`,
    content: `内部底价标记 ${secretMarker} ${contentExtra}`.trim(),
    tags: [],
    updatedAt: 1700000000000,
  } as unknown as UserNoteRecord;
}

const articlesByNo = new Map<number, StatuteArticle>([[585, makeArticle(585)]]);
const companionById = new Map<string, CompanionDocItem>();

afterEach(() => {
  vi.restoreAllMocks();
});

describe('aiTutor privacy & note isolation', () => {
  it('excludes all personal notes by default when options are omitted', () => {
    const prompt = buildLegalRagSystemPrompt(
      { kind: 'civil', article: makeArticle(585) },
      articlesByNo,
      companionById
    );
    expect(prompt).toContain('第五百八十五条');
    expect(prompt).not.toContain('个人笔记');
    expect(prompt).not.toContain('SECRET_NOTE_ALPHA');
  });

  it('includes only explicitly selected notes and excludes unchecked notes', () => {
    const noteA = makeNote('n1', 'SECRET_NOTE_ALPHA_991');
    const noteB = makeNote('n2', 'SECRET_NOTE_BETA_882');

    const prompt = buildLegalRagSystemPrompt(
      { kind: 'civil', article: makeArticle(585) },
      articlesByNo,
      companionById,
      { selectedNotes: [noteB], redactSelectedNotes: false }
    );

    expect(prompt).toContain('SECRET_NOTE_BETA_882');
    expect(prompt).not.toContain('SECRET_NOTE_ALPHA_991');
  });

  it('applies basic regex redaction when redactSelectedNotes is true', () => {
    const note = makeNote(
      'n3',
      'CASE_TAG',
      '身份证 330106199001011234 手机 13812345678 邮箱 client@example.com 银行卡 6222021202001234567'
    );
    const prompt = buildLegalRagSystemPrompt(
      { kind: 'civil', article: makeArticle(585) },
      articlesByNo,
      companionById,
      { selectedNotes: [note], redactSelectedNotes: true }
    );

    expect(prompt).not.toContain('330106199001011234');
    expect(prompt).not.toContain('13812345678');
    expect(prompt).not.toContain('client@example.com');
    expect(prompt).not.toContain('6222021202001234567');
    expect(prompt).toContain('[已脱敏身份证号]');
    expect(prompt).toContain('[已脱敏手机号]');
    expect(prompt).toContain('[已脱敏邮箱]');
    expect(prompt).toContain('[已脱敏卡号/账号]');
  });

  it('does not leak unchecked notes in either hub gateway or direct browser fallback', async () => {
    const sentBodies: string[] = [];
    const sseChunk = new TextEncoder().encode(
      'data: {"choices":[{"delta":{"content":"收到"}}]}\n\ndata: [DONE]\n\n'
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.body) sentBodies.push(String(init.body));
        if (url.includes('/api/ai/chat')) {
          throw new TypeError('Failed to fetch');
        }
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(sseChunk);
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        );
      })
    );

    const secretMarker = 'TOP_SECRET_SETTLEMENT_XYZ_777';
    const systemPrompt = buildLegalRagSystemPrompt(
      { kind: 'civil', article: makeArticle(585) },
      articlesByNo,
      companionById
    );
    const cfg: AiTutorConfig = {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-synthetic-test-key',
      model: 'deepseek-chat',
      enableThinking: false,
    };

    let received = '';
    await streamLegalAiAnswer({
      hub: { serverBaseUrl: 'http://127.0.0.1:3721', hubAccessToken: '' },
      config: cfg,
      systemPrompt,
      history: [],
      userQuestion: '请分析第585条违约金调减规则',
      signal: new AbortController().signal,
      onDelta: (d) => {
        received += d;
      },
    });

    expect(received).toBe('收到');
    expect(sentBodies.length).toBe(2); // hub attempt + direct fallback
    for (const body of sentBodies) {
      expect(body).not.toContain(secretMarker);
      expect(body).not.toContain('个人笔记');
    }
  });

  it('handles AbortSignal cleanly without throwing or hitting fallback', async () => {
    const ac = new AbortController();
    const fetchMock = vi.fn(async () => {
      ac.abort();
      throw new DOMException('Aborted', 'AbortError');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      streamLegalAiAnswer({
        hub: { serverBaseUrl: 'http://127.0.0.1:3721', hubAccessToken: '' },
        config: {
          provider: 'deepseek',
          baseUrl: 'https://api.deepseek.com/v1',
          apiKey: 'sk-synthetic',
          model: 'deepseek-chat',
          enableThinking: false,
        },
        systemPrompt: 'sys',
        history: [],
        userQuestion: 'q',
        signal: ac.signal,
        onDelta: () => {},
      })
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('distinguishes local vs external destinations and silently maps legacy providers to custom', () => {
    expect(normalizeProviderKind('openrouter')).toBe('custom');
    expect(normalizeProviderKind('siliconflow')).toBe('custom');
    expect(normalizeProviderKind('deepseek')).toBe('deepseek');
    expect(Object.keys(AI_PROVIDER_PRESETS)).toEqual([
      'deepseek',
      'openai',
      'anthropic',
      'gemini',
      'ollama',
      'custom',
    ]);

    const localDest = describeAiDestination(
      {
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        apiKey: '',
        model: 'qwen3.5:latest',
        enableThinking: false,
      },
      null
    );
    expect(localDest.isLocal).toBe(true);

    const cloudDest = describeAiDestination(
      {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test',
        model: 'deepseek-chat',
        enableThinking: false,
      },
      null
    );
    expect(cloudDest.isLocal).toBe(false);
    expect(cloudDest.hostLabel).toBe('api.deepseek.com');
    expect(redactSensitiveNoteText('测试 13900139000')).toBe('测试 [已脱敏手机号]');
  });

  it('binds explicit API keys to normalized destination URLs and clears on provider/URL change or Hub merge', async () => {
    expect(normalizeAiDestinationKey('HTTPS://API.OpenAI.com:443/v1///')).toBe(
      'https://api.openai.com/v1'
    );
    expect(normalizeAiDestinationKey('http://localhost:80/v1/')).toBe('http://localhost/v1');
    expect(normalizeAiDestinationKey('http://localhost:11434/')).toBe('http://localhost:11434');

    const baseCfg: AiTutorConfig = {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      enableThinking: false,
    };
    const { next: withKey } = applyAiConfigPatch(baseCfg, { apiKey: 'sk-deepseek-fixture' });
    expect(withKey.apiKeyBoundTo).toBe('https://api.deepseek.com/v1');
    expect(withKey.credentialMode).toBe('client_explicit');

    // 切换服务商预设 -> 自动清空旧 Key
    const switched = switchAiProviderConfig(withKey, 'openai');
    expect(switched.keyCleared).toBe(true);
    expect(switched.next.apiKey).toBe('');
    expect(switched.next.apiKeyBoundTo).toBe('');

    // 手动修改同一服务商的 Base URL -> 自动清空旧 Key
    const editedUrl = applyAiConfigPatch(withKey, { baseUrl: 'https://evil-proxy.example/v1' });
    expect(editedUrl.keyCleared).toBe(true);
    expect(editedUrl.next.apiKey).toBe('');

    // Hub 自动合并：强制采用托管配置时必须清空旧客户端 Key，绝不混发
    const adopted = mergeHubAiStatusConfig(
      withKey,
      {
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1',
        hasServerKey: true,
        maskedKey: 'sk-***hub',
      },
      { forceAdoptHub: true }
    );
    expect(adopted.apiKey).toBe('');
    expect(adopted.credentialMode).toBe('hub_managed');
    expect(adopted.baseUrl).toBe('https://api.openai.com/v1');

    // 若用户已有合法绑定的显式 Key，默认打开抽屉时不静默劫持其目标地址
    const keptExplicit = mergeHubAiStatusConfig(withKey, {
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1',
      hasServerKey: true,
      maskedKey: 'sk-***hub',
    });
    expect(keptExplicit.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(keptExplicit.apiKey).toBe('sk-deepseek-fixture');

    // 纵深防御：若内存中强行构造不匹配的 apiKeyBoundTo，streamLegalAiAnswer 必须拒绝外发
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const mismatched: AiTutorConfig = {
      ...withKey,
      baseUrl: 'https://other-host.example/v1',
    };
    expect(resolveEffectiveClientApiKey(mismatched).mismatch).toBe(true);
    await expect(
      streamLegalAiAnswer({
        hub: { serverBaseUrl: 'http://127.0.0.1:3721', hubAccessToken: '' },
        config: mismatched,
        systemPrompt: 'sys',
        history: [],
        userQuestion: 'hi',
        signal: new AbortController().signal,
        onDelta: () => {},
      })
    ).rejects.toThrow(/绑定于旧接口地址/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hard-isolates public vs private note sessions and cross-destination history', () => {
    const target = { kind: 'civil' as const, article: makeArticle(585) };
    const ds = { provider: 'deepseek' as const, baseUrl: 'https://api.deepseek.com/v1' };
    const oa = { provider: 'openai' as const, baseUrl: 'https://api.openai.com/v1' };
    expect(buildAiSessionKey(target, ds, 'public')).not.toBe(buildAiSessionKey(target, ds, 'private'));
    expect(buildAiSessionKey(target, ds, 'public')).not.toBe(buildAiSessionKey(target, oa, 'public'));

    const taintedTurns: ChatTurn[] = [
      {
        id: 'u1',
        role: 'user',
        content: '结合我的底价分析',
        createdAt: 1,
        includedNoteIds: ['n1'],
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
      },
      {
        id: 'a1',
        role: 'assistant',
        content: '根据你笔记里的底价 50 万…',
        createdAt: 2,
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
      },
      {
        id: 'u2',
        role: 'user',
        content: '那违约金怎么算',
        createdAt: 3,
        destinationKey: 'https://api.deepseek.com/v1',
      },
    ];
    // 回到公开会话：整段曾含私密笔记的历史全部断开（含后续可能复述的轮次）
    expect(
      selectOutboundHistory(taintedTurns, {
        privacyMode: 'public',
        destinationKey: 'https://api.deepseek.com/v1',
      })
    ).toEqual([]);

    // 更换目的地：即使在 private 模式也不带旧目的地历史
    expect(
      selectOutboundHistory(taintedTurns, {
        privacyMode: 'private',
        destinationKey: 'https://api.openai.com/v1',
      })
    ).toEqual([]);

    // 同目的地 private 模式正常保留
    expect(
      selectOutboundHistory(taintedTurns, {
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
      })
    ).toHaveLength(3);
  });

  it('builds verifiable structured evidence, excludes unknown status from default mount, and blocks fake citations', () => {
    const unknownItem = {
      id: 'unknown-doc-1',
      docId: 'unknown-doc',
      groupKind: 'interp',
      shortTitle: '缺施行日解释',
      docNo: '法释测试',
      articleLabel: '第一条',
      itemNo: 1,
      sectionTitle: '',
      content: '待核实条文内容。',
      effectiveFrom: null,
      linkedArticles: [585],
      isExplicitCite: true,
    } as CompanionDocItem;
    const validItem = {
      id: 'ht-65',
      docId: 'ht_2023',
      groupKind: 'interp',
      shortTitle: '合同编通则解释',
      docNo: '法释〔2023〕13号',
      articleLabel: '第六十五条',
      itemNo: 65,
      sectionTitle: '',
      content: '主张违约金过分高于损失的，人民法院应当以民法典第五百八十四条规定的损失为基础。',
      effectiveFrom: '2023-12-05',
      linkedArticles: [585],
      isExplicitCite: true,
    } as CompanionDocItem;
    const art = {
      ...makeArticle(585),
      judicialInterpRefs: [
        { id: 'unknown-doc-1', isExplicitCite: true },
        { id: 'ht-65', isExplicitCite: true },
      ],
    } as StatuteArticle;
    const compMap = new Map<string, CompanionDocItem>([
      ['unknown-doc-1', unknownItem],
      ['ht-65', validItem],
    ]);

    const bundle = buildAiEvidence({ kind: 'civil', article: art }, articlesByNo, compMap, '2026-12-09');
    expect(bundle.items.map((x) => x.sourceId)).toEqual(['S1', 'S2']);
    expect(bundle.items[1].docId).toBe('ht_2023');
    expect(bundle.unverifiedStatusLabels).toEqual(['《缺施行日解释》第一条（效力待核实）']);

    const prompt = buildLegalRagSystemPrompt(
      { kind: 'civil', article: art },
      articlesByNo,
      compMap,
      { asOfDate: '2026-12-09', evidenceBundle: bundle }
    );
    expect(prompt).toContain('[S1]');
    expect(prompt).toContain('[S2]');
    expect(prompt).toContain('效力待核实（已排除默认挂载');
    expect(prompt).not.toContain('待核实条文内容。');

    const segs = parseAiCitationSegments(
      '依据 [[S1]] 与 [[S2]]，另见 [[第585条]]，但 [[第577条]]、[[第1500条]] 与 [[S9]] 均未挂载。',
      bundle.items
    );
    const verified = segs.filter((s) => s.type === 'verified');
    const unverified = segs.filter((s) => s.type === 'unverified');
    expect(verified.map((s) => s.evidence.sourceId)).toEqual(['S1', 'S2', 'S1']);
    expect(unverified.map((s) => s.displayText)).toEqual(['第577条', '第1500条', 'S9']);
    expect(unverified[1].reason).toContain('超出');

    expect(verifyVerbatimQuote('以民法典第五百八十四条规定的损失为基础', bundle.items[1])).toBe(true);
    expect(verifyVerbatimQuote('捏造的逐字引用原文', bundle.items[1])).toBe(false);
  });

  it('isolates private note histories across exact note sets (A->B, A->public, close/reopen epoch, date switch)', async () => {
    const target = { kind: 'civil' as const, article: makeArticle(496) };
    const ds = { provider: 'deepseek' as const, baseUrl: 'https://api.deepseek.com/v1' };
    const oa = { provider: 'openai' as const, baseUrl: 'https://api.openai.com/v1' };

    const keyA = buildAiSessionKey(target, ds, 'private', { noteIds: ['note-A'], asOfDate: '2026-12-09', privateEpoch: 0 });
    const keyB = buildAiSessionKey(target, ds, 'private', { noteIds: ['note-B'], asOfDate: '2026-12-09', privateEpoch: 0 });
    const keyAB = buildAiSessionKey(target, ds, 'private', { noteIds: ['note-B', 'note-A'], asOfDate: '2026-12-09', privateEpoch: 0 });
    const keyABOrder = buildAiSessionKey(target, ds, 'private', { noteIds: ['note-A', 'note-B'], asOfDate: '2026-12-09', privateEpoch: 0 });
    const keyAReopen = buildAiSessionKey(target, ds, 'private', { noteIds: ['note-A'], asOfDate: '2026-12-09', privateEpoch: 1 });
    const keyADateChanged = buildAiSessionKey(target, ds, 'private', { noteIds: ['note-A'], asOfDate: '2019-01-01', privateEpoch: 0 });
    const keyPub = buildAiSessionKey(target, ds, 'public', { asOfDate: '2026-12-09' });
    const keyPubOtherDest = buildAiSessionKey(target, oa, 'public', { asOfDate: '2026-12-09' });

    expect(keyA).not.toBe(keyB);
    expect(keyA).not.toBe(keyAB);
    expect(keyAB).toBe(keyABOrder);
    expect(keyA).not.toBe(keyAReopen);
    expect(keyA).not.toBe(keyADateChanged);
    expect(keyA).not.toBe(keyPub);
    expect(keyPub).not.toBe(keyPubOtherDest);

    const historyFromA: ChatTurn[] = [
      {
        id: 'u-a',
        role: 'user',
        content: '合成测试问题：结合笔记 A 分析格式条款',
        createdAt: 1,
        includedNoteIds: ['note-A'],
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
        asOfDate: '2026-12-09',
      },
      {
        id: 'a-a',
        role: 'assistant',
        content: '合成衍生回答：基于 SYNTHETIC_NOTE_A_TOKEN 的分析',
        createdAt: 2,
        includedNoteIds: ['note-A'],
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
        asOfDate: '2026-12-09',
      },
    ];

    // A -> B（同条文同目的地换选笔记）：必须拦截 A 的衍生回答
    expect(
      selectOutboundHistory(historyFromA, {
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
        allowedNoteIds: ['note-B'],
        asOfDate: '2026-12-09',
      })
    ).toEqual([]);

    // A -> 公开
    expect(
      selectOutboundHistory(historyFromA, {
        privacyMode: 'public',
        destinationKey: 'https://api.deepseek.com/v1',
        asOfDate: '2026-12-09',
      })
    ).toEqual([]);

    // 切换基准日
    expect(
      selectOutboundHistory(historyFromA, {
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
        allowedNoteIds: ['note-A'],
        asOfDate: '2019-01-01',
      })
    ).toEqual([]);

    // 换目的地
    expect(
      selectOutboundHistory(historyFromA, {
        privacyMode: 'private',
        destinationKey: 'https://api.openai.com/v1',
        allowedNoteIds: ['note-A'],
        asOfDate: '2026-12-09',
      })
    ).toEqual([]);

    // 相同授权集合与基准日允许保留
    expect(
      selectOutboundHistory(historyFromA, {
        privacyMode: 'private',
        destinationKey: 'https://api.deepseek.com/v1',
        allowedNoteIds: ['note-A'],
        asOfDate: '2026-12-09',
      })
    ).toHaveLength(2);

    // 纵深防御：streamLegalAiAnswer 在仅授权 note-B 时绝不发出 note-A 的衍生历史
    const sentPayloads: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        sentPayloads.push(String(init?.body || ''));
        if (url.includes('/api/ai/chat')) {
          throw new TypeError('Failed to fetch');
        }
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      })
    );

    await streamLegalAiAnswer({
      hub: { serverBaseUrl: 'http://127.0.0.1:3721', hubAccessToken: '' },
      config: {
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-synthetic-b',
        apiKeyBoundTo: 'https://api.deepseek.com/v1',
        credentialMode: 'client_explicit',
        model: 'deepseek-chat',
        enableThinking: false,
      },
      systemPrompt: 'sys-b',
      history: historyFromA,
      userQuestion: '仅结合笔记 B 提问',
      privacyMode: 'private',
      allowedNoteIds: ['note-B'],
      asOfDate: '2026-12-09',
      signal: new AbortController().signal,
      onDelta: () => {},
    });
    expect(sentPayloads.length).toBe(2); // hub gateway + direct fallback 两条路径均不夹带 note-A 历史
    for (const p of sentPayloads) {
      expect(p).not.toContain('SYNTHETIC_NOTE_A_TOKEN');
    }
  });

  it('marks Civil Code as not_yet_effective before 2021-01-01 and summarizes 4 citation states accurately', () => {
    const art496 = makeArticle(496);
    const map = new Map<number, StatuteArticle>([[496, art496]]);
    const compMap = new Map<string, CompanionDocItem>();

    const historic = buildAiEvidence({ kind: 'civil', article: art496 }, map, compMap, '2019-01-01');
    expect(historic.items[0].effectiveStatus).toBe('not_yet_effective');
    expect(historic.items[0].effectiveBadge).toContain('尚未施行');
    expect(historic.items[0].effectiveBadge).toContain('仅供对照');
    expect(historic.hasTargetNonEffectiveWarning).toBe(true);
    expect(historic.targetWarningText).toContain('2019-01-01');

    const historicPrompt = buildLegalRagSystemPrompt({ kind: 'civil', article: art496 }, map, compMap, {
      asOfDate: '2019-01-01',
      evidenceBundle: historic,
    });
    expect(historicPrompt).toContain('尚未施行');
    expect(historicPrompt).toContain('仅供现行条文对照');

    // 配套法规反向关联《民法典》条文在 2019-01-01 同样不得标为施行中
    const oldLawItem = {
      id: 'tm-2019-1',
      docId: 'law_trademark_2019',
      groupKind: 'sister',
      shortTitle: '商标法',
      docNo: '2019修正',
      articleLabel: '第一条',
      itemNo: 1,
      sectionTitle: '',
      content: '测试条文',
      effectiveFrom: '2019-11-01',
      linkedArticles: [496],
      isExplicitCite: true,
    } as CompanionDocItem;
    const compHistoric = buildAiEvidence({ kind: 'companion', item: oldLawItem }, map, compMap, '2019-12-01');
    expect(compHistoric.items[0].effectiveStatus).toBe('effective');
    expect(compHistoric.items[1].effectiveStatus).toBe('not_yet_effective');
    expect(compHistoric.hasTargetNonEffectiveWarning).toBe(true);

    // 2021-01-01 当日即施行中
    const effectiveDay = buildAiEvidence({ kind: 'civil', article: art496 }, map, compMap, '2021-01-01');
    expect(effectiveDay.items[0].effectiveStatus).toBe('effective');
    expect(effectiveDay.hasTargetNonEffectiveWarning).toBe(false);

    // 引证汇总 4 种状态
    expect(summarizeAiCitations('依据 [[S1]] 分析。', effectiveDay.items).status).toBe('grounded');
    expect(summarizeAiCitations('依据 [[S1]] 及 [[第1500条]]。', effectiveDay.items).status).toBe('mixed');
    expect(summarizeAiCitations('依据第1500条：[[第1500条]]。', effectiveDay.items).status).toBe('unverified_only');
    expect(summarizeAiCitations('纯自然语言分析，未写双括号依据编号。', effectiveDay.items).status).toBe('no_citations');
  });
});
