import React from 'react';
import type {
  ArticleParagraph,
  HighlightColor,
  MountedJudicialInterp,
  StatuteArticle,
} from '../types';
import { getLocalTodayIso } from './legalDeadline';
import { resolveStatuteStatus } from './statuteVersion';

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

export function cnNumToInt(raw: string): number {
  const s = raw.trim();
  if (/^\d+$/.test(s)) return Number(s);
  let total = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) cur = CN_DIGIT[ch];
    else if (ch in CN_UNIT) {
      if (cur === 0) cur = 1;
      total += cur * CN_UNIT[ch];
      cur = 0;
    }
  }
  return total + cur;
}

const CN_CLAUSE_LABELS = [
  '',
  '第一款',
  '第二款',
  '第三款',
  '第四款',
  '第五款',
  '第六款',
  '第七款',
  '第八款',
  '第九款',
];

export interface LegalClauseGroup {
  clauseIndex: number; // 1-based 款序
  clauseLabel: string; // 第一款 / 第二款...
  mainText: string;
  subItems: string[];
  hasProviso: boolean;
}

/**
 * 严格遵循中国立法技术规范聚合“款（Clause）”与“项（Sub-item）”：
 * （一）（二）属于上一主句所在款的内部“项”，不能误计为独立的一“款”。
 */
export function groupLegalClauses(paragraphs: ArticleParagraph[]): LegalClauseGroup[] {
  const groups: LegalClauseGroup[] = [];
  for (const p of paragraphs) {
    if (p.isSubItem && groups.length > 0) {
      const last = groups[groups.length - 1];
      last.subItems.push(p.text);
      if (p.hasProviso) last.hasProviso = true;
    } else {
      const idx = groups.length + 1;
      groups.push({
        clauseIndex: idx,
        clauseLabel: CN_CLAUSE_LABELS[idx] || `第${idx}款`,
        mainText: p.text,
        subItems: [],
        hasProviso: p.hasProviso,
      });
    }
  }
  return groups;
}

/**
 * 生成可直接粘贴至起诉状 / 答辩状 / 代理词 / 法律意见书的标准法条引文
 */
export function formatCourtStatuteCitation(
  article: StatuteArticle,
  clauseGroup?: LegalClauseGroup,
  totalClauses: number = 1
): string {
  if (clauseGroup && totalClauses > 1) {
    const body = [clauseGroup.mainText, ...clauseGroup.subItems].join('\n');
    return `《中华人民共和国民法典》${article.articleLabel}${clauseGroup.clauseLabel}规定：“${body}”`;
  }
  return `《中华人民共和国民法典》${article.articleLabel}规定：“${article.fullText}”`;
}

/**
 * 生成法院标准配套司法解释或单行法引文
 * - 司法解释：自动将内层《》规范替换为单书名号〈〉并附六角括号法释文号
 * - 法律/行政法规：直接采用《全称》第XX条规定：“……”法院标准格式
 */
export function formatCourtInterpCitation(
  ji: MountedJudicialInterp,
  asOfDate: string = getLocalTodayIso()
): string {
  let rawTitle = (ji.fullTitle || ji.shortTitle).replace(/^《|》$/g, '');
  rawTitle = rawTitle.replace(/《([^》]+)》/g, '〈$1〉');
  if (rawTitle.includes('〈民法典〉')) {
    rawTitle = rawTitle.replace('〈民法典〉', '〈中华人民共和国民法典〉');
  }
  const hasFashi = ji.docNo && ji.docNo.includes('法释');
  const eff = resolveStatuteStatus(ji, asOfDate);
  const parts: string[] = [];
  if (hasFashi) {
    parts.push(ji.docNo);
  } else if (ji.versionLabel && (ji.familyId === 'law_trademark' || eff.status !== 'effective')) {
    parts.push(ji.versionLabel);
  }
  if (eff.status === 'not_yet_effective') {
    parts.push(`尚未施行，${ji.effectiveFrom}起施行`);
  } else if (eff.status === 'superseded') {
    parts.push(`历史版本，${ji.effectiveUntil}起已被替代`);
  } else if (eff.status === 'repealed') {
    parts.push(`已废止`);
  }
  const docPart = parts.length > 0 ? `（${parts.join('，')}）` : '';
  return `《${rawTitle}》${docPart}${ji.articleLabel}规定：“${ji.content}”`;
}

/**
 * 将实务解析与示范条款中的 **重点词** 渲染为醒目的法律高亮粗体
 */
