/**
 * 纯公历年/月/日法律期间测算引擎（零本机时区依赖、零 JS setMonth 自动进位溢出）。
 * 依据：《中华人民共和国民法典》第 152、188、200–204、541、686、692、693、718、807 条等。
 */

export interface CalendarDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export type DeadlineRuleKind =
  | 'single'
  | 'dual_revocation'
  | 'limitation_with_max'
  | 'guarantee';

export type Art203Policy =
  | 'statutory_holiday_verify'
  | 'verify_nature_and_holiday';

export interface DeadlineRuleMeta {
  id: string;
  label: string;
  kind: DeadlineRuleKind;
  primaryMonths: number;
  primaryDays: number;
  maxMonths?: number; // 如撤销权 5 年（60 月）、诉讼时效 20 年（240 月）
  articleNo: number;
  nature: string;
  primaryStartLabel: string;
  secondaryStartLabel?: string;
  legalBasis: string[];
  art203Policy: Art203Policy;
  art203Note: string;
  actionRequired: string;
}

export interface DeadlineLineResult {
  id: 'primary' | 'max';
  label: string;
  startDateIso: string;
  baseEndDateIso: string;
  baseEndDateCn: string;
  diffDaysFromToday: number | null;
  isControlling: boolean;
  basis: string;
}

export interface DeadlineCalculationInput {
  ruleId: string;
  /** 主起算日：知悉日 / 到期日 / 胁迫终止日 / 应当给付日 */
  primaryStartDate: string;
  /** 行为发生日 / 权利受损日（撤销权双线必填；普通诉讼时效可选） */
  originEventDate?: string;
  /** 保证期间专用：是否使用约定保证期间 */
  guaranteeMode?: 'statutory' | 'agreed';
  /** 保证期间专用：约定月数（仅 guaranteeMode === 'agreed' 时使用） */
  agreedGuaranteeMonths?: string;
  /** 保证期间专用：主债务履行期限是否明确约定 */
  principalDueClear?: boolean;
  /** 参照“今天”的 ISO 日期（YYYY-MM-DD），便于纯函数单测与时区无关计算 */
  todayIso?: string;
}

export interface DeadlineCalculationResult {
  status: 'ok' | 'incomplete' | 'invalid';
  rule: DeadlineRuleMeta;
  errorMessage?: string;
  incompleteReason?: string;
  /** 基础测算截止日（未做节假日/调休顺延）；incomplete/invalid 时必为 null */
  controllingLine: DeadlineLineResult | null;
  lines: DeadlineLineResult[];
  legalBasis: string[];
  assumptions: string[];
  warnings: string[];
}

