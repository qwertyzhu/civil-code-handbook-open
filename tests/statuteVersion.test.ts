import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  countStatuteFamilies,
  getPreferredFamilyVersion,
  isExcludedFromDefaultAiMount,
  isOfficialPortalHomepage,
  rankCompanionDocsByDate,
  resolveCivilCodeStatus,
  resolveStatuteStatus,
} from '../src/lib/statuteVersion';
import { buildLegalRagSystemPrompt } from '../src/lib/aiTutor';
import { formatCourtInterpCitation } from '../src/lib/formatText';
import type { CompanionDocItem, CompanionLegalDoc, StatuteArticle } from '../src/types';

function loadCorpusDocs(): CompanionLegalDoc[] {
  const p = path.resolve(process.cwd(), 'public/data/corpus.json');
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  return raw.companionDocs as CompanionLegalDoc[];
}

describe('statuteVersion resolution & Trademark Law versioning', () => {
  it('treats 2026 Trademark Law as not_yet_effective and 2019 as effective on 2026-12-31', () => {
    const docs = loadCorpusDocs();
    const tm2019 = docs.find((d) => d.docId === 'law_trademark_2019');
    const tm2026 = docs.find((d) => d.docId === 'law_trademark_2026');

    expect(tm2019).toBeDefined();
    expect(tm2026).toBeDefined();
    expect(tm2019?.familyId).toBe('law_trademark');
    expect(tm2026?.familyId).toBe('law_trademark');
    // 保持既有 docId / itemId 稳定不破坏旧书签与划线
    expect(tm2026?.items[0]?.id).toBe('law_trademark_2026-1');

    expect(resolveStatuteStatus(tm2019, '2026-12-31').status).toBe('effective');
    expect(resolveStatuteStatus(tm2026, '2026-12-31').status).toBe('not_yet_effective');
    expect(getPreferredFamilyVersion(docs, 'law_trademark', '2026-12-31')?.docId).toBe(
      'law_trademark_2019'
    );
    expect(isExcludedFromDefaultAiMount(tm2026, '2026-12-31')).toBe(true);
    expect(isExcludedFromDefaultAiMount(tm2019, '2026-12-31')).toBe(false);
  });

  it('switches default Trademark Law to 2026 on 2027-01-01 while keeping 2019 searchable as superseded', () => {
    const docs = loadCorpusDocs();
    const tm2019 = docs.find((d) => d.docId === 'law_trademark_2019')!;
    const tm2026 = docs.find((d) => d.docId === 'law_trademark_2026')!;

    expect(resolveStatuteStatus(tm2026, '2027-01-01').status).toBe('effective');
    expect(resolveStatuteStatus(tm2019, '2027-01-01').status).toBe('superseded');
    expect(getPreferredFamilyVersion(docs, 'law_trademark', '2027-01-01')?.docId).toBe(
      'law_trademark_2026'
    );

    const ranked = rankCompanionDocsByDate([tm2019, tm2026], '2027-01-01');
    expect(ranked.map((d) => d.docId)).toEqual(['law_trademark_2026', 'law_trademark_2019']);
  });

  it('never silently treats missing or invalid effectiveFrom as effective', () => {
    expect(resolveStatuteStatus({ docId: 'x', effectiveFrom: null }, '2026-12-09').status).toBe(
      'unknown'
    );
    expect(resolveStatuteStatus({ docId: 'x', effectiveFrom: '' }, '2026-12-09').status).toBe(
      'unknown'
    );
    expect(
      resolveStatuteStatus({ docId: 'x', effectiveFrom: '2025-02-30' }, '2026-12-09').status
    ).toBe('unknown');
    expect(resolveStatuteStatus({ docId: 'x', effectiveFrom: '2024-01-01' }, 'bad-date').status).toBe(
      'unknown'
    );
    // unknown 效力法源必须被排除出 AI 默认「施行中」挂载
    expect(isExcludedFromDefaultAiMount({ docId: 'x', effectiveFrom: null }, '2026-12-09')).toBe(
      true
    );
    expect(isExcludedFromDefaultAiMount({ docId: 'x', effectiveFrom: '' }, '2026-12-09')).toBe(
      true
    );
  });

  it('ensures every companion doc in corpus.json carries explicit valid metadata and 40 unique families', () => {
    const docs = loadCorpusDocs();
    expect(docs.length).toBe(41);
    expect(countStatuteFamilies(docs)).toBe(40);
    for (const d of docs) {
      expect(d.familyId).toBeTruthy();
      expect(d.versionId).toBeTruthy();
      expect(d.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(d.docNo).not.toBe('最新修订版');
    }

    const corpusRaw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public/data/corpus.json'), 'utf8')
    );
    expect(corpusRaw.version).toBe('2026.12.09-open-v1.0.2');
    const teachingExamples = (corpusRaw.cases as Array<{ id: string; source: string; isTeachingExample?: boolean }>).filter(
      (c) => c.isTeachingExample
    );
    expect(teachingExamples).toHaveLength(6);
    for (const ex of teachingExamples) {
      expect(ex.source).toContain('教学示例');
    }
  });

  it('excludes not_yet_effective statutes from default AI context and marks direct citations', () => {
    const docs = loadCorpusDocs();
    const tm2019Item = docs.find((d) => d.docId === 'law_trademark_2019')!.items[0];
    const tm2026Item = docs.find((d) => d.docId === 'law_trademark_2026')!.items[0];

    const cite2026Before = formatCourtInterpCitation(tm2026Item, '2026-12-31');
    expect(cite2026Before).toContain('尚未施行');
    expect(cite2026Before).toContain('2027-01-01');

    const cite2019After = formatCourtInterpCitation(tm2019Item, '2027-01-01');
    expect(cite2019After).toContain('历史版本');

    const art123 = {
      articleNo: 123,
      articleLabel: '第一百二十三条',
      summaryTitle: '知识产权',
      fullText: '民事主体依法享有知识产权。',
      bookTitle: '第一编 总则',
      chapterTitle: '第五章 民事权利',
      normCategory: '权利规范',
      isDefaultRule: false,
      hasProviso: false,
      judicialInterpRefs: [],
      sisterLawRefs: [tm2026Item.id, tm2019Item.id],
      cases: [],
    } as unknown as StatuteArticle;
    const itemMap = new Map<string, CompanionDocItem>([
      [tm2019Item.id, tm2019Item],
      [tm2026Item.id, tm2026Item],
    ]);

    const prompt2026 = buildLegalRagSystemPrompt(
      { kind: 'civil', article: art123 },
      new Map([[123, art123]]),
      itemMap,
      { asOfDate: '2026-12-31' }
    );
    expect(prompt2026).toContain('2019修正');
    expect(prompt2026).not.toContain('2026修订');

    const directPrompt = buildLegalRagSystemPrompt(
      { kind: 'companion', item: tm2026Item },
      new Map([[123, art123]]),
      itemMap,
      { asOfDate: '2026-12-31' }
    );
    expect(directPrompt).toContain('效力状态强制提醒');
    expect(directPrompt).toContain('尚未施行');
  });

  it('resolves Civil Code effective date (2021-01-01) and distinguishes official homepage portals from deep links', () => {
    expect(resolveCivilCodeStatus('2020-12-31').status).toBe('not_yet_effective');
    expect(resolveCivilCodeStatus('2021-01-01').status).toBe('effective');
    expect(resolveCivilCodeStatus('bad-date').status).toBe('unknown');

    expect(isOfficialPortalHomepage('https://flk.npc.gov.cn/')).toBe(true);
    expect(isOfficialPortalHomepage('https://flk.npc.gov.cn')).toBe(true);
    expect(isOfficialPortalHomepage('https://flk.npc.gov.cn/index.html')).toBe(true);
    expect(isOfficialPortalHomepage('https://flk.npc.gov.cn/detail2.html?ZmY4MDgxODE')).toBe(false);
    expect(isOfficialPortalHomepage('https://www.court.gov.cn/fabu/xiangqing/419652.html')).toBe(false);
  });
});
