/**
 * 全法域法条检索与「法规简称 + 条号（含全角/中文数字/之X）」解析纯函数引擎。
 */
import type {
  CompanionDocItem,
  CompanionLegalDoc,
  CorpusData,
  StatuteArticle,
  UserNoteRecord,
} from '../types';
import { getLocalTodayIso } from './legalDeadline';
import { matchOldLawQuery } from './oldLawMap';
import { resolveStatuteStatus, type StatuteEffectiveStatus } from './statuteVersion';

export type SearchFilterMode = 'all' | 'civil' | 'interp' | 'sister' | 'notes';

export type SearchHit =
  | {
      kind: 'civil';
      score: number;
      article: StatuteArticle;
      matchHint: string;
      group: 'exact' | 'old_law' | 'civil' | 'note';
    }
  | {
      kind: 'companion';
      score: number;
      item: CompanionDocItem;
      doc: CompanionLegalDoc;
      matchHint: string;
      effectiveStatus: StatuteEffectiveStatus;
      effectiveBadge: string;
      group: 'exact' | 'companion';
    };

const CN_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const UNIT_MAP: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

export function normalizeLegalQuery(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
}

export function parseCnOrArabicInt(raw: string, maxVal = 9999): number | null {
  const cleaned = raw.normalize('NFKC').trim();
  if (!cleaned) return null;
  if (/^\d{1,4}$/.test(cleaned)) {
    const n = Number(cleaned);
    return n >= 1 && n <= maxVal ? n : null;
  }
  if (!/^[零〇一二两三四五六七八九十百千]+$/.test(cleaned)) return null;
  let total = 0;
  let cur = 0;
  for (const ch of cleaned) {
    if (ch in CN_MAP) cur = CN_MAP[ch];
    else if (ch in UNIT_MAP) {
      if (cur === 0) cur = 1;
      total += cur * UNIT_MAP[ch];
      cur = 0;
    }
  }
  const res = total + cur;
  return res >= 1 && res <= maxVal ? res : null;
}

export interface ParsedArticleNumber {
  itemNo: number;
  suffixNo: number | null;
}

export function parseStandaloneArticleNumber(
  raw: string,
  maxVal = 1260
): ParsedArticleNumber | null {
  const q = normalizeLegalQuery(raw).replace(/\s+/g, '');
  const m = /^第?([0-9零〇一二两三四五六七八九十百千]+)条?(?:之([0-9一二三四五六七八九十]+))?$/.exec(q);
  if (!m) return null;
  const itemNo = parseCnOrArabicInt(m[1], maxVal);
  if (!itemNo) return null;
  const suffixNo = m[2] ? parseCnOrArabicInt(m[2], 99) : null;
  if (m[2] && !suffixNo) return null;
  return { itemNo, suffixNo };
}

export function extractLabelSuffixNo(articleLabel: string): number | null {
  const m = /之([0-9一二三四五六七八九十]+)$/.exec(articleLabel.trim());
  if (!m) return null;
  return parseCnOrArabicInt(m[1], 99);
}

/**
 * 常用实务简称 → 精确 familyId（或 __civil__）映射。
 * 注意严格区分主法与对应司法解释（如「公司法」不匹配「公司法司法解释」，「民诉法」不匹配「民诉解释」）。
 */