export const DEADLINE_RULES: DeadlineRuleMeta[] = [
  {
    id: 'limitation-3y',
    label: '普通诉讼时效（3年 · 最长20年 · 第188条）',
    kind: 'limitation_with_max',
    primaryMonths: 36,
    primaryDays: 0,
    maxMonths: 240,
    articleNo: 188,
    nature: '诉讼时效（可变期间，可中止、中断）',
    primaryStartLabel: '知道或应当知道权利受损及义务人之日',
    secondaryStartLabel: '权利实际受到损害之日（选填，用于核对20年最长保护期）',
    legalBasis: [
      '《民法典》第188条第1款（3年普通诉讼时效）',
      '《民法典》第188条第2款（自权利受到损害之日起20年最长保护期）',
      '《民法典》第201–203条（期间计算与月末截断）',
    ],
    art203Policy: 'statutory_holiday_verify',
    art203Note:
      '涉及《民法典》第203条第1款法定休假日顺延规则；因我国存在国务院年度调休工作日安排，此处仅输出基础测算日期，届满日是否顺延须对照当年官方放假通知人工核实。',
    actionRequired:
      '书面催收（留存EMS妥投/签收/微信确认）、对账签认、部分履行或起诉仲裁均可引起中断并重新起算3年；20年最长保护期不适用中止、中断，特殊情况可申请延长。',
  },
  {
    id: 'guarantee-general-6m',
    label: '一般保证保证期间（法定6个月 / 可约定 · 第686/692条）',
    kind: 'guarantee',
    primaryMonths: 6,
    primaryDays: 0,
    articleNo: 692,
    nature: '除斥期间（不发生中止、中断和延长）',
    primaryStartLabel: '主债务履行期限届满之日（或宽限期届满之日）',
    legalBasis: [
      '《民法典》第692条第2款（未约定或约定不明为6个月）',
      '《民法典》第693条第1款（一般保证须在期间内对债务人起诉或仲裁）',
      '《担保制度解释》第32–34条（保证期间起算与约定效力）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '保证期间届满日若遇周末或法定休假日，是否适用第203条顺延及线上立案/窗口业务截止时间（第203条第2款）须提前核实并预留安全余量，切勿卡最后一日。',
    actionRequired:
      '必须在届满前对【主债务人】正式提起诉讼或申请仲裁；仅发律师函或催收通知不能阻却一般保证人免责。',
  },
  {
    id: 'guarantee-joint-6m',
    label: '连带责任保证保证期间（法定6个月 / 可约定 · 第692/693条）',
    kind: 'guarantee',
    primaryMonths: 6,
    primaryDays: 0,
    articleNo: 693,
    nature: '除斥期间（不发生中止、中断和延长）',
    primaryStartLabel: '主债务履行期限届满之日（或宽限期届满之日）',
    legalBasis: [
      '《民法典》第692条第2款（未约定或约定不明为6个月）',
      '《民法典》第693条第2款（连带保证须在期间内请求保证人承担责任）',
      '《担保制度解释》第32–34条（保证期间起算与约定效力）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '涉及向保证人送达书面请求或起诉的业务截止时间，请结合当年官方节假日安排提前发出并保留签收/妥投凭证，勿依赖周末顺延。',
    actionRequired:
      '必须在届满前向【连带责任保证人】发出明确要求其承担保证责任的书面通知（留存EMS妥投或签收证明）或直接起诉仲裁，逾期保证责任消灭。',
  },
  {
    id: 'revoke-misunderstanding-90d',
    label: '重大误解撤销权（90日 / 最长5年 · 第147/152条）',
    kind: 'dual_revocation',
    primaryMonths: 0,
    primaryDays: 90,
    maxMonths: 60,
    articleNo: 152,
    nature: '除斥期间（不中止、不中断、不延长；受5年最长期间约束）',
    primaryStartLabel: '依法知道或应当知道撤销事由之日',
    secondaryStartLabel: '民事法律行为发生之日（必填，核对5年最长线）',
    legalBasis: [
      '《民法典》第147条（重大误解可撤销）',
      '《民法典》第152条第1款第1项（知道或应当知道之日起90日）',
      '《民法典》第152条第2款（自民事法律行为发生之日起5年最长除斥期间）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '撤销权须以诉讼或仲裁方式行使；两条期间以先届满者为准，不自动作周末顺延，须核实官方调休与法院立案截止时间。',
    actionRequired:
      '须在先届满日期前向法院起诉或申请仲裁请求撤销（仅私下发函不能产生撤销效力）。',
  },
  {
    id: 'revoke-fraud-unfair-1y',
    label: '欺诈 / 显失公平撤销权（1年 / 最长5年 · 第148/151/152条）',
    kind: 'dual_revocation',
    primaryMonths: 12,
    primaryDays: 0,
    maxMonths: 60,
    articleNo: 152,
    nature: '除斥期间（不中止、不中断、不延长；受5年最长期间约束）',
    primaryStartLabel: '依法知道或应当知道撤销事由之日',
    secondaryStartLabel: '民事法律行为发生之日（必填，核对5年最长线）',
    legalBasis: [
      '《民法典》第148/149/151条（欺诈、显失公平可撤销）',
      '《民法典》第152条第1款第1项（知道或应当知道之日起1年）',
      '《民法典》第152条第2款（自民事法律行为发生之日起5年最长除斥期间）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '须同时核对1年知悉线与5年行为发生线，以先届满者为基础测算截止日；未做节假日顺延，请核实官方放假安排。',
    actionRequired: '须在先届满日期前向人民法院起诉或向仲裁机构申请撤销。',
  },
  {
    id: 'revoke-coercion-1y',
    label: '受胁迫撤销权（终止起1年 / 最长5年 · 第150/152条）',
    kind: 'dual_revocation',
    primaryMonths: 12,
    primaryDays: 0,
    maxMonths: 60,
    articleNo: 152,
    nature: '除斥期间（不中止、不中断、不延长；受5年最长期间约束）',
    primaryStartLabel: '胁迫行为终止之日',
    secondaryStartLabel: '民事法律行为发生之日（必填，核对5年最长线）',
    legalBasis: [
      '《民法典》第150条（受胁迫可撤销）',
      '《民法典》第152条第1款第2项（自胁迫行为终止之日起1年）',
      '《民法典》第152条第2款（自民事法律行为发生之日起5年最长除斥期间）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '同时比较胁迫终止日起1年与行为发生日起5年，以先届满者为准；未做节假日调整。',
    actionRequired: '须在先届满日期前向法院起诉或申请仲裁请求撤销。',
  },
  {
    id: 'creditor-revoke-1y',
    label: '债权人撤销权（1年 / 最长5年 · 第538/541条）',
    kind: 'dual_revocation',
    primaryMonths: 12,
    primaryDays: 0,
    maxMonths: 60,
    articleNo: 541,
    nature: '除斥期间（不中止、不中断；受5年最长期间约束）',
    primaryStartLabel: '债权人知道或应当知道撤销事由之日',
    secondaryStartLabel: '债务人处分行为发生之日（必填，核对5年最长线）',
    legalBasis: [
      '《民法典》第538–539条（债权人撤销权情形）',
      '《民法典》第541条（知悉起1年；行为发生起5年不行使则消灭）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '债权人撤销权须提起诉讼行使；1年线与5年线以先届满者为准，未做节假日顺延。',
    actionRequired:
      '须在先届满日期前向有管辖权的人民法院起诉（必要费用由债务人负担，第540条）。',
  },
  {
    id: 'construction-priority-18m',
    label: '建设工程价款优先受偿权（18个月 · 第807条/建工解释一第41条）',
    kind: 'single',
    primaryMonths: 18,
    primaryDays: 0,
    articleNo: 807,
    nature: '法定除斥期间',
    primaryStartLabel: '发包人应当给付建设工程价款之日',
    legalBasis: [
      '《民法典》第807条（建设工程价款优先受偿权）',
      '《最高法审理建工合同纠纷解释（一）》第41条（最长不超过18个月，自应当给付之日起算）',
    ],
    art203Policy: 'verify_nature_and_holiday',
    art203Note:
      '实务中“应当给付之日”常受结算、竣工验收及合同解除时点影响，请结合合同约定核实起算日，且未做节假日顺延。',
    actionRequired:
      '自发包人应当给付工程价款之日起18个月内通过起诉、仲裁、发函催告或协议折价等方式主张优先受偿权。',
  },
  {
    id: 'sublease-objection-6m',
    label: '出租人对擅自转租异议期（6个月 · 第718条）',
    kind: 'single',
    primaryMonths: 6,
    primaryDays: 0,
    articleNo: 718,
    nature: '法定失权期间',
    primaryStartLabel: '出租人知道或应当知道承租人转租之日',
    legalBasis: ['《民法典》第718条（6个月内未提出异议视为同意转租）'],
    art203Policy: 'verify_nature_and_holiday',
    art203Note: '异议须以可证明到达承租人的书面形式提出，此处仅输出基础测算日期，未做节假日顺延。',
    actionRequired: '在6个月内向承租人发出明确书面异议函（保留送达证据），逾期视为同意转租。',
  },
];

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/**
 * 严格解析 YYYY-MM-DD 公历日期；拒绝 2025-02-29、2025-13-01 等非法日期。
 */
export function parseIsoDate(raw: string | undefined | null): CalendarDate | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;
  return { year, month, day };
}

export function formatIsoDate(d: CalendarDate): string {
  return `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(
    d.day
  ).padStart(2, '0')}`;
}

export function formatCnDate(d: CalendarDate): string {
  return `${d.year}年${String(d.month).padStart(2, '0')}月${String(d.day).padStart(2, '0')}日`;
}

export function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

export function toUtcDayEpochMs(d: CalendarDate): number {
  return Date.UTC(d.year, d.month - 1, d.day);
}

export function diffCalendarDays(from: CalendarDate, to: CalendarDate): number {
  return Math.round((toUtcDayEpochMs(to) - toUtcDayEpochMs(from)) / 86_400_000);
}

/**
 * 公历按月加减（《民法典》第202条）：目标月无对应日的，截断至目标月最后一日。
 * 示例：2025-08-31 + 6月 → 2026-02-28；2024-02-29 + 12月 → 2025-02-28。
 */
export function addCalendarMonths(d: CalendarDate, months: number): CalendarDate {
  const zeroBased = d.year * 12 + (d.month - 1) + months;
  const year = Math.floor(zeroBased / 12);
  const month = ((zeroBased % 12) + 12) % 12 + 1;
  const day = Math.min(d.day, daysInMonth(year, month));
  return { year, month, day };
}

/**
 * 纯 UTC 整日加减天数（《民法典》第201条：开始的当日不计入，自下一日开始计算；
 * 90 日期间届满日为起算日 + 90 天）。
 */
export function addCalendarDays(d: CalendarDate, days: number): CalendarDate {
  const u = new Date(Date.UTC(d.year, d.month - 1, d.day + days));
  return {
    year: u.getUTCFullYear(),
    month: u.getUTCMonth() + 1,
    day: u.getUTCDate(),
  };
}

export function getLocalTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function buildLine(
  id: 'primary' | 'max',
  label: string,
  start: CalendarDate,
  end: CalendarDate,
  today: CalendarDate | null,
  basis: string
): DeadlineLineResult {
  return {
    id,
    label,
    startDateIso: formatIsoDate(start),
    baseEndDateIso: formatIsoDate(end),
    baseEndDateCn: formatCnDate(end),
    diffDaysFromToday: today ? diffCalendarDays(today, end) : null,
    isControlling: false,
    basis,
  };
}

export function calculateLegalDeadline(input: DeadlineCalculationInput): DeadlineCalculationResult {
  const rule = DEADLINE_RULES.find((r) => r.id === input.ruleId) || DEADLINE_RULES[0];
  const today = input.todayIso ? parseIsoDate(input.todayIso) : null;
  const baseAssumptions = [
    '采用纯公历年/月/日运算（《民法典》第201–202条：按年/月计算无对应日时截断至目标月末日，不含本机时区偏差）。',
    '输出为「基础测算日期」，未对周末或国务院年度法定节假日/调休安排做自动顺延。',
  ];
  const warnings = [rule.art203Note];

  // 保证期间特殊校验：主债务履行期限不明确时拒绝给出确定死线
  if (rule.kind === 'guarantee' && input.principalDueClear === false) {
    return {
      status: 'incomplete',
      rule,
      incompleteReason:
        '主债务履行期限没有约定或约定不明，无法直接推算保证期间届满日。请先依据《民法典》第692条第2款核实债权人请求债务人履行债务的「宽限期届满之日」，再将该日填入起算日测算。',
      controllingLine: null,
      lines: [],
      legalBasis: rule.legalBasis,
      assumptions: baseAssumptions,
      warnings,
    };
  }

  let effectivePrimaryMonths = rule.primaryMonths;
  if (rule.kind === 'guarantee' && input.guaranteeMode === 'agreed') {
    const rawM = String(input.agreedGuaranteeMonths ?? '').trim();
    if (!rawM) {
      return {
        status: 'incomplete',
        rule,
        incompleteReason: '已选择「约定保证期间」，请输入有效的约定月数（正整数）。',
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
    const parsedM = Number(rawM);
    if (!Number.isInteger(parsedM) || parsedM <= 0 || parsedM > 600) {
      return {
        status: 'invalid',
        rule,
        errorMessage: '约定保证期间月数须为 1–600 之间的正整数（若约定早于或等于主债务履行期限、或约定“直至本息还清为止”，依第692条视为未约定/约定不明，按法定6个月计）。',
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
    effectivePrimaryMonths = parsedM;
    baseAssumptions.push(
      `按约定保证期间 ${parsedM} 个月测算（提示：若约定“早于/等于主债务履行期限”或“直至本息还清”，依第692条第2款应改按法定6个月计）。`
    );
  } else if (rule.kind === 'guarantee') {
    baseAssumptions.push('按法定保证期间 6 个月测算（主债务履行期限届满之日起算）。');
  }

  // 解析主起算日
  const primaryRaw = String(input.primaryStartDate ?? '').trim();
  if (!primaryRaw) {
    return {
      status: 'incomplete',
      rule,
      incompleteReason: `请先填写「${rule.primaryStartLabel}」。缺少必要起算日期时不输出确定届满日。`,
      controllingLine: null,
      lines: [],
      legalBasis: rule.legalBasis,
      assumptions: baseAssumptions,
      warnings,
    };
  }
  const primaryStart = parseIsoDate(primaryRaw);
  if (!primaryStart) {
    return {
      status: 'invalid',
      rule,
      errorMessage: `「${rule.primaryStartLabel}」不是有效的公历日期（请检查 YYYY-MM-DD 格式及闰年/月末天数）。`,
      controllingLine: null,
      lines: [],
      legalBasis: rule.legalBasis,
      assumptions: baseAssumptions,
      warnings,
    };
  }

  // 撤销权双线：行为发生日必填且不得晚于知悉/终止日
  const originRaw = String(input.originEventDate ?? '').trim();
  let originStart: CalendarDate | null = null;
  if (rule.kind === 'dual_revocation') {
    if (!originRaw) {
      return {
        status: 'incomplete',
        rule,
        incompleteReason: `本项期间同时受 5 年最长除斥期间约束，请补充填写「${rule.secondaryStartLabel}」后再比较两条线。`,
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
    originStart = parseIsoDate(originRaw);
    if (!originStart) {
      return {
        status: 'invalid',
        rule,
        errorMessage: `「${rule.secondaryStartLabel}」不是有效的公历日期。`,
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
    if (compareCalendarDates(primaryStart, originStart) < 0) {
      return {
        status: 'invalid',
        rule,
        errorMessage: `日期倒置：「${rule.primaryStartLabel}」（${formatIsoDate(
          primaryStart
        )}）不能早于「${rule.secondaryStartLabel}」（${formatIsoDate(originStart)}）。`,
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
  } else if (rule.kind === 'limitation_with_max' && originRaw) {
    originStart = parseIsoDate(originRaw);
    if (!originStart) {
      return {
        status: 'invalid',
        rule,
        errorMessage: '「权利实际受到损害之日」不是有效的公历日期。',
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
    if (compareCalendarDates(primaryStart, originStart) < 0) {
      return {
        status: 'invalid',
        rule,
        errorMessage: `日期倒置：知悉日（${formatIsoDate(
          primaryStart
        )}）不能早于权利实际受损日（${formatIsoDate(originStart)}）。`,
        controllingLine: null,
        lines: [],
        legalBasis: rule.legalBasis,
        assumptions: baseAssumptions,
        warnings,
      };
    }
  }

  // 计算主期间截止日
  let primaryEnd = primaryStart;
  if (effectivePrimaryMonths > 0) {
    primaryEnd = addCalendarMonths(primaryEnd, effectivePrimaryMonths);
  }
  if (rule.primaryDays > 0) {
    primaryEnd = addCalendarDays(primaryEnd, rule.primaryDays);
  }

  const primaryDesc =
    rule.primaryDays > 0
      ? `${rule.primaryDays}日线（自${formatIsoDate(primaryStart)}起）`
      : effectivePrimaryMonths === 12
      ? `一年线（自${formatIsoDate(primaryStart)}起）`
      : effectivePrimaryMonths === 36
      ? `三年普通时效线（自${formatIsoDate(primaryStart)}起）`
      : `${effectivePrimaryMonths}个月线（自${formatIsoDate(primaryStart)}起）`;

  const primaryLine = buildLine(
    'primary',
    primaryDesc,
    primaryStart,
    primaryEnd,
    today,
    rule.legalBasis[0] || `《民法典》第${rule.articleNo}条`
  );

  const lines: DeadlineLineResult[] = [primaryLine];
  let controlling = primaryLine;

  if (originStart && rule.maxMonths) {
    const maxEnd = addCalendarMonths(originStart, rule.maxMonths);
    const maxYears = rule.maxMonths / 12;
    const maxLabel =
      maxYears === 5
        ? `五年最长除斥线（自行为发生日 ${formatIsoDate(originStart)} 起）`
        : `${maxYears}年最长保护线（自受损日 ${formatIsoDate(originStart)} 起）`;
    const maxBasis =
      rule.articleNo === 541
        ? '《民法典》第541条（5年最长期间）'
        : rule.articleNo === 188
        ? '《民法典》第188条第2款（20年最长保护期）'
        : '《民法典》第152条第2款（5年最长除斥期间）';
    const maxLine = buildLine('max', maxLabel, originStart, maxEnd, today, maxBasis);
    lines.push(maxLine);

    if (compareCalendarDates(maxEnd, primaryEnd) < 0) {
      controlling = maxLine;
      warnings.unshift(
        `注意：${maxYears}年最长兜底线（${maxLine.baseEndDateIso}）早于${primaryDesc}（${primaryLine.baseEndDateIso}），按先届满者作为基础测算截止日。`
      );
    }
  } else if (rule.kind === 'limitation_with_max' && !originStart) {
    baseAssumptions.push('未填「权利实际受损日」，尚未校验第188条第2款 20 年最长保护期。');
  }

  // 检测月末截断并显式说明
  if (effectivePrimaryMonths > 0 && primaryEnd.day < primaryStart.day) {
    baseAssumptions.push(
      `已触发《民法典》第202条月末截断：起算日为 ${primaryStart.day} 日，目标月仅 ${primaryEnd.day} 天，截断至 ${formatIsoDate(
        primaryEnd
      )}。`
    );
  }

  controlling.isControlling = true;

  return {
    status: 'ok',
    rule,
    controllingLine: controlling,
    lines,
    legalBasis: rule.legalBasis,
    assumptions: baseAssumptions,
    warnings,
  };
}