export function renderFormattedLegalText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong
          key={idx}
          className="font-bold text-slate-950 bg-amber-100/80 px-1 rounded-xs"
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function stripMarkdownBold(text: string): string {
  return text.replace(/\*\*([^*]+)\*\*/g, '$1');
}

/**
 * 挖空默写自测渲染：将法条中的核心期间、比例、效力后果与归责要件遮罩为可点击揭晓的盲测格
 */
export function renderClozeSentence(
  text: string,
  keyPrefix: string,
  revealedMap: Record<string, boolean>,
  onReveal: (blankKey: string) => void
): React.ReactNode {
  const clozeRegex =
    /(二十年|十年|五年|三年|二年|两年|一年|十八个月|六个月|三个月|九十日|六十日|三十日|十五日|十日|百分之二十|五分之一|连带责任保证|一般保证|连带责任|善意相对人|善意第三人|不发生效力|不产生效力|予以撤销|适当减少|不得对抗|无效|合理期限)/g;

  const tokens = text.split(clozeRegex);
  return tokens.map((tok, idx) => {
    if (!tok) return null;
    if (clozeRegex.test(tok)) {
      clozeRegex.lastIndex = 0;
      const blankKey = `${keyPrefix}-${idx}`;
      const isShown = !!revealedMap[blankKey];
      if (isShown) {
        return (
          <span
            key={idx}
            className="px-1.5 py-0.2 mx-0.5 rounded bg-emerald-100 text-emerald-950 font-bold border border-emerald-300 transition"
          >
            {tok}
          </span>
        );
      }
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onReveal(blankKey)}
          className="inline-flex items-center px-2 py-0.2 mx-0.5 rounded-md bg-slate-800 hover:bg-amber-500 text-amber-300 hover:text-slate-950 text-xs font-bold tracking-wider transition cursor-pointer shadow-2xs"
          title="先在脑中默想要件，点击揭晓原文"
        >
          {`[ ？点击默写 · ${tok.length}字 ]`}
        </button>
      );
    }
    clozeRegex.lastIndex = 0;
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}


/**
 * 法条原文智能渲染：
 * 1. 严格区分法源上下文（避免司解/单行法中的“本解释第X条”“本法第X条”“民事诉讼法第X条”误跳至《民法典》）；
 * 2. 支持《民法典》跨条直跳（琥珀色胶囊）与同部司法解释/单行法内部条文直跳（靛蓝色胶囊）；
 * 3. 开启实务信号词高亮时，自动标注但书（但是/除外）、任意性规范（约定优先）、效力与善意对抗关键词。
 */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderCustomHighlightMarks(
  segment: string,
  highlights?: { id: string; quote: string; color: HighlightColor }[]
): React.ReactNode {
  if (!highlights || highlights.length === 0 || !segment) return segment;
  const valid = highlights
    .filter((h) => h.quote && h.quote.length >= 2 && segment.includes(h.quote))
    .sort((a, b) => b.quote.length - a.quote.length);
  if (valid.length === 0) return segment;

  const pattern = new RegExp(`(${valid.map((v) => escapeRegExp(v.quote)).join('|')})`, 'g');
  const parts = segment.split(pattern);
  return parts.map((p, idx) => {
    const matched = valid.find((v) => v.quote === p);
    if (!matched) return <React.Fragment key={idx}>{p}</React.Fragment>;
    const cls =
      matched.color === 'rose'
        ? 'bg-rose-200/80 text-rose-950 border-b-2 border-rose-500 px-0.5 rounded-xs font-medium'
        : matched.color === 'emerald'
        ? 'bg-emerald-200/80 text-emerald-950 border-b-2 border-emerald-500 px-0.5 rounded-xs font-medium'
        : 'bg-amber-200/85 text-slate-950 border-b-2 border-amber-500 px-0.5 rounded-xs font-medium';
    return (
      <mark key={idx} className={cls} title="你的个人荧光笔划线重点">
        {p}
      </mark>
    );
  });
}