const LAW_ALIAS_TO_FAMILIES: Array<{ aliases: string[]; target: string; isExactVersionDocId?: boolean }> = [
  { aliases: ['民法典', '中华人民共和国民法典'], target: '__civil__' },
  // 司解
  { aliases: ['时间效力规定', '时间效力', '民法典时间效力规定'], target: 'interp_shijian' },
  { aliases: ['总则编解释', '总则解释', '民法典总则编解释', '民法典总则解释'], target: 'interp_zongze' },
  { aliases: ['物权编解释一', '物权编解释(一)', '物权解释一', '物权解释'], target: 'interp_wuquan_1' },
  { aliases: ['担保制度解释', '担保解释', '新担保解释', '民法典担保制度解释'], target: 'interp_danbao' },
  {
    aliases: ['合同编通则解释', '合同通则解释', '通则解释', '合同编解释', '民法典合同编通则解释'],
    target: 'interp_hetong_tongze',
  },
  { aliases: ['婚姻家庭编解释一', '婚姻家庭编解释(一)', '婚姻解释一', '婚姻家庭解释一'], target: 'interp_hunyin_1' },
  { aliases: ['婚姻家庭编解释二', '婚姻家庭编解释(二)', '婚姻解释二', '婚姻家庭解释二'], target: 'interp_hunyin_2' },
  { aliases: ['继承编解释一', '继承编解释(一)', '继承解释一', '继承解释'], target: 'interp_jicheng_1' },
  { aliases: ['侵权责任编解释一', '侵权责任编解释(一)', '侵权解释一', '侵权解释'], target: 'interp_qinquan_1' },
  { aliases: ['买卖合同解释', '买卖合同司法解释', '买卖解释'], target: 'interp_maimai' },
  { aliases: ['商品房买卖解释', '商品房解释', '商品房买卖合同司法解释'], target: 'interp_shangpinfang' },
  { aliases: ['民间借贷规定', '民间借贷司法解释', '民间借贷解释', '借贷规定'], target: 'interp_minjian_jiedai' },
  { aliases: ['房屋租赁解释', '城镇房屋租赁解释', '租赁解释'], target: 'interp_fangwuzulin' },
  { aliases: ['融资租赁解释', '融资租赁合同司法解释'], target: 'interp_rongzizulin' },
  { aliases: ['建工解释一', '建工解释(一)', '建工解释', '建设工程解释一', '建设工程解释'], target: 'interp_jiangong_1' },
  { aliases: ['技术合同解释', '技术合同司法解释'], target: 'interp_jishuhetong' },
  { aliases: ['网络消费规定', '网络消费规定一', '网购规定'], target: 'interp_wangluoxiaofei_1' },
  { aliases: ['建筑物区分所有权解释', '区分所有权解释', '物业解释'], target: 'interp_qufensuoyou' },
  { aliases: ['人脸识别规定', '人脸识别解释'], target: 'interp_renlianshibie' },
  { aliases: ['网络人身权益规定', '网络侵权规定', '利用网络侵害人身权益规定'], target: 'interp_wangluorenshen' },
  { aliases: ['精神损害赔偿解释', '精神损害解释'], target: 'interp_jingshensunhai' },
  { aliases: ['彩礼规定', '涉彩礼规定', '彩礼解释'], target: 'interp_caili' },
  { aliases: ['人身损害赔偿解释', '人损解释', '人身损害解释'], target: 'interp_rensun' },
  { aliases: ['医疗损害解释', '医疗损害责任解释'], target: 'interp_yiliaosunhai' },
  { aliases: ['道交解释', '交通事故解释', '道路交通事故解释'], target: 'interp_daojiao' },
  // 单行法与行政法规
  { aliases: ['公司法', '新公司法', '中华人民共和国公司法'], target: 'law_company' },
  { aliases: ['合伙企业法', '合伙法', '中华人民共和国合伙企业法'], target: 'law_partnership' },
  { aliases: ['企业破产法', '破产法', '中华人民共和国企业破产法'], target: 'law_bankruptcy' },
  { aliases: ['消费者权益保护法', '消法', '消保法', '中华人民共和国消费者权益保护法'], target: 'law_consumer' },
  { aliases: ['消法实施条例', '消法条例', '消保条例', '消费者权益保护法实施条例'], target: 'reg_consumer' },
  { aliases: ['电子商务法', '电商法', '中华人民共和国电子商务法'], target: 'law_ecommerce' },
  { aliases: ['著作权法', '版权法', '中华人民共和国著作权法'], target: 'law_copyright' },
  { aliases: ['2019商标法', '商标法2019', '旧商标法'], target: 'law_trademark_2019', isExactVersionDocId: true },
  { aliases: ['2026商标法', '商标法2026', '新商标法'], target: 'law_trademark_2026', isExactVersionDocId: true },
  { aliases: ['商标法', '中华人民共和国商标法'], target: 'law_trademark' },
  { aliases: ['反不正当竞争法', '反法', '新反法', '反不正当竞争法2025'], target: 'law_anti_unfair' },
  { aliases: ['个人信息保护法', '个保法', '中华人民共和国个人信息保护法'], target: 'law_pipl' },
  // 程序与证据法
  { aliases: ['民事诉讼法', '民诉法', '中华人民共和国民事诉讼法'], target: 'law_civil_proc' },
  { aliases: ['民诉法解释', '民诉解释', '民事诉讼法解释', '民诉司解'], target: 'interp_civil_proc' },
  { aliases: ['民事诉讼证据规定', '民诉证据规定', '证据规定', '新证据规定'], target: 'interp_evidence' },
  { aliases: ['知产证据规定', '知识产权证据规定', '知识产权民事诉讼证据规定'], target: 'interp_ip_evidence' },
  { aliases: ['仲裁法', '新仲裁法', '中华人民共和国仲裁法'], target: 'law_arbitration' },
];

