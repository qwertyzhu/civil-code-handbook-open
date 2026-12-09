/**
 * 民事逾期利息、利率上限与迟延履行加倍债务利息纯函数测算引擎。
 * 严格区分：普通民事输入、买卖合同未约定（1.3–1.5×LPR 区间）、民间借贷有/无约定（上限与诉请分离）、
 * 以及生效判决迟延履行加倍债务利息（独立基数，不将原本金默认为永远正确的基数）。
 */
import { compareCalendarDates, diffCalendarDays, parseIsoDate } from './legalDeadline';

export type InterestScenario =
  | 'civil_general'
  | 'sale_unagreed'
  | 'loan_agreed'
  | 'loan_unagreed'
  | 'judgment_delay';

export type SalePeriodMode = 'post_2019_08_20' | 'pre_2019_08_20';
export type LoanUnagreedStage = 'overdue_after_due' | 'within_term_natural';
export type LoanUnagreedBenchmarkKind = 'overdue_date' | 'filing_date';

const LPR_REFORM_DATE = parseIsoDate('2019-08-20')!;
const PRIVATE_LOAN_NEW_RULE_DATE = parseIsoDate('2020-08-20')!;

export interface InterestCalculationInput {
  scenario: InterestScenario;
  /** 本金（元）；judgment_delay 场景下表示“裁判主文确定的未清偿一般债务本金/给付基数” */
  principalYuan: string;
  /** 1年期 LPR 基准（%），不设静默默认 3%；允许显式输入 0 */
  lprRatePct?: string;
  /** LPR 对应基准日（如合同成立日 / 违约行为发生日），用于核对期次 */
  lprBenchmarkDate?: string;
  /** 合同约定年利率（%），仅 civil_general / loan_agreed 使用 */
  agreedAnnualRatePct?: string;
  /** 计息起算日（YYYY-MM-DD） */
  startDate: string;
  /** 暂计截止日（YYYY-MM-DD） */
  endDate: string;
  /** 买卖合同场景时期划分 */
  salePeriod?: SalePeriodMode;
  /** 民间借贷未约定利率阶段 */
  loanUnagreedStage?: LoanUnagreedStage;
  /** 民间借贷未约定利率逾期阶段基准日口径：overdue_date=逾期还款日（默认，不得晚于起息日），filing_date=起诉/参照时点 */
  loanUnagreedBenchmarkKind?: LoanUnagreedBenchmarkKind;
  /** 判决迟延履行：是否已核对裁判主文独立确定执行基数 */
  execBaseConfirmed?: boolean;
  /** 判决迟延履行：可选补充基数说明 */
  execBaseNote?: string;
}

export interface InterestRateSummary {
  kind: 'single' | 'range' | 'zero_or_verify' | 'uncomputed';
  annualRatePct?: number;
  lowAnnualRatePct?: number;
  highAnnualRatePct?: number;
  capAnnualRatePct?: number;
  agreedAnnualRatePct?: number;
  isCapped?: boolean;
  dailyRatePct?: number;
  label: string;
}

export interface InterestCalculationResult {
  status: 'ok' | 'incomplete' | 'invalid';
  scenario: InterestScenario;
  canCopy: boolean;
  /** pleading_draft = 具备明确法律依据与单一利率的参考诉请；memo_only = 仅计算说明/区间备忘 */
  copyKind: 'pleading_draft' | 'memo_only';
  copyLabel: string;
  errorMessage?: string;
  incompleteReason?: string;
  principalYuan?: number;
  days?: number;
  rate: InterestRateSummary;
  interestYuan?: number;
  interestLowYuan?: number;
  interestHighYuan?: number;
  totalYuan?: number;
  totalLowYuan?: number;
  totalHighYuan?: number;
  legalBasis: string[];
  benchmarkDesc: string;
  assumptions: string[];
  warnings: string[];
  copyText: string;
}

type ParsedNumber =
  | { kind: 'empty' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'ok'; value: number };

/**
 * 显式区分空值、非有限数、负数与合法的 0（绝不把 0 当 falsy 替换为默认值）。
 */