export function renderStatuteSentence(
  text: string,
  selfArticleNo: number,
  highlightSignals: boolean,
  onJumpArticle: (articleNo: number) => void,
  options?: {
    sourceKind?: 'civil' | 'companion';
    onJumpSelfDocItem?: (itemNo: number) => void;
    userHighlights?: { id: string; quote: string; color: HighlightColor }[];
  }
): React.ReactNode {
  const sourceKind = options?.sourceKind || 'civil';
  const onJumpSelfDocItem = options?.onJumpSelfDocItem;

  const tokenRegex = highlightSignals
    ? /(第[一二三四五六七八九十百千零〇两\d]+条|当事人另有约定的除外|有约定的，按照约定|按照约定|依照其约定|不得对抗善意相对人|不得对抗善意第三人|连带责任保证|一般保证|连带责任|但是|除外|无效)/g
    : /(第[一二三四五六七八九十百千零〇两\d]+条)/g;

  const tokens = text.split(tokenRegex);
  let cursor = 0;

  return tokens.map((tok, i) => {
    if (!tok) return null;
    const tokStart = cursor;
    cursor += tok.length;

    const artMatch = tok.match(/^第([一二三四五六七八九十百千零〇两\d]+)条$/);
    if (artMatch) {
      const targetNo = cnNumToInt(artMatch[1]);
      if (sourceKind === 'civil') {
        if (targetNo >= 1 && targetNo <= 1260 && targetNo !== selfArticleNo) {
          return (
            <button
              key={i}
              type="button"
              onClick={() => onJumpArticle(targetNo)}
              className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold text-[0.92em] underline decoration-amber-500/70 transition cursor-pointer"
              title={`点击跳转查阅《民法典》第${targetNo}条`}
            >
              {tok}↗
            </button>
          );
        }
      } else {
        // 在配套司法解释或关联单行法正文中，精准识别最近法源锚点（不跨越句号/分号/换行）
        const clausePrefix = text
          .slice(Math.max(0, tokStart - 80), tokStart)
          .split(/[。；\n]/)
          .pop() || '';

        const selfLawPos = Math.max(
          clausePrefix.lastIndexOf('本解释'),
          clausePrefix.lastIndexOf('本规定'),
          clausePrefix.lastIndexOf('本法')
        );
        const civilPos = clausePrefix.lastIndexOf('民法典');
        const otherLawMatch = clausePrefix.match(
          /(民事诉讼法|企业破产法|公司法|消费者权益保护法|著作权法|商标法|反不正当竞争法|个人信息保护法|仲裁法|刑法|治安管理处罚法)[^本民]*$/
        );
        const otherLawPos = otherLawMatch ? clausePrefix.lastIndexOf(otherLawMatch[1]) : -1;

        if (selfLawPos > civilPos && selfLawPos > otherLawPos) {
          if (onJumpSelfDocItem && targetNo >= 1 && targetNo !== selfArticleNo) {
            return (
              <button
                key={i}
                type="button"
                onClick={() => onJumpSelfDocItem(targetNo)}
                className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-950 font-semibold text-[0.92em] underline decoration-indigo-400/70 transition cursor-pointer"
                title={`定位至本法规第${targetNo}条`}
              >
                {tok}↕
              </button>
            );
          }
        } else if (civilPos > selfLawPos && civilPos > otherLawPos) {
          if (targetNo >= 1 && targetNo <= 1260) {
            return (
              <button
                key={i}
                type="button"
                onClick={() => onJumpArticle(targetNo)}
                className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold text-[0.92em] underline decoration-amber-500/70 transition cursor-pointer"
                title={`点击跳转查阅《民法典》第${targetNo}条`}
              >
                {tok}↗
              </button>
            );
          }
        }
      }
    }

    if (highlightSignals) {
      if (tok === '但是' || tok === '除外') {
        return (
          <span
            key={i}
            className="px-1 py-0.2 rounded bg-purple-100 text-purple-900 font-semibold"
          >
            {tok}
          </span>
        );
      }
      if (
        tok === '当事人另有约定的除外' ||
        tok === '有约定的，按照约定' ||
        tok === '按照约定' ||
        tok === '依照其约定'
      ) {
        return (
          <span
            key={i}
            className="px-1 py-0.2 rounded bg-emerald-100/90 text-emerald-950 font-semibold"
            title="非诉提示：意思自治特约优先空间"
          >
            {tok}
          </span>
        );
      }
      if (
        tok === '无效' ||
        tok === '连带责任' ||
        tok === '连带责任保证' ||
        tok === '一般保证' ||
        tok === '不得对抗善意相对人' ||
        tok === '不得对抗善意第三人'
      ) {
        return (
          <span
            key={i}
            className="px-1 py-0.2 rounded bg-rose-100/80 text-rose-900 font-semibold"
          >
            {tok}
          </span>
        );
      }
    }

    return (
      <React.Fragment key={i}>
        {renderCustomHighlightMarks(tok, options?.userHighlights)}
      </React.Fragment>
    );
  });
}
