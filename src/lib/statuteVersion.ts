/**
 * 配套法规 / 司法解释版本与效力状态纯函数判定引擎。
 *
 * 区间约定（半开区间 `[effectiveFrom, effectiveUntil)`）：
 * - `asOfDate < effectiveFrom` → `not_yet_effective`（尚未施行）
 * - `effectiveUntil` 存在且 `asOfDate >= effectiveUntil` → `repealed`（若 `isRepealed=true`）或 `superseded`（已被新版本替代）
 * - 其余满足 `asOfDate >= effectiveFrom` → `effective`（施行中）
 * - 缺失或非法的 `effectiveFrom` / `asOfDate` → `unknown`（效力待核实，绝不自动标记为现行有效）
 */
import { compareCalendarDates, getLocalTodayIso, parseIsoDate } from './legalDeadline';
import type { CompanionLegalDoc } from '../types';

export type StatuteEffectiveStatus =
  | 'effective'
  | 'not_yet_effective'
  | 'superseded'
  | 'repealed'
  | 'unknown';

export interface StatuteVersionMetaLike {
  docId?: string;
  familyId?: string;
  versionLabel?: string;
  publishedOn?: string;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  isRepealed?: boolean;
}

export interface ResolvedStatuteStatus {
  status: StatuteEffectiveStatus;
  badgeText: string;
  detailText: string;
  rank: number; // 0=effective, 1=not_yet_effective, 2=unknown, 3=superseded, 4=repealed
  asOfDate: string;
}

export function resolveStatuteStatus(
  meta: StatuteVersionMetaLike | null | undefined,
  asOfDateIso: string = getLocalTodayIso()
): ResolvedStatuteStatus {
  const asOf = parseIsoDate(asOfDateIso);
  if (!meta || !asOf) {
    return {
      status: 'unknown',
      badgeText: '效力待核实',
      detailText: '缺少有效查询日期或法规元数据，无法自动判定效力状态。',
      rank: 2,
      asOfDate: asOfDateIso,
    };
  }

  const effFrom = parseIsoDate(meta.effectiveFrom ?? undefined);
  if (!effFrom) {
    return {
      status: 'unknown',
      badgeText: '效力待核实',
      detailText: '未登记明确施行日期（effectiveFrom），系统不会自动标记为现行有效，请前往官方源核验。',
      rank: 2,
      asOfDate: asOfDateIso,
    };
  }

  if (compareCalendarDates(asOf, effFrom) < 0) {
    return {
      status: 'not_yet_effective',
      badgeText: `尚未施行（${meta.effectiveFrom}起）`,
      detailText: `截至 ${asOfDateIso} 尚未施行，将于 ${meta.effectiveFrom} 起施行。办案适用前请核对同族现行版本。`,
      rank: 1,
      asOfDate: asOfDateIso,
    };
  }

  if (meta.effectiveUntil) {
    const effUntil = parseIsoDate(meta.effectiveUntil);
    if (!effUntil) {
      return {
        status: 'unknown',
        badgeText: '效力待核实',
        detailText: '失效/替代日期格式无效，请人工核对官方发布文本。',
        rank: 2,
        asOfDate: asOfDateIso,
      };
    }
    if (compareCalendarDates(asOf, effUntil) >= 0) {
      if (meta.isRepealed) {
        return {
          status: 'repealed',
          badgeText: `已废止（${meta.effectiveUntil}起）`,
          detailText: `自 ${meta.effectiveUntil} 起已废止；历史案件跨期适用请结合时间效力规则核验。`,
          rank: 4,
          asOfDate: asOfDateIso,
        };
      }
      return {
        status: 'superseded',
        badgeText: `历史版本（${meta.effectiveUntil}替代）`,
        detailText: `本版本施行区间 [${meta.effectiveFrom}, ${meta.effectiveUntil})，截至 ${asOfDateIso} 已被新修订版本替代；历史事实案件仍可检索对照。`,
        rank: 3,
        asOfDate: asOfDateIso,
      };
    }
  }

  return {
    status: 'effective',
    badgeText: meta.effectiveUntil
      ? `施行中（至 ${meta.effectiveUntil} 前）`
      : '施行中',
    detailText: meta.effectiveUntil
      ? `自 ${meta.effectiveFrom} 起施行，将于 ${meta.effectiveUntil} 起被新版本替代（半开区间）。`
      : `自 ${meta.effectiveFrom} 起施行（截至 ${asOfDateIso}）。`,
    rank: 0,
    asOfDate: asOfDateIso,
  };
}

/**
 * 保留全部版本可检索，同时把截至 asOfDate 正在施行的版本排在最前。
 */
export function rankCompanionDocsByDate<T extends StatuteVersionMetaLike>(
  docs: T[],
  asOfDateIso: string = getLocalTodayIso()
): T[] {
  return docs
    .map((doc, idx) => ({
      doc,
      idx,
      rank: resolveStatuteStatus(doc, asOfDateIso).rank,
    }))
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map((x) => x.doc);
}

/**
 * 给定法规族 ID（如 law_trademark），返回截至 asOfDate 的首选版本（优先 effective）。
 */
export function getPreferredFamilyVersion(
  docs: CompanionLegalDoc[],
  familyId: string,
  asOfDateIso: string = getLocalTodayIso()
): CompanionLegalDoc | null {
  const members = docs.filter((d) => (d.familyId || d.docId) === familyId);
  if (members.length === 0) return null;
  const ranked = rankCompanionDocsByDate(members, asOfDateIso);
  return ranked[0] || null;
}

/**
 * 返回同一法规族的其他版本（用于阅读器顶部“切换版本 / 历史与待施行对照”）。
 */
export function getSiblingVersions(
  docs: CompanionLegalDoc[],
  doc: CompanionLegalDoc
): CompanionLegalDoc[] {
  const fid = doc.familyId || doc.docId;
  return docs
    .filter((d) => (d.familyId || d.docId) === fid)
    .sort((a, b) => (a.effectiveFrom || '').localeCompare(b.effectiveFrom || ''));
}

/**
 * 统计不重复法规族数量（如 2019/2026 两版《商标法》合记为 1 族）。
 */
export function countStatuteFamilies(docs: StatuteVersionMetaLike[]): number {
  const set = new Set<string>();
  for (const d of docs) {
    set.add(d.familyId || d.docId || '');
  }
  set.delete('');
  return set.size;
}

/**
 * AI 默认关联上下文（挂载的关联单行法/司解）是否应排除非施行中版本。
 * 严格策略：仅允许明确为 `effective` 的版本进入默认挂载；
 * `not_yet_effective`、`superseded`、`repealed` 与缺施行日的 `unknown` 一律不默认挂载为「施行中」。
 */
export function isExcludedFromDefaultAiMount(
  meta: StatuteVersionMetaLike | null | undefined,
  asOfDateIso: string = getLocalTodayIso()
): boolean {
  const { status } = resolveStatuteStatus(meta, asOfDateIso);
  return status !== 'effective';
}
