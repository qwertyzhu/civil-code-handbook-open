import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseLawArticleQuery,
  searchLegalCorpus,
} from '../src/lib/legalSearch';
import type { CorpusData, UserNoteRecord } from '../src/types';

function loadCorpus(): CorpusData {
  const p = path.resolve(process.cwd(), 'public/data/corpus.json');
  return JSON.parse(fs.readFileSync(p, 'utf8')) as CorpusData;
}

const sampleNotes: UserNoteRecord[] = [
  {
    id: 'note-585',
    articleNo: 585,
    category: '诉讼要件/代理词',
    title: '违约金调减举证要点',
    content: '合成测试笔记：公司法23 横向人格否认也常并用',
    linkedArticles: [585],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
];

describe('explicit judicial interpretation cite edges (#5)', () => {
  it('marks only per-edge explicitly cited Civil Code articles as isExplicitCite=true', () => {
    const corpus = loadCorpus();
    expect(corpus.stats.interpMountsCount).toBe(1335);

    const art496 = corpus.articles.find((a) => a.articleNo === 496)!;
    const art497 = corpus.articles.find((a) => a.articleNo === 497)!;

    const ref497 = art497.judicialInterpRefs.find((r) => r.id === 'renlianshibie_2021-11');
    const ref496 = art496.judicialInterpRefs.find((r) => r.id === 'renlianshibie_2021-11');

    expect(ref497).toBeDefined();
    expect(ref497?.isExplicitCite).toBe(true);
    expect(ref496).toBeDefined();
    expect(ref496?.isExplicitCite).toBe(false);

    const itemById = new Map(
      corpus.companionDocs.flatMap((d) => d.items.map((it) => [it.id, it] as const))
    );
    for (const art of corpus.articles) {
      for (const ref of art.judicialInterpRefs) {
        const it = itemById.get(ref.id);
        expect(it).toBeDefined();
        const explicitSet = new Set(it?.explicitArticles || []);
        expect(ref.isExplicitCite).toBe(explicitSet.has(art.articleNo));
      }
    }
  });
});

describe('legalSearch short-name + article parsing & filter isolation (#6)', () => {
  it('parses Arabic, fullwidth, Chinese numerals, brackets, and 之X suffixes', () => {
    expect(parseLawArticleQuery('公司法23')).toMatchObject({ itemNo: 23, suffixNo: null });
    expect(parseLawArticleQuery('公司法 第２３条')).toMatchObject({ itemNo: 23, suffixNo: null });
    expect(parseLawArticleQuery('《公司法》第二十三条')).toMatchObject({ itemNo: 23, suffixNo: null });
    expect(parseLawArticleQuery('合同法15条之二')).toMatchObject({ itemNo: 15, suffixNo: 2 });
    expect(parseLawArticleQuery('建工解释一')).toBeNull();
    expect(parseLawArticleQuery('建工解释一41')).toMatchObject({ itemNo: 41, suffixNo: null });
  });

  it('hits Company Law Art. 23 directly across formatting variants without confusing with interps', () => {
    const corpus = loadCorpus();
    for (const q of ['公司法23', '公司法 第２３条', '《公司法》第二十三条']) {
      const hits = searchLegalCorpus(corpus, sampleNotes, q, 'all', '2026-12-09');
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0].kind).toBe('companion');
      if (hits[0].kind === 'companion') {
        expect(hits[0].item.docId).toBe('law_company_2023');
        expect(hits[0].item.itemNo).toBe(23);
      }
    }
  });

  it('ranks effective 2019 Trademark Law ahead of not-yet-effective 2026 on 2026-12-31, and flips on 2027-01-01', () => {
    const corpus = loadCorpus();
    const hits2026 = searchLegalCorpus(corpus, [], '商标法57', 'all', '2026-12-31');
    expect(hits2026[0].kind).toBe('companion');
    if (hits2026[0].kind === 'companion') {
      expect(hits2026[0].item.docId).toBe('law_trademark_2019');
      expect(hits2026[0].effectiveStatus).toBe('effective');
    }

    const hits2027 = searchLegalCorpus(corpus, [], '商标法57', 'all', '2027-01-01');
    expect(hits2027[0].kind).toBe('companion');
    if (hits2027[0].kind === 'companion') {
      expect(hits2027[0].item.docId).toBe('law_trademark_2026');
      expect(hits2027[0].effectiveStatus).toBe('effective');
    }
  });

  it('distinguishes 民诉法 from 民诉解释 and supports Civil Code & old law lookups', () => {
    const corpus = loadCorpus();
    const cpc = searchLegalCorpus(corpus, [], '民诉法122', 'all', '2026-12-09');
    expect(cpc[0].kind === 'companion' && cpc[0].item.docId).toBe('law_civil_proc_2023');

    const cpcInterp = searchLegalCorpus(corpus, [], '民诉解释90', 'all', '2026-12-09');
    expect(cpcInterp[0].kind === 'companion' && cpcInterp[0].item.docId).toBe('interp_civil_proc_2022');

    const art585 = searchLegalCorpus(corpus, [], '585', 'all', '2026-12-09');
    expect(art585[0].kind === 'civil' && art585[0].article.articleNo).toBe(585);

    const old52 = searchLegalCorpus(corpus, [], '合同法52', 'all', '2026-12-09');
    expect(old52.length).toBeGreaterThan(0);
    expect(old52[0].kind).toBe('civil');
    expect(old52[0].matchHint).toContain('合同法');
  });

  it('strictly isolates filter modes (interp, sister, notes)', () => {
    const corpus = loadCorpus();
    const interpOnly = searchLegalCorpus(corpus, sampleNotes, '公司法23', 'interp', '2026-12-09');
    expect(interpOnly.every((h) => h.kind === 'companion' && h.item.groupKind === 'interp')).toBe(
      true
    );

    const oldInInterp = searchLegalCorpus(corpus, sampleNotes, '合同法52', 'interp', '2026-12-09');
    expect(oldInInterp.every((h) => h.kind === 'companion')).toBe(true);

    const notesOnly = searchLegalCorpus(corpus, sampleNotes, '公司法23', 'notes', '2026-12-09');
    expect(notesOnly.length).toBe(1);
    expect(notesOnly[0].kind === 'civil' && notesOnly[0].article.articleNo).toBe(585);
  });
});