export function parseStrictNonNegativeNumber(raw: string | undefined | null): ParsedNumber {
  if (raw == null) return { kind: 'empty' };
  const trimmed = String(raw).trim();
  if (trimmed === '') return { kind: 'empty' };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { kind: 'invalid', reason: '须为有效有限数字' };
  if (n < 0) return { kind: 'invalid', reason: '不能为负数' };
  return { kind: 'ok', value: n };
}

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function roundRate(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function failResult(
  scenario: InterestScenario,
  status: 'invalid' | 'incomplete',
  msg: string,
  legalBasis: string[]
): InterestCalculationResult {
  return {
    status,
    scenario,
    canCopy: false,
    copyKind: 'memo_only',
    copyLabel: '暂不可复制',
    ...(status === 'invalid' ? { errorMessage: msg } : { incompleteReason: msg }),
    rate: { kind: 'uncomputed', label: '待核实' },
    legalBasis,
    benchmarkDesc: '',
    assumptions: [],
    warnings: [],
    copyText: '',
  };
}

export const INTEREST_SCENARIO_META: Record<
  InterestScenario,
  { title: string; shortLabel: string; legalBasis: string[]; benchmarkPrompt: string }
> = {
  civil_general: {
    title: '普通民事资金占用 / 明确约定利率',
    shortLabel: '普通民事输入',
    legalBasis: [
      '《民法典》第577条、第583条（违约责任与损失赔偿）',
      '《民法典》第584条（可预见损失规则）',
    ],
    benchmarkPrompt: '参考利率适用日（选填）',
  },
  sale_unagreed: {
    title: '买卖合同未约定逾期付款违约金（1.3–1.5× LPR 区间）',
    shortLabel: '买卖未约定',
    legalBasis: [
      '《最高法审理买卖合同纠纷案件适用法律问题的解释（2020修正）》第18条第4款',
      '《民法典》第628条、第646条',
    ],
    benchmarkPrompt: '违约行为发生日（核对当时1年期 LPR）',
  },
  loan_agreed: {
    title: '民间借贷（有约定利率 · 对比4倍 LPR 上限）',
    shortLabel: '借贷有约定',
    legalBasis: [
      '《最高法审理民间借贷案件适用法律若干问题的规定（2020第二次修正）》第25条（合同成立时1年期 LPR 四倍上限）',
      '《民间借贷规定》第28条第1款（逾期利率以合同成立时四倍 LPR 为限）',
    ],
    benchmarkPrompt: '合同成立日（核对当时1年期 LPR）',
  },
  loan_unagreed: {
    title: '民间借贷（未约定利率 · 严禁直接套用4倍上限）',
    shortLabel: '借贷未约定',
    legalBasis: [
      '《民法典》第680条第2–3款（无约定/约定不明处理规则）',
      '《民间借贷规定》第24条（借期内无约定）',
      '《民间借贷规定》第28条第2款（既未约定借期内也未约定逾期利率：参照当时1年期 LPR）',
    ],
    benchmarkPrompt: '逾期还款基准日（核对当时1年期 LPR）',
  },
  judgment_delay: {
    title: '生效判决迟延履行加倍部分债务利息（日万分之1.75）',
    shortLabel: '判决迟延履行',
    legalBasis: [
      '《民事诉讼法》第264条（迟延履行期间的加倍部分债务利息）',
      '《最高法关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释》（法释〔2014〕8号）第1条',
    ],
    benchmarkPrompt: '判决指定履行期限届满次日',
  },
};

function buildPre2020LoanTransitionalResult(params: {
  scenario: 'loan_agreed' | 'loan_unagreed';
  principal: number;
  days: number;
  startDate: string;
  endDate: string;
  benchDate: string;
  agreedAnnualRatePct?: number;
  commonAssumptions: string[];
  legalBasis: string[];
}): InterestCalculationResult {
  const {
    scenario,
    principal,
    days,
    startDate,
    endDate,
    benchDate,
    agreedAnnualRatePct,
    commonAssumptions,
    legalBasis,
  } = params;
  const spansBoundary = compareCalendarDates(parseIsoDate(endDate)!, PRIVATE_LOAN_NEW_RULE_DATE) >= 0;
  const dateRef = benchDate
    ? `合同成立日/基准日（${benchDate}）`
    : `计息起算日（${startDate}）`;
  const agreedLine =
    scenario === 'loan_agreed' && agreedAnnualRatePct !== undefined
      ? `合同约定年利率：${agreedAnnualRatePct}%。\n`
      : '';
  const unagreedTip =
    scenario === 'loan_unagreed'
      ? '对于既未约定借期内利率也未约定逾期利率的旧案，2020-08-19 前通常需结合2015年版司法解释第29条（如年利率6%参照规则）核验，2020-08-20 后再按当时1年期 LPR 核验。\n'
      : '若一审于2020年8月20日之后新受理，当事人请求适用当时司法解释计算自合同成立至2020年8月19日利息部分的，人民法院应予支持；自2020年8月20日至借款返还之日的利息部分，适用「起诉时」1年期 LPR 四倍上限（而非合同成立时 LPR）。\n';
  const memo = `【民间借贷旧案新旧司法解释衔接核实说明（未生成确定诉请）】\n依据：《最高法审理民间借贷案件适用法律若干问题的规定（2020第二次修正）》第31条。\n本金：人民币 ${fmtMoney(principal)} 元；期间：${startDate} 至 ${endDate}（共 ${days} 天）。\n${agreedLine}核实原因：所填${dateRef}早于 2020-08-20，缺少「一审法院受理日期」及分段参数，本工具不直接套用现行单一 LPR 标准生成确定金额或起诉状诉请。\n${unagreedTip}若一审受理日期本身亦早于 2020-08-20，请另行核对当时适用的司法解释标准。`;

  return {
    status: 'ok',
    scenario,
    canCopy: true,
    copyKind: 'memo_only',
    copyLabel: '复制旧案衔接核实说明',
    principalYuan: principal,
    days,
    rate: {
      kind: 'zero_or_verify',
      ...(agreedAnnualRatePct !== undefined ? { agreedAnnualRatePct } : {}),
      label: spansBoundary
        ? '2020-08-20 前旧借贷跨期案 · 须核验一审受理日并分段计算'
        : '2020-08-20 前旧借贷案 · 须依第31条核验一审受理日与旧规上限',
    },
    legalBasis: [
      ...legalBasis,
      '《民间借贷规定（2020第二次修正）》第31条（新旧司法解释时间效力与2020-08-20分段衔接规则）',
    ],
    benchmarkDesc: `${dateRef}早于 2020-08-20（缺一审受理日与分段核验，暂不输出单一 LPR 确定利率）`,
    assumptions: [
      ...commonAssumptions,
      '依据《民间借贷规定》第31条第2款：2020-08-20 后新受理的一审案件且合同成立于 2020-08-20 前的，需区分 2020-08-19 前后分段计算。',
      ...(spansBoundary
        ? ['当前计息期间跨越 2020-08-20 分界日，请分别核算两段天数与对应上限。']
        : []),
    ],
    warnings: [
      '已拦截直接生成确定诉请或单一 4 倍/1 倍 LPR 金额：请先确认一审受理日期及是否请求分段适用当时司法解释。',
      ...(benchDate && compareCalendarDates(parseIsoDate(benchDate)!, LPR_REFORM_DATE) < 0
        ? ['注：2019-08-20 前尚未施行改革后 LPR 报价机制，切勿将近年 LPR 倒套至旧合同成立日。']
        : []),
    ],
    copyText: memo,
  };
}

export function calculateLegalInterest(
  input: InterestCalculationInput
): InterestCalculationResult {
  const meta = INTEREST_SCENARIO_META[input.scenario];

  // 1. 严格校验本金/基数
  const parsedPrincipal = parseStrictNonNegativeNumber(input.principalYuan);
  if (parsedPrincipal.kind === 'empty') {
    return failResult(input.scenario, 'incomplete', '请输入计息本金/基数金额（元）。', meta.legalBasis);
  }
  if (parsedPrincipal.kind === 'invalid') {
    return failResult(
      input.scenario,
      'invalid',
      `本金/基数金额不合法：${parsedPrincipal.reason}。`,
      meta.legalBasis
    );
  }
  const principal = roundMoney(parsedPrincipal.value);

  // 2. 严格校验计息起止日期
  const start = parseIsoDate(input.startDate);
  const end = parseIsoDate(input.endDate);
  if (!input.startDate.trim() || !input.endDate.trim()) {
    return failResult(
      input.scenario,
      'incomplete',
      '请同时填写计息起算日与暂计截止日。',
      meta.legalBasis
    );
  }
  if (!start || !end) {
    return failResult(
      input.scenario,
      'invalid',
      '计息起算日或暂计截止日不是有效的公历日期（YYYY-MM-DD）。',
      meta.legalBasis
    );
  }
  if (compareCalendarDates(start, end) > 0) {
    return failResult(
      input.scenario,
      'invalid',
      `日期颠倒：起算日（${input.startDate}）晚于截止日（${input.endDate}），已禁止生成与复制结果。`,
      meta.legalBasis
    );
  }
  const days = diffCalendarDays(start, end);
  const commonAssumptions = [
    `计息期间：${input.startDate} 至 ${input.endDate}，共 ${days} 天（按实际天数 / 365 日折算；判决迟延履行按实际迟延天数 × 0.0175%/日）。`,
    '工具不会静默替换你输入的 LPR 或将 0 改为默认值；请对照全国银行间同业拆借中心历史 LPR 公告核验对应期次。',
  ];

  // ==================== 场景 1：普通民事输入 ====================
  if (input.scenario === 'civil_general') {
    const parsedRate = parseStrictNonNegativeNumber(input.agreedAnnualRatePct);
    if (parsedRate.kind === 'empty') {
      return failResult(input.scenario, 'incomplete', '请输入年利率（%，允许输入 0）。', meta.legalBasis);
    }
    if (parsedRate.kind === 'invalid') {
      return failResult(input.scenario, 'invalid', `年利率不合法：${parsedRate.reason}。`, meta.legalBasis);
    }
    const annual = roundRate(parsedRate.value);
    const interest = roundMoney((principal * (annual / 100) * days) / 365);
    const total = roundMoney(principal + interest);
    const bench = input.lprBenchmarkDate?.trim()
      ? `参考基准日：${input.lprBenchmarkDate.trim()}`
      : '未填参考基准日（按手动输入年利率计算）';
    const copyText = `【普通民事利息计算说明】\n基数：人民币 ${fmtMoney(principal)} 元；期间：${input.startDate} 至 ${input.endDate}（共 ${days} 天）；年利率：${annual}%（${bench}）。\n测算利息：人民币 ${fmtMoney(interest)} 元；本息暂计：人民币 ${fmtMoney(total)} 元。\n（提示：正式起诉状请结合合同具体约定及法定上限核实利率依据。）`;
    return {
      status: 'ok',
      scenario: input.scenario,
      canCopy: true,
      copyKind: 'memo_only',
      copyLabel: '复制计算说明',
      principalYuan: principal,
      days,
      rate: { kind: 'single', annualRatePct: annual, label: `手动年利率 ${annual}%` },
      interestYuan: interest,
      totalYuan: total,
      legalBasis: meta.legalBasis,
      benchmarkDesc: bench,
      assumptions: [...commonAssumptions, '按手动输入的单一固定年利率估算，不自动代表法院必然支持的法定标准。'],
      warnings: annual > 24 ? ['当前输入年利率较高，请核实是否触及违约金过分高于损失调减红线或行业利率上限。'] : [],
      copyText,
    };
  }

  // ==================== 场景 2：买卖合同未约定（1.3–1.5× LPR 区间） ====================
  if (input.scenario === 'sale_unagreed') {
    const period = input.salePeriod || 'post_2019_08_20';
    const benchDate = input.lprBenchmarkDate?.trim() || '';
    const parsedBench = benchDate ? parseIsoDate(benchDate) : null;
    if (benchDate && !parsedBench) {
      return failResult(input.scenario, 'invalid', '违约基准日不是有效的公历日期。', meta.legalBasis);
    }
    if (parsedBench && compareCalendarDates(start, parsedBench) < 0) {
      return failResult(
        input.scenario,
        'invalid',
        `日期顺序矛盾：计息起算日（${input.startDate}）早于违约行为发生日（${benchDate}），逾期付款违约金/利息不应早于违约发生日起算，请核对更正后再测算。`,
        meta.legalBasis
      );
    }
    const startBeforeLpr = compareCalendarDates(start, LPR_REFORM_DATE) < 0;
    const benchBeforeLpr = parsedBench ? compareCalendarDates(parsedBench, LPR_REFORM_DATE) < 0 : false;
    const hasPreLprDate = startBeforeLpr || benchBeforeLpr;
    const spansLprBoundary = hasPreLprDate && compareCalendarDates(end, LPR_REFORM_DATE) >= 0;

    if (period === 'post_2019_08_20' && hasPreLprDate) {
      const conflictHint = benchBeforeLpr
        ? `违约基准日（${benchDate}）`
        : `计息起算日（${input.startDate}）`;
      return failResult(
        input.scenario,
        'invalid',
        `时期选项与日期矛盾：${conflictHint}早于 2019-08-20（LPR 改革节点），不能按「2019-08-20 及以后」直接输出 1.3–1.5× LPR 区间。请切换为「2019-08-20 以前（旧时期分段核实）」或更正日期。`,
        meta.legalBasis
      );
    }
    if (period === 'pre_2019_08_20' && !hasPreLprDate) {
      return failResult(
        input.scenario,
        'invalid',
        `时期选项与日期矛盾：起算日（${input.startDate}）${
          benchDate ? `及违约基准日（${benchDate}）` : ''
        }均在 2019-08-20 及之后，与「2019-08-20 以前旧时期」冲突。请切换为「2019-08-20 及以后」或补填早于 2019-08-20 的违约日期。`,
        meta.legalBasis
      );
    }

    if (period === 'pre_2019_08_20') {
      const memo = `【买卖合同旧时期逾期利息核实说明】\n本金：人民币 ${fmtMoney(principal)} 元；期间：${input.startDate} 至 ${input.endDate}（共 ${days} 天）。${
        benchDate ? `\n违约基准日：${benchDate}。` : ''
      }\n说明：2019年8月20日前发生的逾期付款行为，依据《买卖合同解释》第18条第4款应以中国人民银行同期同类人民币贷款基准利率为基础，参照逾期罚息利率标准计算；${
        spansLprBoundary
          ? '本次期间跨越 2019-08-20，须分段核算（至 2019-08-19 适用原央行基准利率及罚息标准；自 2019-08-20 起衔接 1年期 LPR 加计 30%–50%）。'
          : '2019年8月20日之后发生的期间再衔接 LPR 加计30%–50%规则。'
      }本工具不自动套用现行 LPR 区间生成确定诉请，请另行核对。`;
      return {
        status: 'ok',
        scenario: input.scenario,
        canCopy: true,
        copyKind: 'memo_only',
        copyLabel: '复制分段核实说明',
        principalYuan: principal,
        days,
        rate: {
          kind: 'zero_or_verify',
          label: spansLprBoundary
            ? '跨 2019-08-20 节点 · 须分段核对央行基准利率与 LPR'
            : '2019-08-20 前旧时期 · 需按央行贷款基准利率另核',
        },
        legalBasis: meta.legalBasis,
        benchmarkDesc: spansLprBoundary
          ? '跨 2019-08-20 节点（旧基准利率 + LPR 分段核实）'
          : '2019年8月20日前旧时期（需核对央行基准利率与罚息标准）',
        assumptions: [
          ...commonAssumptions,
          '2019年8月20日系 LPR 改革节点，跨期案件须按原央行基准利率与 LPR 分段计算。',
        ],
        warnings: ['旧时期未自动输出单一金额，请勿直接套用 1.3–1.5× 当前 LPR 写入起诉状。'],
        copyText: memo,
      };
    }

    const parsedLpr = parseStrictNonNegativeNumber(input.lprRatePct);
    if (parsedLpr.kind === 'empty') {
      return failResult(
        input.scenario,
        'incomplete',
        '请手动填写违约行为发生时对应的 1 年期 LPR（%），系统不自动默认当前利率。',
        meta.legalBasis
      );
    }
    if (parsedLpr.kind === 'invalid') {
      return failResult(input.scenario, 'invalid', `1年期 LPR 数值不合法：${parsedLpr.reason}。`, meta.legalBasis);
    }
    const lpr = roundRate(parsedLpr.value);
    const lowRate = roundRate(lpr * 1.3);
    const highRate = roundRate(lpr * 1.5);
    const lowInt = roundMoney((principal * (lowRate / 100) * days) / 365);
    const highInt = roundMoney((principal * (highRate / 100) * days) / 365);
    const lowTotal = roundMoney(principal + lowInt);
    const highTotal = roundMoney(principal + highInt);

    const benchDesc = benchDate
      ? `违约基准日 ${benchDate} 对应 1 年期 LPR = ${lpr}%`
      : `未填违约基准日（按所填 1 年期 LPR = ${lpr}% 试算，立案前请补核对应期次）`;

    const copyText = `【买卖合同未约定逾期违约金测算说明（法释〔2020〕17号第18条第4款）】\n依据：${meta.legalBasis[0]}（违约发生时1年期 LPR 基础上加计 30%–50%，即 1.3×–1.5× LPR 司法裁量区间）。\n基准：${benchDesc}；区间年化利率：${lowRate}% – ${highRate}%。\n基数：人民币 ${fmtMoney(principal)} 元；期间：${input.startDate} 至 ${input.endDate}（共 ${days} 天）。\n测算利息区间：人民币 ${fmtMoney(lowInt)} 元 ～ ${fmtMoney(highInt)} 元；本息合计区间：人民币 ${fmtMoney(lowTotal)} 元 ～ ${fmtMoney(highTotal)} 元。\n（提示：加计 30%–50% 属法院裁量幅度，起诉状请结合个案过错与实际损失选定具体主张比例。）`;

    return {
      status: 'ok',
      scenario: input.scenario,
      canCopy: true,
      copyKind: 'memo_only',
      copyLabel: '复制区间计算说明',
      principalYuan: principal,
      days,
      rate: {
        kind: 'range',
        lowAnnualRatePct: lowRate,
        highAnnualRatePct: highRate,
        label: `${lowRate}% – ${highRate}%（1.3×–1.5× LPR）`,
      },
      interestLowYuan: lowInt,
      interestHighYuan: highInt,
      totalLowYuan: lowTotal,
      totalHighYuan: highTotal,
      legalBasis: meta.legalBasis,
      benchmarkDesc: benchDesc,
      assumptions: [
        ...commonAssumptions,
        '按《买卖合同解释》第18条第4款展示 1.3×（加计30%）至 1.5×（加计50%）完整法定裁量区间，不默认写死上限 1.5×。',
      ],
      warnings: benchDate
        ? ['若 LPR 期间变动或存在违约发生在 2019-08-20 前的分段，请按法院口径另行核对。']
        : ['尚未填写违约基准日：请核实所填 LPR 是否确为违约行为发生时点公布的 1 年期 LPR。'],
      copyText,
    };
  }

  // ==================== 场景 3：民间借贷（有约定利率） ====================
  if (input.scenario === 'loan_agreed') {
    const benchDate = input.lprBenchmarkDate?.trim() || '';
    const parsedBench = benchDate ? parseIsoDate(benchDate) : null;
    if (benchDate && !parsedBench) {
      return failResult(input.scenario, 'invalid', '合同成立日不是有效的公历日期。', meta.legalBasis);
    }
    const parsedAgreed = parseStrictNonNegativeNumber(input.agreedAnnualRatePct);
    if (parsedAgreed.kind === 'invalid') {
      return failResult(input.scenario, 'invalid', `约定年利率不合法：${parsedAgreed.reason}。`, meta.legalBasis);
    }
    const parsedLpr = parseStrictNonNegativeNumber(input.lprRatePct);
    if (parsedLpr.kind === 'invalid') {
      return failResult(input.scenario, 'invalid', `1年期 LPR 数值不合法：${parsedLpr.reason}。`, meta.legalBasis);
    }

    const startBeforeNewLoanRule = compareCalendarDates(start, PRIVATE_LOAN_NEW_RULE_DATE) < 0;
    const benchBeforeNewLoanRule = parsedBench
      ? compareCalendarDates(parsedBench, PRIVATE_LOAN_NEW_RULE_DATE) < 0
      : false;
    if (parsedBench && compareCalendarDates(start, parsedBench) < 0) {
      return failResult(
        input.scenario,
        'invalid',
        `日期顺序矛盾：计息起算日（${input.startDate}）早于合同成立日（${benchDate}），已禁止生成金额与起诉状诉请。请核对是否填反；若系事后补签借条/债权确认追认此前借期利息，请改按实际借款成立或交付日填写并核对对应期次 LPR。`,
        meta.legalBasis
      );
    }
    if (benchBeforeNewLoanRule || (!parsedBench && startBeforeNewLoanRule)) {
      return buildPre2020LoanTransitionalResult({
        scenario: 'loan_agreed',
        principal,
        days,
        startDate: input.startDate,
        endDate: input.endDate,
        benchDate,
        agreedAnnualRatePct: parsedAgreed.kind === 'ok' ? roundRate(parsedAgreed.value) : undefined,
        commonAssumptions,
        legalBasis: meta.legalBasis,
      });
    }

    if (parsedLpr.kind === 'empty') {
      return failResult(
        input.scenario,
        'incomplete',
        '请输入「合同成立时」的 1 年期 LPR（%）以核算 4 倍保护上限。',
        meta.legalBasis
      );
    }
    if (parsedAgreed.kind === 'empty') {
      return failResult(
        input.scenario,
        'incomplete',
        '请输入合同约定的年利率（%）。若合同未约定利率，请切换至「借贷未约定」场景，切勿直接套用 4 倍上限！',
        meta.legalBasis
      );
    }

    const lpr = roundRate(parsedLpr.value);
    const agreed = roundRate(parsedAgreed.value);
    const cap = roundRate(lpr * 4);
    const isCapped = agreed > cap;
    const applied = isCapped ? cap : agreed;
    const interest = roundMoney((principal * (applied / 100) * days) / 365);
    const total = roundMoney(principal + interest);
    const benchDesc = benchDate
      ? `合同成立日 ${benchDate} · 1年期 LPR = ${lpr}%（4倍保护上限 ${cap}%）`
      : `未填合同成立日 · 按所填 LPR = ${lpr}% 试算（4倍保护上限 ${cap}%）`;

    const hasFullBasis = Boolean(benchDate);
    const copyText = hasFullBasis
      ? `判令被告向原告偿还借款本金人民币 ${fmtMoney(principal)} 元及利息（以人民币 ${fmtMoney(
          principal
        )} 元为基数，自 ${input.startDate} 起至实际清偿之日止，按${
          isCapped
            ? `合同成立时（${benchDate}）一年期贷款市场报价利率（LPR ${lpr}%）的四倍即年利率 ${cap}%（合同原约定 ${agreed}% 超出上限部分已核减）`
            : `合同约定年利率 ${agreed}%（未超过合同成立时一年期 LPR 四倍上限 ${cap}%）`
        }计算；暂计至 ${input.endDate} 共 ${days} 天，暂计利息人民币 ${fmtMoney(
          interest
        )} 元），以上本息暂合计人民币 ${fmtMoney(total)} 元。`
      : `【民间借贷有约定利率测算说明（缺合同成立日，暂未生成确定诉请）】\n合同约定年利率：${agreed}%；按所填 LPR ${lpr}% 核算 4 倍保护上限：${cap}%；${
          isCapped ? `超出上限，试算执行年利率按 ${cap}%` : `未超上限，试算执行年利率按 ${agreed}%`
        }。\n基数：${fmtMoney(principal)} 元；${input.startDate} 至 ${input.endDate}（${days} 天）；试算利息：${fmtMoney(
          interest
        )} 元；本息合计：${fmtMoney(total)} 元。\n（请补充合同成立日并核对当日 1 年期 LPR 公告后再拟定起诉状。）`;

    return {
      status: 'ok',
      scenario: input.scenario,
      canCopy: true,
      copyKind: hasFullBasis ? 'pleading_draft' : 'memo_only',
      copyLabel: hasFullBasis ? '复制参考诉请' : '复制计算说明',
      principalYuan: principal,
      days,
      rate: {
        kind: 'single',
        annualRatePct: applied,
        agreedAnnualRatePct: agreed,
        capAnnualRatePct: cap,
        isCapped,
        label: isCapped
          ? `约定 ${agreed}%（超上限）→ 上限截断 ${cap}%`
          : `约定 ${agreed}%（低于4倍上限 ${cap}%）`,
      },
      interestYuan: interest,
      totalYuan: total,
      legalBasis: meta.legalBasis,
      benchmarkDesc: benchDesc,
      assumptions: [
        ...commonAssumptions,
        `约定年利率 ${agreed}% 与 4 倍 LPR 上限 ${cap}% 已分开展示；实际按两者较低值（${applied}%）计算。`,
        '2020年8月20日前受理或成立的旧借贷案件涉及新旧司法解释衔接，请另行核查分段保护上限。',
      ],
      warnings: [
        ...(isCapped
          ? [`约定年利率 ${agreed}% 超过 4 倍 LPR 上限（${cap}%），超出部分（${roundRate(agreed - cap)}%）不受司法保护。`]
          : []),
        ...(!benchDate ? ['未填写「合同成立日」，仅提供计算说明，不生成确定起诉状诉请。'] : []),
      ],
      copyText,
    };
  }

  // ==================== 场景 4：民间借贷（未约定利率） ====================
  if (input.scenario === 'loan_unagreed') {
    const stage = input.loanUnagreedStage || 'overdue_after_due';
    const parsedLpr = parseStrictNonNegativeNumber(input.lprRatePct);
    const lprForRef = parsedLpr.kind === 'ok' ? roundRate(parsedLpr.value) : undefined;
    const capRef = lprForRef !== undefined ? roundRate(lprForRef * 4) : undefined;

    if (stage === 'within_term_natural') {
      const memo = `【民间借贷借期内未约定利率说明】\n依据《民法典》第680条第2–3款、《民间借贷规定》第24条：自然人之间借款对支付利息没有约定或约定不明确的，视为没有利息（0%）；除自然人之间借款外，约定不明的应结合合同内容、当地交易方式、交易习惯、市场报价利率等因素由法院确定。\n本金：人民币 ${fmtMoney(principal)} 元；期间：${input.startDate} 至 ${input.endDate}（${days} 天）。${
        capRef !== undefined ? `（注：4倍 LPR ${capRef}% 仅为有约定利率时的保护上限，未约定利率严禁直接按 4 倍上限主张！）` : ''
      }`;
      return {
        status: 'ok',
        scenario: input.scenario,
        canCopy: true,
        copyKind: 'memo_only',
        copyLabel: '复制法律说明',
        principalYuan: principal,
        days,
        rate: {
          kind: 'zero_or_verify',
          annualRatePct: 0,
          capAnnualRatePct: capRef,
          label: '自然人借期内无约定视为无息（0%）；严禁套用4倍上限',
        },
        interestYuan: 0,
        totalYuan: principal,
        legalBasis: meta.legalBasis,
        benchmarkDesc: '借期内未约定利率（不适用 4 倍上限）',
        assumptions: [
          ...commonAssumptions,
          '自然人之间借期内无约定视为无利息；非自然人主体借款约定不明的需结合交易习惯个案核定。',
        ],
        warnings: ['未约定利率绝不能直接套用 4 倍 LPR 生成诉请。'],
        copyText: memo,
      };
    }

    const benchmarkKind: LoanUnagreedBenchmarkKind =
      input.loanUnagreedBenchmarkKind || 'overdue_date';
    const benchmarkKindLabel =
      benchmarkKind === 'filing_date' ? '起诉/参照时点' : '逾期还款基准日';
    const benchDate = input.lprBenchmarkDate?.trim() || '';
    const parsedBench = benchDate ? parseIsoDate(benchDate) : null;
    if (benchDate && !parsedBench) {
      return failResult(
        input.scenario,
        'invalid',
        `${benchmarkKindLabel}不是有效的公历日期。`,
        meta.legalBasis
      );
    }
    if (parsedLpr.kind === 'invalid') {
      return failResult(input.scenario, 'invalid', `1年期 LPR 数值不合法：${parsedLpr.reason}。`, meta.legalBasis);
    }
    if (
      benchmarkKind === 'overdue_date' &&
      parsedBench &&
      compareCalendarDates(start, parsedBench) < 0
    ) {
      return failResult(
        input.scenario,
        'invalid',
        `日期顺序矛盾：逾期计息起算日（${input.startDate}）早于逾期还款基准日（${benchDate}），已禁止生成结果。若该日期为起诉日，请先将基准日口径切换为「起诉/参照时点」。`,
        meta.legalBasis
      );
    }
    const startBeforeNewLoanRule = compareCalendarDates(start, PRIVATE_LOAN_NEW_RULE_DATE) < 0;
    const benchBeforeNewLoanRule = parsedBench
      ? compareCalendarDates(parsedBench, PRIVATE_LOAN_NEW_RULE_DATE) < 0
      : false;
    if (benchBeforeNewLoanRule || startBeforeNewLoanRule) {
      return buildPre2020LoanTransitionalResult({
        scenario: 'loan_unagreed',
        principal,
        days,
        startDate: input.startDate,
        endDate: input.endDate,
        benchDate,
        commonAssumptions,
        legalBasis: meta.legalBasis,
      });
    }
    if (parsedLpr.kind === 'empty') {
      return failResult(
        input.scenario,
        'incomplete',
        `请输入${benchmarkKindLabel}对应的 1 年期 LPR（%）（参照 1× LPR 测算，不适用 4 倍上限）。`,
        meta.legalBasis
      );
    }
    const lpr = roundRate(parsedLpr.value);
    const interest = roundMoney((principal * (lpr / 100) * days) / 365);
    const total = roundMoney(principal + interest);
    const benchDesc = benchDate
      ? `${benchmarkKindLabel} ${benchDate} · 1年期 LPR = ${lpr}%（1× 参照标准；仅作参考：4倍上限为 ${roundRate(lpr * 4)}%，无约定时不得主张上限）`
      : `未填${benchmarkKindLabel} · 按所填 1 年期 LPR = ${lpr}%（1× 参照标准；4倍上限 ${roundRate(lpr * 4)}% 仅适用于有约定情形）`;
    const filingDateEarlier =
      benchmarkKind === 'filing_date' &&
      parsedBench !== null &&
      compareCalendarDates(parsedBench, start) < 0;

    const memo = `【民间借贷未约定借期内与逾期利率 · 逾期资金占用测算说明】\n依据：《民间借贷规定》第28条第2款第1项（既未约定借期内利率，也未约定逾期利率的，出借人可主张自逾期还款之日起参照当时一年期 LPR 标准计算的利息，不得直接按 4 倍上限主张）。\n基准：${benchDesc}。\n基数：人民币 ${fmtMoney(principal)} 元；期间：${input.startDate} 至 ${input.endDate}（共 ${days} 天）；参照 1× LPR（${lpr}%）测算利息：人民币 ${fmtMoney(interest)} 元；本息暂计：人民币 ${fmtMoney(total)} 元。`;

    return {
      status: 'ok',
      scenario: input.scenario,
      canCopy: true,
      copyKind: 'memo_only',
      copyLabel: '复制计算说明',
      principalYuan: principal,
      days,
      rate: {
        kind: 'single',
        annualRatePct: lpr,
        capAnnualRatePct: roundRate(lpr * 4),
        label: `1× LPR = ${lpr}%（无约定不可按4倍上限 ${roundRate(lpr * 4)}% 诉请）`,
      },
      interestYuan: interest,
      totalYuan: total,
      legalBasis: meta.legalBasis,
      benchmarkDesc: benchDesc,
      assumptions: [
        ...commonAssumptions,
        '仅适用于既未约定借期内利率也未约定逾期利率的逾期阶段；如约定了借期内利率但未约逾期利率，依第28条第2款第2项可按借期内利率计。',
      ],
      warnings: [
        `4 倍 LPR（${roundRate(lpr * 4)}%）仅是「有约定利率」时的司法保护上限，未约定利率时严禁生成 4 倍上限诉请！`,
        ...(benchmarkKind === 'filing_date'
          ? ['当前按「起诉/参照时点」对应 LPR 试算；《民间借贷规定》第28条第2款第1项表述为「自逾期还款之日起参照当时一年期 LPR」，请核对受诉法院具体取价口径。']
          : []),
        ...(filingDateEarlier
          ? [`注意：所填起诉/参照时点（${benchDate}）早于计息起算日（${input.startDate}），请核实两项日期是否填写准确。`]
          : []),
      ],
      copyText: memo,
    };
  }

  // ==================== 场景 5：生效判决迟延履行加倍部分债务利息 ====================
  const dailyRatePct = 0.0175;
  const delayInterest = roundMoney(principal * 0.000175 * days);
  const totalWithBase = roundMoney(principal + delayInterest);
  const baseNote =
    input.execBaseNote?.trim() ||
    '须严格核对生效法律文书主文确定的「尚未清偿的一般债务本金/金钱给付义务」（不含一般债务利息、诉讼费、保全费等，详见法释〔2014〕8号第1条）。';

  const copyText = `【迟延履行期间加倍部分债务利息测算说明（《民诉法》第264条 / 法释〔2014〕8号）】\n计算基数（需与裁判主文逐项核对）：人民币 ${fmtMoney(
    principal
  )} 元。\n基数说明：${baseNote}\n迟延期间：${input.startDate} 至 ${input.endDate}（共 ${days} 天）；法定日利率：万分之一点七五（0.0175%/日）。\n加倍部分债务利息 = ${fmtMoney(
    principal
  )} × 0.0175% × ${days} = 人民币 ${fmtMoney(
    delayInterest
  )} 元。\n（注：本项仅核算“加倍部分债务利息”，不包括判决主文另行判付的一般债务利息；如期间有部分清偿，须按清偿时点分段扣减基数。）`;

  return {
    status: 'ok',
    scenario: input.scenario,
    canCopy: true,
    copyKind: 'memo_only',
    copyLabel: '复制执行计算说明',
    principalYuan: principal,
    days,
    rate: {
      kind: 'single',
      dailyRatePct,
      annualRatePct: roundRate(dailyRatePct * 365),
      label: '日万分之 1.75（0.0175%/日，独立于一般债务利息）',
    },
    interestYuan: delayInterest,
    totalYuan: totalWithBase,
    legalBasis: meta.legalBasis,
    benchmarkDesc: `执行基数核对状态：${input.execBaseConfirmed ? '已人工确认裁判主文基数' : '待核对裁判主文基数（勿直接照搬起诉原本金）'}`,
    assumptions: [
      `迟延履行天数：${input.startDate} 至 ${input.endDate}，共 ${days} 天 × 日万分之 1.75。`,
      `基数说明：${baseNote}`,
    ],
    warnings: [
      '原本金并非永远等于迟延履行计算基数：如判决分期履行、执行期间有部分还款或存在非金钱给付/诉讼费/一般债务利息，必须剔除并分段核算！',
    ],
    copyText,
  };
}
