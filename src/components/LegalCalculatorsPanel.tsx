import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CalendarClock,
  Check,
  Coins,
  Copy,
  Gavel,
  Percent,
} from 'lucide-react';
import {
  DEADLINE_RULES,
  calculateLegalDeadline,
  getLocalTodayIso,
} from '../lib/legalDeadline';
import {
  INTEREST_SCENARIO_META,
  calculateLegalInterest,
  type InterestScenario,
  type LoanUnagreedBenchmarkKind,
  type LoanUnagreedStage,
  type SalePeriodMode,
} from '../lib/legalInterest';

interface LegalCalculatorsPanelProps {
  onJumpArticle: (articleNo: number) => void;
}

const fmtYuan = (n: number | undefined): string =>
  typeof n === 'number'
    ? n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '—';

const copyTextSafely = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 兼容非 HTTPS 局域网环境
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
};

export const LegalCalculatorsPanel: React.FC<LegalCalculatorsPanelProps> = ({
  onJumpArticle,
}) => {
  const [activeTool, setActiveTool] = useState<
    'deadline' | 'interest' | 'penalty' | 'deposit' | 'court_fee' | 'all'
  >('deadline');

  // 1. 违约金 130% 调减红线测算状态
  const [actualLoss, setActualLoss] = useState<string>('50');
  const [expectedProfit, setExpectedProfit] = useState<string>('20');
  const [agreedPenalty, setAgreedPenalty] = useState<string>('150');
  const [isMaliciousBreach, setIsMaliciousBreach] = useState<boolean>(false);

  const penaltyResult = useMemo(() => {
    const loss = Math.max(0, Number(actualLoss) || 0) + Math.max(0, Number(expectedProfit) || 0);
    const agreed = Math.max(0, Number(agreedPenalty) || 0);
    const cap130 = Number((loss * 1.3).toFixed(2));
    const ratio = loss > 0 ? Math.round((agreed / loss) * 100) : 0;
    const isExcessive = loss > 0 && agreed > cap130;
    return { loss, agreed, cap130, ratio, isExcessive };
  }, [actualLoss, expectedProfit, agreedPenalty]);

  // 2. 定金 vs 违约金 vs 损益补足最优诉请测算
  const [contractTotal, setContractTotal] = useState<string>('100');
  const [paidDeposit, setPaidDeposit] = useState<string>('30');
  const [clausePenalty, setClausePenalty] = useState<string>('25');
  const [provenLoss, setProvenLoss] = useState<string>('28');

  const depositPlan = useMemo(() => {
    const total = Math.max(0, Number(contractTotal) || 0);
    const paid = Math.max(0, Number(paidDeposit) || 0);
    const pen = Math.max(0, Number(clausePenalty) || 0);
    const loss = Math.max(0, Number(provenLoss) || 0);

    const validDeposit = Math.min(paid, Number((total * 0.2).toFixed(2)));
    const excessPrepay = Number(Math.max(0, paid - validDeposit).toFixed(2));

    // 方案A（买方视角，卖方根本违约）：主张定金双倍返还 + 超额定金原数退还 + 第588条第2款损失超过定金罚则净额部分补足
    const netDepositGain = validDeposit; // 对方多赔的一倍
    const extraLossGap = Number(Math.max(0, loss - netDepositGain).toFixed(2));
    const planANetCompensation = Number((netDepositGain + extraLossGap).toFixed(2));
    const planATotalCashBack = Number((paid + planANetCompensation).toFixed(2));

    // 方案B：放弃定金罚则，主张原数退还已付30万 + 主张约定违约金（若违约金低于损失可依585条请求调增至实际损失）
    const effectivePen = Math.max(pen, loss);
    const planBTotalCashBack = Number((paid + effectivePen).toFixed(2));

    return {
      validDeposit,
      excessPrepay,
      netDepositGain,
      extraLossGap,
      planANetCompensation,
      planATotalCashBack,
      pen,
      planBTotalCashBack,
      recommend:
        pen >= Math.max(netDepositGain, loss)
          ? '优先选【方案B：主张约定违约金 + 原数退还已付款】（无须举证高额损失即可锁死更高获赔额）'
          : '优先选【方案A：主张定金双倍罚则 + 依第588条第2款请求补足差额损失】（先拿稳20%法定罚则保底，再追差额）',
    };
  }, [contractTotal, paidDeposit, clausePenalty, provenLoss]);

  // 3. 诉讼时效与除斥期间基础测算（纯公历运算，双线比较，未自动顺延节假日）
  const [ruleId, setRuleId] = useState<string>(DEADLINE_RULES[1].id);
  const [startDate, setStartDate] = useState<string>(() => getLocalTodayIso());
  const [originEventDate, setOriginEventDate] = useState<string>('');
  const [guaranteeMode, setGuaranteeMode] = useState<'statutory' | 'agreed'>('statutory');
  const [agreedGuaranteeMonths, setAgreedGuaranteeMonths] = useState<string>('');
  const [principalDueClear, setPrincipalDueClear] = useState<boolean>(true);

  const deadlineCalc = useMemo(
    () =>
      calculateLegalDeadline({
        ruleId,
        primaryStartDate: startDate,
        originEventDate,
        guaranteeMode,
        agreedGuaranteeMonths,
        principalDueClear,
        todayIso: getLocalTodayIso(),
      }),
    [ruleId, startDate, originEventDate, guaranteeMode, agreedGuaranteeMonths, principalDueClear]
  );

  // 4. 民事逾期利息 / 买卖 1.3–1.5× LPR / 借贷有·无约定 / 判决迟延履行加倍利息（不静默默认 LPR）
  const [interestScenario, setInterestScenario] = useState<InterestScenario>('sale_unagreed');
  const [principalYuan, setPrincipalYuan] = useState<string>('500000');
  const [lprBaseRate, setLprBaseRate] = useState<string>('');
  const [lprBenchmarkDate, setLprBenchmarkDate] = useState<string>('');
  const [agreedAnnualRate, setAgreedAnnualRate] = useState<string>('');
  const [intStartDate, setIntStartDate] = useState<string>('2026-01-01');
  const [intEndDate, setIntEndDate] = useState<string>(() => getLocalTodayIso());
  const [salePeriod, setSalePeriod] = useState<SalePeriodMode>('post_2019_08_20');
  const [loanUnagreedStage, setLoanUnagreedStage] =
    useState<LoanUnagreedStage>('overdue_after_due');
  const [loanUnagreedBenchmarkKind, setLoanUnagreedBenchmarkKind] =
    useState<LoanUnagreedBenchmarkKind>('overdue_date');
  const [execBaseConfirmed, setExecBaseConfirmed] = useState<boolean>(false);
  const [execBaseNote, setExecBaseNote] = useState<string>('');
  const [copiedPrayer, setCopiedPrayer] = useState(false);

  const interestCalc = useMemo(
    () =>
      calculateLegalInterest({
        scenario: interestScenario,
        principalYuan,
        lprRatePct: lprBaseRate,
        lprBenchmarkDate,
        agreedAnnualRatePct: agreedAnnualRate,
        startDate: intStartDate,
        endDate: intEndDate,
        salePeriod,
        loanUnagreedStage,
        loanUnagreedBenchmarkKind,
        execBaseConfirmed,
        execBaseNote,
      }),
    [
      interestScenario,
      principalYuan,
      lprBaseRate,
      lprBenchmarkDate,
      agreedAnnualRate,
      intStartDate,
      intEndDate,
      salePeriod,
      loanUnagreedStage,
      loanUnagreedBenchmarkKind,
      execBaseConfirmed,
      execBaseNote,
    ]
  );

  // 5. 国务院《诉讼费用交纳办法》民事财产案件受理费 & 保全费分段累进速算器
  const [claimAmountYuan, setClaimAmountYuan] = useState<string>('500000');
  const [halfFeeMode, setHalfFeeMode] = useState<boolean>(false);

  const courtFeeCalc = useMemo(() => {
    const amt = Math.max(0, Number(claimAmountYuan) || 0);
    // 案件受理费分段累进（国务院《诉讼费用交纳办法》第13条第1项）
    let acceptFee = 0;
    if (amt > 0) {
      if (amt <= 10000) {
        acceptFee = 50;
      } else {
        acceptFee = 50;
        const tiers: [number, number, number][] = [
          [10000, 100000, 0.025],
          [100000, 200000, 0.02],
          [200000, 500000, 0.015],
          [500000, 1000000, 0.01],
          [1000000, 2000000, 0.009],
          [2000000, 5000000, 0.008],
          [5000000, 10000000, 0.007],
          [10000000, 20000000, 0.006],
          [20000000, Infinity, 0.005],
        ];
        for (const [low, high, rate] of tiers) {
          if (amt > low) {
            acceptFee += (Math.min(amt, high) - low) * rate;
          }
        }
      }
    }
    const finalAcceptFee = Number((halfFeeMode ? acceptFee / 2 : acceptFee).toFixed(2));

    // 申请财产保全费（第14条第2项：最高不超过 5000 元）
    let preserveFee = 0;
    if (amt > 0) {
      if (amt <= 1000) preserveFee = 30;
      else if (amt <= 100000) preserveFee = 30 + (amt - 1000) * 0.01;
      else preserveFee = 30 + 99000 * 0.01 + (amt - 100000) * 0.005;
      preserveFee = Math.min(5000, Number(preserveFee.toFixed(2)));
    }

    return {
      amt,
      fullAcceptFee: Number(acceptFee.toFixed(2)),
      finalAcceptFee,
      preserveFee,
      totalUpfront: Number((finalAcceptFee + preserveFee).toFixed(2)),
    };
  }, [claimAmountYuan, halfFeeMode]);

  return (
    <div className="space-y-5">
      {/* 顶部速算工具选择器（首屏先选工具，避免 5 个表单纵向拥挤堆叠） */}
      <div className="rounded-[14px] bg-surface border border-line p-2.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          {(
            [
              { id: 'deadline', label: '期间与时效测算', icon: CalendarClock },
              { id: 'interest', label: '逾期利息与迟延履行', icon: Percent },
              { id: 'penalty', label: '违约金 130% 红线', icon: Calculator },
              { id: 'deposit', label: '定金 vs 违约金', icon: Coins },
              { id: 'court_fee', label: '受理费与保全费', icon: Gavel },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTool(t.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg border font-semibold inline-flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-accent border-accent text-on-accent'
                    : 'bg-canvas border-line text-muted hover:text-ink hover:bg-surface-alt'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setActiveTool((v) => (v === 'all' ? 'deadline' : 'all'))}
          className={`text-xs px-2.5 py-1.5 rounded-lg border font-medium transition ${
            activeTool === 'all'
              ? 'bg-accent-soft border-accent/40 text-accent'
              : 'bg-surface border-line text-muted hover:text-ink'
          }`}
        >
          {activeTool === 'all' ? '恢复单工具视图' : '全部展开 (5)'}
        </button>
      </div>

      {/* 工具1：违约金 130% 司法调减红线测算 */}
      <div className={activeTool === 'all' || activeTool === 'penalty' ? 'rounded-[14px] bg-surface border border-line p-5 sm:p-6 space-y-4' : 'hidden'}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-amber-600" />
            <h3 className="font-bold text-slate-900 text-base">
              工具一：违约金 130% 司法调减红线与攻防区间测算
            </h3>
          </div>
          <button
            onClick={() => onJumpArticle(585)}
            className="text-xs text-indigo-700 hover:underline font-semibold"
          >
            联动查阅 第585条 & 通则解释第65条 →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              直接实际损失（万元）
            </label>
            <input
              type="number"
              value={actualLoss}
              onChange={(e) => setActualLoss(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              可预见可得利益损失（万元）
            </label>
            <input
              type="number"
              value={expectedProfit}
              onChange={(e) => setExpectedProfit(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              合同约定违约金（万元）
            </label>
            <input
              type="number"
              value={agreedPenalty}
              onChange={(e) => setAgreedPenalty(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={isMaliciousBreach}
            onChange={(e) => setIsMaliciousBreach(e.target.checked)}
            className="rounded border-slate-300"
          />
          违约方属于“恶意违约 / 假和解骗解封逃债”（触发《合同编通则解释》第65条第2款及指导案例166号）
        </label>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs sm:text-sm space-y-1.5">
          <div>
            • 守约方综合损失基数（实际损失+可得利益）：
            <strong className="text-slate-950 ml-1">{penaltyResult.loss} 万元</strong>
          </div>
          <div>
            • 最高法“超过造成损失 30%”调减触发红线（130% 基准）：
            <strong className="text-amber-700 ml-1">{penaltyResult.cap130} 万元</strong>
            （当前约定违约金相当于损失的 <strong>{penaltyResult.ratio}%</strong>）
          </div>
          <div className="pt-1 text-slate-800">
            <span className="font-bold text-slate-950">💡 办案预判：</span>
            {isMaliciousBreach ? (
              <span className="text-rose-800 font-semibold">
                因违约方系恶意违约，依据《合同编通则解释》第65条第2款及最高法指导案例166号，原告可强力抗辩法院对被告减少违约金请求【不予支持】，全额主张 {penaltyResult.agreed} 万元！
              </span>
            ) : penaltyResult.isExcessive ? (
              <span>
                约定违约金已超出损失 130% 红线，若被告举证充分请求调减，法院通常会在{' '}
                <strong>{penaltyResult.loss} 万 ～ {penaltyResult.cap130} 万元</strong>{' '}
                区间内结合履约程度与过错衡平酌定（注意由违约方负过高举证责任）。
              </span>
            ) : (
              <span className="text-emerald-800 font-semibold">
                约定违约金未超过综合损失的 130%，处于安全保护区内，法院原则上全额支持 {penaltyResult.agreed} 万元！
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 工具2：定金 vs 违约金最优诉请组合决策器 */}
      <div className={activeTool === 'all' || activeTool === 'deposit' ? 'rounded-[14px] bg-surface border border-line p-5 sm:p-6 space-y-4' : 'hidden'}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-emerald-600" />
            <h3 className="font-bold text-slate-900 text-base">
              工具二：定金 20% 封顶 vs 违约金最优诉请组合决策器
            </h3>
          </div>
          <button
            onClick={() => onJumpArticle(588)}
            className="text-xs text-indigo-700 hover:underline font-semibold"
          >
            联动查阅 第586–588条 →
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">主合同总价（万）</label>
            <input
              type="number"
              value={contractTotal}
              onChange={(e) => setContractTotal(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">实付定金（万）</label>
            <input
              type="number"
              value={paidDeposit}
              onChange={(e) => setPaidDeposit(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">约定违约金（万）</label>
            <input
              type="number"
              value={clausePenalty}
              onChange={(e) => setClausePenalty(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">可证实际损失（万）</label>
            <input
              type="number"
              value={provenLoss}
              onChange={(e) => setProvenLoss(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
        </div>

        <div className="rounded-xl bg-emerald-50/50 border border-emerald-200 p-4 text-xs sm:text-sm space-y-1.5">
          <div>
            • 法定有效定金封顶（20%）：<strong>{depositPlan.validDeposit} 万元</strong>
            {depositPlan.excessPrepay > 0 && (
              <span className="text-rose-700 ml-1">
                （超额 {depositPlan.excessPrepay} 万元不生定金效力，仅按预付款原数退还！）
              </span>
            )}
          </div>
          <div>
            • <strong>诉请方案 A（选定金罚则 + 第588条第2款差额补足）</strong>：共可拿回现金{' '}
            <strong className="text-emerald-900">{depositPlan.planATotalCashBack} 万元</strong>
            （含原数退回已付 + 定金净罚 {depositPlan.netDepositGain} 万 + 补足超额损失{' '}
            {depositPlan.extraLossGap} 万）
          </div>
          <div>
            • <strong>诉请方案 B（选约定违约金 + 原数退回已付款）</strong>：共可拿回现金{' '}
            <strong className="text-indigo-900">{depositPlan.planBTotalCashBack} 万元</strong>
          </div>
          <div className="pt-1 font-bold text-slate-900">
            🎯 起诉状最优策略建议：{depositPlan.recommend}
          </div>
        </div>
      </div>

      {/* 工具3：诉讼时效与除斥期间基础测算器 */}
      <div className={activeTool === 'all' || activeTool === 'deadline' ? 'rounded-[14px] bg-surface border border-line p-5 sm:p-6 space-y-4' : 'hidden'}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-rose-600" />
            <h3 className="font-bold text-slate-900 text-base">
              工具三：诉讼时效 / 除斥期间 / 保证期间基础测算器
            </h3>
          </div>
          <button
            onClick={() => onJumpArticle(deadlineCalc.rule.articleNo)}
            className="text-xs text-indigo-700 hover:underline font-semibold"
          >
            联动查阅 第{deadlineCalc.rule.articleNo}条 →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">选择法定期间类型</label>
            <select
              value={ruleId}
              onChange={(e) => setRuleId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium"
            >
              {DEADLINE_RULES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {deadlineCalc.rule.primaryStartLabel}
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
            />
          </div>

          {(deadlineCalc.rule.kind === 'dual_revocation' ||
            deadlineCalc.rule.kind === 'limitation_with_max') && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {deadlineCalc.rule.secondaryStartLabel}
              </label>
              <input
                type="date"
                value={originEventDate}
                onChange={(e) => setOriginEventDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
              />
            </div>
          )}
        </div>

        {deadlineCalc.rule.kind === 'guarantee' && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGuaranteeMode('statutory')}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border ${
                  guaranteeMode === 'statutory'
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                法定 6 个月
              </button>
              <button
                type="button"
                onClick={() => setGuaranteeMode('agreed')}
                className={`px-2.5 py-1.5 rounded-lg font-semibold border ${
                  guaranteeMode === 'agreed'
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                合同约定期间
              </button>
              {guaranteeMode === 'agreed' && (
                <span className="inline-flex items-center gap-1 ml-1">
                  <input
                    type="number"
                    min={1}
                    max={600}
                    step={1}
                    placeholder="月数"
                    value={agreedGuaranteeMonths}
                    onChange={(e) => setAgreedGuaranteeMonths(e.target.value)}
                    className="w-20 px-2 py-1 rounded-lg border border-slate-300 bg-white text-sm font-semibold tabular-nums"
                  />
                  <span>个月</span>
                </span>
              )}
            </div>

            <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={principalDueClear}
                onChange={(e) => setPrincipalDueClear(e.target.checked)}
                className="rounded border-slate-300"
              />
              主债务履行期限已明确约定（或已填入宽限期届满日）
            </label>
          </div>
        )}

        {deadlineCalc.status !== 'ok' ? (
          <div
            className={`rounded-xl border p-4 text-xs sm:text-sm space-y-1.5 ${
              deadlineCalc.status === 'invalid'
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-amber-50/70 border-amber-300 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {deadlineCalc.status === 'invalid' ? '输入日期或参数有误，未输出届满日' : '待补充必要起算信息'}
            </div>
            <p>{deadlineCalc.errorMessage || deadlineCalc.incompleteReason}</p>
          </div>
        ) : (
          <div className="rounded-xl bg-rose-50/50 border border-rose-200 p-4 text-xs sm:text-sm space-y-2.5">
            {deadlineCalc.controllingLine && (
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-rose-800">
                    基础测算日期（未做节假日调整，需核实）
                    {deadlineCalc.lines.length > 1 ? ' · 取先届满线' : ''}
                  </div>
                  <strong className="text-rose-950 text-lg tabular-nums">
                    {deadlineCalc.controllingLine.baseEndDateCn}
                  </strong>
                  <span className="ml-2 text-xs text-slate-600 tabular-nums">
                    ({deadlineCalc.controllingLine.baseEndDateIso})
                  </span>
                </div>
                {deadlineCalc.controllingLine.diffDaysFromToday !== null && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums ${
                      deadlineCalc.controllingLine.diffDaysFromToday < 0
                        ? 'bg-rose-600 text-white'
                        : deadlineCalc.controllingLine.diffDaysFromToday <= 30
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-emerald-100 text-emerald-900'
                    }`}
                  >
                    {deadlineCalc.controllingLine.diffDaysFromToday < 0
                      ? `较今日已过 ${Math.abs(deadlineCalc.controllingLine.diffDaysFromToday)} 天`
                      : `距基础测算日尚余 ${deadlineCalc.controllingLine.diffDaysFromToday} 天`}
                  </span>
                )}
              </div>
            )}

            {deadlineCalc.lines.length > 1 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                {deadlineCalc.lines.map((line) => (
                  <div
                    key={line.id}
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      line.isControlling
                        ? 'bg-white border-rose-400 ring-1 ring-rose-200'
                        : 'bg-white/70 border-slate-200 text-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-semibold">
                      <span>{line.label}</span>
                      {line.isControlling && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                          先届满
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-bold text-slate-900 tabular-nums">
                      {line.baseEndDateCn}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{line.basis}</div>
                  </div>
                ))}
              </div>
            )}

            <div>
              • 期间法律性质：<strong>{deadlineCalc.rule.nature}</strong>
            </div>
            <div className="text-slate-800">
              <span className="font-bold text-rose-950">法定保权动作：</span>
              {deadlineCalc.rule.actionRequired}
            </div>
            <div className="text-xs text-slate-700 space-y-1 border-t border-rose-200/70 pt-2">
              <div className="font-semibold text-slate-800">
                法律依据：{deadlineCalc.legalBasis.join('；')}
              </div>
              {deadlineCalc.assumptions.map((a, i) => (
                <div key={i} className="text-slate-600">
                  · {a}
                </div>
              ))}
              {deadlineCalc.warnings.map((w, i) => (
                <div key={i} className="text-amber-900 bg-amber-50/90 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  ⚠ {w}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 工具4：民事逾期利息 / 买卖区间 / 借贷上限 / 判决迟延履行计算器 */}
      <div className={activeTool === 'all' || activeTool === 'interest' ? 'rounded-[14px] bg-surface border border-line p-5 sm:p-6 space-y-4' : 'hidden'}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Percent className="w-5 h-5 text-indigo-600" />
            <h3 className="font-bold text-slate-900 text-base">
              工具四：逾期利息、利率上限与迟延履行加倍债务利息测算器
            </h3>
          </div>
          <button
            onClick={() =>
              onJumpArticle(interestScenario === 'sale_unagreed' ? 628 : 680)
            }
            className="text-xs text-indigo-700 hover:underline font-semibold"
          >
            联动查阅 {interestScenario === 'sale_unagreed' ? '买卖合同第628条' : '借款合同第680条'} →
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          {(
            [
              'sale_unagreed',
              'civil_general',
              'loan_agreed',
              'loan_unagreed',
              'judgment_delay',
            ] as InterestScenario[]
          ).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => {
                setInterestScenario(sc);
                setCopiedPrayer(false);
              }}
              className={`px-2.5 py-1.5 rounded-xl font-semibold border transition ${
                interestScenario === sc
                  ? 'bg-slate-900 border-slate-900 text-amber-300'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {INTEREST_SCENARIO_META[sc].shortLabel}
            </button>
          ))}
        </div>

        <p className="text-xs text-slate-600">
          当前场景：<strong className="text-slate-900">{INTEREST_SCENARIO_META[interestScenario].title}</strong>
        </p>

        {interestScenario === 'sale_unagreed' && (
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="font-semibold text-slate-700">逾期发生时期：</span>
            <button
              type="button"
              onClick={() => setSalePeriod('post_2019_08_20')}
              className={`px-2.5 py-1 rounded-lg border font-medium ${
                salePeriod === 'post_2019_08_20'
                  ? 'bg-indigo-50 border-indigo-400 text-indigo-900'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              2019-08-20 及以后（1.3–1.5× LPR）
            </button>
            <button
              type="button"
              onClick={() => setSalePeriod('pre_2019_08_20')}
              className={`px-2.5 py-1 rounded-lg border font-medium ${
                salePeriod === 'pre_2019_08_20'
                  ? 'bg-amber-50 border-amber-400 text-amber-950'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              2019-08-20 以前（旧时期分段核实）
            </button>
          </div>
        )}

        {interestScenario === 'loan_unagreed' && (
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="font-semibold text-slate-700">计息阶段：</span>
            <button
              type="button"
              onClick={() => setLoanUnagreedStage('overdue_after_due')}
              className={`px-2.5 py-1 rounded-lg border font-medium ${
                loanUnagreedStage === 'overdue_after_due'
                  ? 'bg-indigo-50 border-indigo-400 text-indigo-900'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              逾期还款阶段（参照 1× LPR）
            </button>
            <button
              type="button"
              onClick={() => setLoanUnagreedStage('within_term_natural')}
              className={`px-2.5 py-1 rounded-lg border font-medium ${
                loanUnagreedStage === 'within_term_natural'
                  ? 'bg-indigo-50 border-indigo-400 text-indigo-900'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              自然人借期内无约定（视为无息 0%）
            </button>
            {loanUnagreedStage === 'overdue_after_due' && (
              <>
                <span className="font-semibold text-slate-700 ml-1">LPR 基准日口径：</span>
                <button
                  type="button"
                  onClick={() => setLoanUnagreedBenchmarkKind('overdue_date')}
                  className={`px-2.5 py-1 rounded-lg border font-medium ${
                    loanUnagreedBenchmarkKind === 'overdue_date'
                      ? 'bg-amber-50 border-amber-400 text-amber-950'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  逾期还款日（默认）
                </button>
                <button
                  type="button"
                  onClick={() => setLoanUnagreedBenchmarkKind('filing_date')}
                  className={`px-2.5 py-1 rounded-lg border font-medium ${
                    loanUnagreedBenchmarkKind === 'filing_date'
                      ? 'bg-amber-50 border-amber-400 text-amber-950'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  起诉/参照时点
                </button>
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {interestScenario === 'judgment_delay'
                ? '裁判主文未清偿执行基数（元）'
                : '欠款 / 借款本金（元）'}
            </label>
            <input
              type="number"
              min={0}
              value={principalYuan}
              onChange={(e) => setPrincipalYuan(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
            />
          </div>

          {(interestScenario === 'civil_general' || interestScenario === 'loan_agreed') && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {interestScenario === 'loan_agreed' ? '合同约定年利率（%）' : '手动年利率（%，可填 0）'}
              </label>
              <input
                type="number"
                min={0}
                step="0.05"
                placeholder="例如 10.00"
                value={agreedAnnualRate}
                onChange={(e) => setAgreedAnnualRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
              />
            </div>
          )}

          {(interestScenario === 'loan_agreed' ||
            (interestScenario === 'sale_unagreed' && salePeriod === 'post_2019_08_20') ||
            (interestScenario === 'loan_unagreed' && loanUnagreedStage === 'overdue_after_due')) && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                1年期 LPR 基准（%，不自动默认）
              </label>
              <input
                type="number"
                min={0}
                step="0.05"
                placeholder="请按公告填入，如 3.00"
                value={lprBaseRate}
                onChange={(e) => setLprBaseRate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
              />
            </div>
          )}

          {interestScenario !== 'judgment_delay' &&
            !(interestScenario === 'loan_unagreed' && loanUnagreedStage === 'within_term_natural') && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {interestScenario === 'loan_unagreed' && loanUnagreedBenchmarkKind === 'filing_date'
                    ? '起诉/参照时点（核对对应 1 年期 LPR）'
                    : INTEREST_SCENARIO_META[interestScenario].benchmarkPrompt}
                </label>
                <input
                  type="date"
                  value={lprBenchmarkDate}
                  onChange={(e) => setLprBenchmarkDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
                />
              </div>
            )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              {interestScenario === 'judgment_delay' ? '迟延履行起算日' : '计息起算日'}
            </label>
            <input
              type="date"
              value={intStartDate}
              onChange={(e) => setIntStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">暂计截止日</label>
            <input
              type="date"
              value={intEndDate}
              onChange={(e) => setIntEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold tabular-nums"
            />
          </div>
        </div>

        {interestScenario === 'judgment_delay' && (
          <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
            <label className="inline-flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={execBaseConfirmed}
                onChange={(e) => setExecBaseConfirmed(e.target.checked)}
                className="rounded border-slate-300"
              />
              我已逐项核对生效裁判主文，确认上方基数不含一般债务利息、诉讼费与保全费，且已扣减部分清偿
            </label>
            <input
              type="text"
              placeholder="可选：备注执行基数来源（如第(一)项判付货款本金扣减已执行款）"
              value={execBaseNote}
              onChange={(e) => setExecBaseNote(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
            />
          </div>
        )}

        {interestCalc.status !== 'ok' ? (
          <div
            className={`rounded-xl border p-4 text-xs sm:text-sm space-y-1.5 ${
              interestCalc.status === 'invalid'
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-amber-50/70 border-amber-300 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {interestCalc.status === 'invalid' ? '输入校验未通过（已禁止复制）' : '待补充必填参数'}
            </div>
            <p>{interestCalc.errorMessage || interestCalc.incompleteReason}</p>
            <div className="pt-1">
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-200 text-slate-500 text-xs font-semibold cursor-not-allowed"
              >
                <Copy className="w-3.5 h-3.5" /> 暂不可复制
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-indigo-50/45 border border-indigo-200 p-4 space-y-2.5 text-xs sm:text-sm">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span>
                • 适用利率 / 区间：<strong>{interestCalc.rate.label}</strong>
              </span>
              <span className="tabular-nums text-slate-700">
                计息天数：<strong>{interestCalc.days} 天</strong>
              </span>
            </div>

            {interestCalc.rate.kind === 'single' &&
              interestCalc.scenario === 'loan_agreed' &&
              interestCalc.rate.agreedAnnualRatePct !== undefined &&
              interestCalc.rate.capAnnualRatePct !== undefined && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                    <div className="text-slate-500">合同约定年利率</div>
                    <div className="font-bold text-slate-900 tabular-nums">
                      {interestCalc.rate.agreedAnnualRatePct}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                    <div className="text-slate-500">4倍 LPR 保护上限</div>
                    <div className="font-bold text-amber-800 tabular-nums">
                      {interestCalc.rate.capAnnualRatePct}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-white border border-indigo-300 px-3 py-2">
                    <div className="text-slate-500">实际取低测算利率</div>
                    <div className="font-bold text-indigo-950 tabular-nums">
                      {interestCalc.rate.annualRatePct}%
                    </div>
                  </div>
                </div>
              )}

            {interestCalc.rate.kind === 'range' ? (
              <div className="space-y-1 tabular-nums">
                <div className="text-indigo-950 font-bold">
                  • 测算利息区间（1.3× ～ 1.5× LPR）：{fmtYuan(interestCalc.interestLowYuan)} 元 ～{' '}
                  {fmtYuan(interestCalc.interestHighYuan)} 元
                </div>
                <div className="font-bold text-slate-950">
                  • 本息合计区间：{fmtYuan(interestCalc.totalLowYuan)} 元 ～{' '}
                  {fmtYuan(interestCalc.totalHighYuan)} 元
                </div>
              </div>
            ) : interestCalc.interestYuan !== undefined ? (
              <div className="space-y-1 tabular-nums">
                <div className="text-indigo-950 font-bold">
                  •{' '}
                  {interestCalc.scenario === 'judgment_delay'
                    ? '加倍部分债务利息'
                    : '测算利息'}
                  ：{fmtYuan(interestCalc.interestYuan)} 元
                </div>
                <div className="font-bold text-slate-950">
                  •{' '}
                  {interestCalc.scenario === 'judgment_delay'
                    ? '基数与加倍利息合计（不含一般债务利息）'
                    : '本息暂合计'}
                  ：<span className="text-base text-indigo-950 ml-1">{fmtYuan(interestCalc.totalYuan)} 元</span>
                </div>
              </div>
            ) : null}

            <div className="text-xs text-slate-600">{interestCalc.benchmarkDesc}</div>

            {interestCalc.warnings.length > 0 && (
              <div className="space-y-1">
                {interestCalc.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="text-xs text-amber-900 bg-amber-50/90 border border-amber-200 rounded-lg px-2.5 py-1.5"
                  >
                    ⚠ {w}
                  </div>
                ))}
              </div>
            )}

            <div className="text-[11px] text-slate-600 space-y-0.5">
              <div>依据：{interestCalc.legalBasis.join('；')}</div>
              {interestCalc.assumptions.map((a, i) => (
                <div key={i}>· {a}</div>
              ))}
            </div>

            <div className="pt-2 border-t border-indigo-200/70 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-700">
                  {interestCalc.copyKind === 'pleading_draft'
                    ? '参考诉请表述（请结合个案证据人工复核）：'
                    : '计算说明 / 法律备忘（非直接起诉状诉请）：'}
                </span>
                <button
                  type="button"
                  disabled={!interestCalc.canCopy}
                  onClick={async () => {
                    if (!interestCalc.canCopy) return;
                    const ok = await copyTextSafely(interestCalc.copyText);
                    if (ok) {
                      setCopiedPrayer(true);
                      setTimeout(() => setCopiedPrayer(false), 1800);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-amber-300 text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {copiedPrayer ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> {interestCalc.copyLabel}
                    </>
                  )}
                </button>
              </div>
              <pre className="text-xs text-slate-700 bg-white rounded-lg p-2.5 border border-indigo-100 leading-relaxed whitespace-pre-wrap font-sans">
                {interestCalc.copyText}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* 工具5：客户立案必问 — 财产案件诉讼受理费 & 保全费速算器 */}
      <div className={activeTool === 'all' || activeTool === 'court_fee' ? 'rounded-[14px] bg-surface border border-line p-5 sm:p-6 space-y-4' : 'hidden'}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Gavel className="w-5 h-5 text-slate-800" />
            <h3 className="font-bold text-slate-900 text-base">
              工具五：民事财产案件诉讼受理费 & 财产保全费速算器（《诉讼费用交纳办法》累进标准）
            </h3>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3 text-xs">
          <div className="flex-1">
            <label className="block font-semibold text-slate-700 mb-1">
              诉讼请求标的额 / 申请保全金额（元）
            </label>
            <input
              type="number"
              value={claimAmountYuan}
              onChange={(e) => setClaimAmountYuan(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-semibold"
            />
          </div>
          <label className="inline-flex items-center gap-2 px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={halfFeeMode}
              onChange={(e) => setHalfFeeMode(e.target.checked)}
              className="rounded border-slate-300"
            />
            适用简易程序 / 调解结案 / 撤诉（受理费减半 50%）
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs sm:text-sm">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
            <div className="text-xs text-slate-500">
              一审案件受理费{halfFeeMode ? '（已减半）' : '（普通程序全额）'}
            </div>
            <div className="text-lg font-extrabold text-slate-900 mt-1">
              {courtFeeCalc.finalAcceptFee.toLocaleString()} 元
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/60 border border-amber-200 p-3.5">
            <div className="text-xs text-amber-900">申请财产保全费（法定 5,000 元封顶）</div>
            <div className="text-lg font-extrabold text-amber-950 mt-1">
              {courtFeeCalc.preserveFee.toLocaleString()} 元
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3.5">
            <div className="text-xs text-emerald-900">原告立案预交法院费合计</div>
            <div className="text-lg font-extrabold text-emerald-950 mt-1">
              {courtFeeCalc.totalUpfront.toLocaleString()} 元
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