function cleanLawNameToken(raw: string): string {
  return normalizeLegalQuery(raw)
    .replace(/[《》〈〉「」『』"'（）()·、，,\s]/g, '')
    .replace(/^中华人民共和国/, '')
    .replace(/^最高人民法院关于(?:审理|适用|确定)/, '');
}

export interface ParsedLawArticleQuery {
  lawTokenRaw: string;
  lawTokenClean: string;
  itemNo: number;
  suffixNo: number | null;
}

/**
 * 解析「法规名/简称 + 条号」，兼容：
 * - `公司法23` / `公司法 23` / `公司法 第２３条` / `《公司法》第二十三条`
 * - `担保解释32` / `《民法典》第585条` / `民诉法122` / `某法15条之二`
 */
export function parseLawArticleQuery(raw: string): ParsedLawArticleQuery | null {
  const norm = normalizeLegalQuery(raw);
  if (!norm) return null;

  const m =
    /^[《〈]?([^\d《》〈〉\s][^《》〈〉]*?)[》〉]?\s*(?:第\s*)?([0-9]{1,4}|[零〇一二两三四五六七八九十百千]{1,8})\s*条?(?:之([0-9一二三四五六七八九十]+))?$/.exec(
      norm
    );
  if (!m) return null;

  let lawRaw = m[1].trim();
  const numRaw = m[2].trim();
  const suffixRaw = m[3]?.trim() || '';

  if (
    /^(一|二|三)$/.test(numRaw) &&
    /(解释|规定)$/.test(lawRaw) &&
    !norm.includes('第') &&
    !norm.includes('条') &&
    !/\s/.test(norm)
  ) {
    return null;
  }

  if (lawRaw.endsWith('第')) {
    lawRaw = lawRaw.slice(0, -1).trim();
  }
  if (!lawRaw || /^[0-9]+$/.test(lawRaw)) return null;

  const itemNo = parseCnOrArabicInt(numRaw, 2000);
  if (!itemNo) return null;
  const suffixNo = suffixRaw ? parseCnOrArabicInt(suffixRaw, 99) : null;
  if (suffixRaw && !suffixNo) return null;

  const lawTokenClean = cleanLawNameToken(lawRaw);
  if (!lawTokenClean) return null;

  return {
    lawTokenRaw: lawRaw,
    lawTokenClean,
    itemNo,
    suffixNo,
  };
}

function docIsInterpLike(doc: CompanionLegalDoc): boolean {
  return (
    doc.groupKind === 'interp' ||
    /(解释|规定|批复|意见)/.test(doc.shortTitle) ||
    /(解释|规定|批复|意见)/.test(doc.fullTitle)
  );
}

function docIsRegulationLike(doc: CompanionLegalDoc): boolean {
  return /(条例|办法|细则)/.test(doc.shortTitle) || /(条例|办法|细则)/.test(doc.fullTitle);
}

function queryAsksForInterp(token: string): boolean {
  return /(解释|司解|规定|批复|意见)/.test(token);
}

function queryAsksForRegulation(token: string): boolean {
  return /(条例|办法|细则)/.test(token);
}

export function matchLawAliasToDocs(
  lawTokenClean: string,
  docs: CompanionLegalDoc[]
): { isCivilCode: boolean; matchedDocs: CompanionLegalDoc[] } {
  for (const entry of LAW_ALIAS_TO_FAMILIES) {
    for (const alias of entry.aliases) {
      if (cleanLawNameToken(alias) === lawTokenClean) {
        if (entry.target === '__civil__') {
          return { isCivilCode: true, matchedDocs: [] };
        }
        const hits = docs.filter((d) =>
          entry.isExactVersionDocId
            ? d.docId === entry.target
            : (d.familyId || d.docId) === entry.target
        );
        return { isCivilCode: false, matchedDocs: hits };
      }
    }
  }

  const wantsInterp = queryAsksForInterp(lawTokenClean);
  const wantsReg = queryAsksForRegulation(lawTokenClean);
  const matched = docs.filter((d) => {
    if (!wantsInterp && docIsInterpLike(d) && lawTokenClean.endsWith('法')) return false;
    if (!wantsReg && docIsRegulationLike(d) && lawTokenClean.endsWith('法')) return false;
    const cleanShort = cleanLawNameToken(d.shortTitle);
    const cleanFull = cleanLawNameToken(d.fullTitle);
    return (
      cleanShort === lawTokenClean ||
      cleanFull === lawTokenClean ||
      cleanShort.includes(lawTokenClean) ||
      cleanFull.includes(lawTokenClean)
    );
  });

  return { isCivilCode: false, matchedDocs: matched };
}

export function searchLegalCorpus(
  corpus: CorpusData,
  activeNotes: UserNoteRecord[],
  rawQuery: string,
  filterMode: SearchFilterMode,
  asOfDate: string = getLocalTodayIso()
): SearchHit[] {
  const q = normalizeLegalQuery(rawQuery);
  const directArt = q ? parseStandaloneArticleNumber(q, 1260) : null;

  if (!q) {
    if (filterMode === 'interp' || filterMode === 'sister') {
      const targetDocs = corpus.companionDocs
        .filter((d) =>
          filterMode === 'interp' ? d.groupKind === 'interp' : d.groupKind !== 'interp'
        )
        .map((d, idx) => ({ doc: d, idx, st: resolveStatuteStatus(d, asOfDate) }))
        .sort((a, b) => a.st.rank - b.st.rank || a.idx - b.idx);

      return targetDocs.slice(0, 30).map(({ doc, st }) => ({
        kind: 'companion',
        score: 100 - st.rank,
        item: doc.items[0],
        doc,
        effectiveStatus: st.status,
        effectiveBadge: st.badgeText,
        matchHint: `全本共 ${doc.itemCount} 条 — ${doc.overview}`,
        group: 'companion',
      }));
    }
    let pool = corpus.articles;
    if (filterMode === 'notes') {
      const noteNos = new Set(activeNotes.map((n) => n.articleNo));
      pool = pool.filter((a) => noteNos.has(a.articleNo));
    }
    return pool.slice(0, 30).map((article) => ({
      kind: 'civil',
      score: 100,
      article,
      matchHint:
        article.judicialInterpRefs.length > 0
          ? `挂载 ${article.judicialInterpRefs.length} 条司解`
          : article.normCategory,
      group: filterMode === 'notes' ? 'note' : 'civil',
    }));
  }

  const hits: SearchHit[] = [];
  const seenCivil = new Set<number>();
  const seenCompanion = new Set<string>();

  // 0. 法规简称 + 条号精准解析
  const parsedLawArt = parseLawArticleQuery(q);
  if (parsedLawArt) {
    const { isCivilCode, matchedDocs } = matchLawAliasToDocs(
      parsedLawArt.lawTokenClean,
      corpus.companionDocs
    );
    if (isCivilCode && (filterMode === 'all' || filterMode === 'civil')) {
      const art = corpus.articles.find((a) => a.articleNo === parsedLawArt.itemNo);
      if (art) {
        seenCivil.add(art.articleNo);
        hits.push({
          kind: 'civil',
          score: 2000,
          article: art,
          matchHint: `简称条号精准直达：《民法典》${art.articleLabel}`,
          group: 'exact',
        });
      }
    }
    if (
      matchedDocs.length > 0 &&
      (filterMode === 'all' || filterMode === 'interp' || filterMode === 'sister')
    ) {
      for (const doc of matchedDocs) {
        if (filterMode === 'interp' && doc.groupKind !== 'interp') continue;
        if (filterMode === 'sister' && doc.groupKind === 'interp') continue;
        const st = resolveStatuteStatus(doc, asOfDate);
        for (const it of doc.items) {
          if (it.itemNo !== parsedLawArt.itemNo) continue;
          const labelSuffix = extractLabelSuffixNo(it.articleLabel);
          if (parsedLawArt.suffixNo !== null && labelSuffix !== parsedLawArt.suffixNo) {
            continue;
          }
          const exactSuffixBonus =
            parsedLawArt.suffixNo === null && labelSuffix === null ? 40 : 0;
          const statusBonus = st.status === 'effective' ? 120 : -st.rank * 30;
          seenCompanion.add(it.id);
          hits.push({
            kind: 'companion',
            score: 1850 + exactSuffixBonus + statusBonus,
            item: it,
            doc,
            effectiveStatus: st.status,
            effectiveBadge: st.badgeText,
            matchHint: `简称条号精准直达（${st.badgeText}）：${it.content
              .slice(0, 42)
              .replace(/\n/g, ' ')}…`,
            group: 'exact',
          });
        }
      }
    }
  }

  // 1. 旧法条号沿革反查（仅在 all / civil 模式下触发）
  if (filterMode === 'all' || filterMode === 'civil') {
    const oldMatches = matchOldLawQuery(q);
    for (const om of oldMatches) {
      const mappedArt = corpus.articles.find((a) => a.articleNo === om.civilArticleNo);
      if (mappedArt && !seenCivil.has(mappedArt.articleNo)) {
        seenCivil.add(mappedArt.articleNo);
        hits.push({
          kind: 'civil',
          score: 1400,
          article: mappedArt,
          matchHint: `【${om.changeTag}】原《${om.oldLawName}》第${om.oldArticleNo}条 → ${om.evolutionNote}`,
          group: 'old_law',
        });
      }
    }
  }

  // 2. 检索《民法典》1260 条与个人笔记
  if (filterMode === 'all' || filterMode === 'civil' || filterMode === 'notes') {
    const noteNos = new Set(activeNotes.map((n) => n.articleNo));
    const qNoSpace = q.replace(/\s+/g, '');
    for (const art of corpus.articles) {
      if (seenCivil.has(art.articleNo)) continue;
      if (filterMode === 'notes' && !noteNos.has(art.articleNo)) continue;

      let score = 0;
      let matchHint = art.normCategory;
      let group: 'exact' | 'civil' | 'note' = filterMode === 'notes' ? 'note' : 'civil';

      if (filterMode !== 'notes') {
        if (directArt && art.articleNo === directArt.itemNo) {
          score += 1200;
          matchHint = '民法典条号精准直达';
          group = 'exact';
        } else if (/^\d{1,4}$/.test(qNoSpace) && String(art.articleNo).startsWith(qNoSpace)) {
          score += 110;
        }

        if (art.summaryTitle.includes(q)) {
          score += 240;
          matchHint = `条旨命中：${art.summaryTitle}`;
        }
        if (art.fullText.includes(q)) {
          score += 95;
          const idx = art.fullText.indexOf(q);
          const start = Math.max(0, idx - 14);
          matchHint = `原文：…${art.fullText.slice(start, idx + 28).replace(/\n/g, ' ')}…`;
        }
      }

      for (const note of activeNotes) {
        if (note.articleNo !== art.articleNo) continue;
        const noteTextMatch =
          note.content.normalize('NFKC').includes(q) ||
          note.title.normalize('NFKC').includes(q) ||
          note.category.includes(q) ||
          (directArt && art.articleNo === directArt.itemNo);
        if (noteTextMatch) {
          score += filterMode === 'notes' ? 300 : 130;
          matchHint = `个人笔记命中：${note.title || note.category}`;
          group = 'note';
          break;
        }
      }

      if (score > 0) {
        if (art.importanceTier === 'S') score += 15;
        seenCivil.add(art.articleNo);
        hits.push({ kind: 'civil', score, article: art, matchHint, group });
      }
    }
  }

  // 3. 跨库检索配套司法解释与民商事关联单行法/程序法
  if (filterMode === 'all' || filterMode === 'interp' || filterMode === 'sister') {
    const cleanQ = cleanLawNameToken(q);
    const aliasCheck = cleanQ
      ? matchLawAliasToDocs(cleanQ, corpus.companionDocs)
      : { isCivilCode: false, matchedDocs: [] };
    const aliasDocIds = new Set(aliasCheck.matchedDocs.map((d) => d.docId));

    for (const doc of corpus.companionDocs) {
      if (filterMode === 'interp' && doc.groupKind !== 'interp') continue;
      if (filterMode === 'sister' && doc.groupKind === 'interp') continue;

      const st = resolveStatuteStatus(doc, asOfDate);
      const effBonus = st.status === 'effective' ? 35 : -st.rank * 15;
      const isAliasHit = aliasDocIds.has(doc.docId);
      const titleMatched =
        isAliasHit ||
        doc.shortTitle.normalize('NFKC').includes(q) ||
        doc.fullTitle.normalize('NFKC').includes(q);

      for (const it of doc.items) {
        if (seenCompanion.has(it.id)) continue;
        let score = 0;
        let matchHint = doc.overview;

        if (titleMatched && it.itemNo === 1) {
          score += (isAliasHit ? 320 : 210) + effBonus;
          matchHint = `法规命中（${st.badgeText} · 共 ${doc.itemCount} 条）：${doc.overview}`;
        }
        const normContent = it.content.normalize('NFKC');
        if (normContent.includes(q)) {
          score += 92 + effBonus;
          const idx = normContent.indexOf(q);
          const start = Math.max(0, idx - 14);
          matchHint = `条文：…${it.content.slice(start, idx + 30).replace(/\n/g, ' ')}…`;
        } else if (it.sectionTitle.normalize('NFKC').includes(q)) {
          score += 55 + effBonus;
        }

        if (score > 0) {
          seenCompanion.add(it.id);
          hits.push({
            kind: 'companion',
            score,
            item: it,
            doc,
            effectiveStatus: st.status,
            effectiveBadge: st.badgeText,
            matchHint,
            group: 'companion',
          });
        }
      }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, 40);
}
