import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDER_PRESETS,
  buildLegalRagSystemPrompt,
  describeAiDestination,
  normalizeProviderKind,
  redactSensitiveNoteText,
  streamLegalAiAnswer,
  type AiTutorConfig,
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
});
