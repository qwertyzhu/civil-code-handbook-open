import { describe, expect, it } from 'vitest';
import { calculateLegalInterest } from '../src/lib/legalInterest';

describe('legalInterest pure calculator (fix-plan #4)', () => {
  it('displays 1.3x–1.5x LPR range for unagreed sale overdue interest', () => {
    const res = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'post_2019_08_20',
      principalYuan: '100000',
      lprRatePct: '3',
      lprBenchmarkDate: '2026-01-01',
      startDate: '2026-01-01',
      endDate: '2027-01-01',
    });
    expect(res.status).toBe('ok');
    expect(res.rate.kind).toBe('range');
    expect(res.rate.lowAnnualRatePct).toBe(3.9);
    expect(res.rate.highAnnualRatePct).toBe(4.5);
    expect(res.interestLowYuan).toBe(3900);
    expect(res.interestHighYuan).toBe(4500);
    expect(res.copyKind).toBe('memo_only');
    expect(res.copyText).toContain('3.9%');
    expect(res.copyText).toContain('4.5%');
  });

  it('does NOT silently turn LPR 0 into 3%', () => {
    const res = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'post_2019_08_20',
      principalYuan: '500000',
      lprRatePct: '0',
      lprBenchmarkDate: '2026-01-01',
      startDate: '2026-01-01',
      endDate: '2026-07-01',
    });
    expect(res.status).toBe('ok');
    expect(res.rate.lowAnnualRatePct).toBe(0);
    expect(res.rate.highAnnualRatePct).toBe(0);
    expect(res.interestLowYuan).toBe(0);
    expect(res.interestHighYuan).toBe(0);
  });

  it('requires explicit LPR instead of defaulting when empty', () => {
    const res = calculateLegalInterest({
      scenario: 'sale_unagreed',
      principalYuan: '500000',
      lprRatePct: '',
      startDate: '2026-01-01',
      endDate: '2026-06-01',
    });
    expect(res.status).toBe('incomplete');
    expect(res.canCopy).toBe(false);
  });

  it('separates agreed rate from 4x LPR cap and blocks 12% prayer when unagreed', () => {
    // 成立时 LPR 3% -> 上限 12%，约定 8% -> 执行 8%
    const under = calculateLegalInterest({
      scenario: 'loan_agreed',
      principalYuan: '100000',
      lprRatePct: '3',
      lprBenchmarkDate: '2025-05-01',
      agreedAnnualRatePct: '8',
      startDate: '2025-05-01',
      endDate: '2026-05-01',
    });
    expect(under.status).toBe('ok');
    expect(under.rate.capAnnualRatePct).toBe(12);
    expect(under.rate.agreedAnnualRatePct).toBe(8);
    expect(under.rate.annualRatePct).toBe(8);
    expect(under.rate.isCapped).toBe(false);
    expect(under.copyKind).toBe('pleading_draft');

    // 约定 18% 超出 12% 上限 -> 截断至 12%
    const over = calculateLegalInterest({
      scenario: 'loan_agreed',
      principalYuan: '100000',
      lprRatePct: '3',
      lprBenchmarkDate: '2025-05-01',
      agreedAnnualRatePct: '18',
      startDate: '2025-05-01',
      endDate: '2026-05-01',
    });
    expect(over.rate.isCapped).toBe(true);
    expect(over.rate.annualRatePct).toBe(12);
    expect(over.interestYuan).toBe(12000);

    // 未填约定利率时不得自动生成 12% 诉请
    const missingAgreed = calculateLegalInterest({
      scenario: 'loan_agreed',
      principalYuan: '100000',
      lprRatePct: '3',
      lprBenchmarkDate: '2025-05-01',
      agreedAnnualRatePct: '',
      startDate: '2025-05-01',
      endDate: '2026-05-01',
    });
    expect(missingAgreed.status).toBe('incomplete');
    expect(missingAgreed.canCopy).toBe(false);

    // 借贷未约定逾期：按 1x LPR = 3% 试算说明，绝不按 12%
    const unagreedOverdue = calculateLegalInterest({
      scenario: 'loan_unagreed',
      loanUnagreedStage: 'overdue_after_due',
      principalYuan: '100000',
      lprRatePct: '3',
      lprBenchmarkDate: '2025-05-01',
      startDate: '2025-05-01',
      endDate: '2026-05-01',
    });
    expect(unagreedOverdue.status).toBe('ok');
    expect(unagreedOverdue.rate.annualRatePct).toBe(3);
    expect(unagreedOverdue.interestYuan).toBe(3000);
    expect(unagreedOverdue.copyKind).toBe('memo_only');
    expect(unagreedOverdue.copyText).toContain('不得直接按 4 倍上限主张');
  });

  it('rejects inverted dates and forbids copying', () => {
    const res = calculateLegalInterest({
      scenario: 'civil_general',
      principalYuan: '100000',
      agreedAnnualRatePct: '5',
      startDate: '2026-06-01',
      endDate: '2026-05-01',
    });
    expect(res.status).toBe('invalid');
    expect(res.canCopy).toBe(false);
    expect(res.copyText).toBe('');
  });

  it('rejects negative principal or non-finite rate', () => {
    const neg = calculateLegalInterest({
      scenario: 'civil_general',
      principalYuan: '-100',
      agreedAnnualRatePct: '5',
      startDate: '2026-01-01',
      endDate: '2026-02-01',
    });
    expect(neg.status).toBe('invalid');
    expect(neg.canCopy).toBe(false);

    const nanRate = calculateLegalInterest({
      scenario: 'civil_general',
      principalYuan: '1000',
      agreedAnnualRatePct: 'abc',
      startDate: '2026-01-01',
      endDate: '2026-02-01',
    });
    expect(nanRate.status).toBe('invalid');
    expect(nanRate.canCopy).toBe(false);
  });

  it('handles pre-2019-08-20 sale period without forcing LPR', () => {
    const res = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'pre_2019_08_20',
      principalYuan: '200000',
      startDate: '2018-01-01',
      endDate: '2019-06-01',
    });
    expect(res.status).toBe('ok');
    expect(res.rate.kind).toBe('zero_or_verify');
    expect(res.copyKind).toBe('memo_only');
  });

  it('blocks contradictory sale_unagreed period selections (e.g. 2018-08-01 with post_2019_08_20)', () => {
    const conflictBench = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'post_2019_08_20',
      principalYuan: '100000',
      lprRatePct: '3',
      lprBenchmarkDate: '2018-08-01',
      startDate: '2020-01-01',
      endDate: '2021-01-01',
    });
    expect(conflictBench.status).toBe('invalid');
    expect(conflictBench.canCopy).toBe(false);
    expect(conflictBench.copyText).toBe('');
    expect(conflictBench.errorMessage).toContain('矛盾');

    const conflictStart = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'post_2019_08_20',
      principalYuan: '100000',
      lprRatePct: '3',
      startDate: '2018-08-01',
      endDate: '2020-01-01',
    });
    expect(conflictStart.status).toBe('invalid');
    expect(conflictStart.canCopy).toBe(false);

    const reverseConflict = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'pre_2019_08_20',
      principalYuan: '100000',
      startDate: '2021-01-01',
      endDate: '2022-01-01',
    });
    expect(reverseConflict.status).toBe('invalid');
    expect(reverseConflict.canCopy).toBe(false);

    const crossPeriod = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'pre_2019_08_20',
      principalYuan: '100000',
      startDate: '2018-08-01',
      endDate: '2020-12-31',
    });
    expect(crossPeriod.status).toBe('ok');
    expect(crossPeriod.rate.kind).toBe('zero_or_verify');
    expect(crossPeriod.copyKind).toBe('memo_only');
    expect(crossPeriod.copyText).toContain('分段');
  });

  it('refuses definite 4x LPR pleading draft for pre-2020-08-20 private loans (Art. 31 transitional rule)', () => {
    const oldLoan = calculateLegalInterest({
      scenario: 'loan_agreed',
      principalYuan: '100000',
      lprBenchmarkDate: '2018-08-01',
      agreedAnnualRatePct: '15',
      lprRatePct: '3',
      startDate: '2018-08-01',
      endDate: '2021-08-01',
    });
    expect(oldLoan.status).toBe('ok');
    expect(oldLoan.rate.kind).toBe('zero_or_verify');
    expect(oldLoan.copyKind).toBe('memo_only');
    expect(oldLoan.interestYuan).toBeUndefined();
    expect(oldLoan.copyText).toContain('第31条');
    expect(oldLoan.copyText).toContain('一审');

    const dateConflictLoan = calculateLegalInterest({
      scenario: 'loan_agreed',
      principalYuan: '100000',
      lprBenchmarkDate: '2021-01-01',
      agreedAnnualRatePct: '10',
      lprRatePct: '3.85',
      startDate: '2019-05-01',
      endDate: '2022-01-01',
    });
    expect(dateConflictLoan.status).toBe('invalid');
    expect(dateConflictLoan.canCopy).toBe(false);

    const oldUnagreedLoan = calculateLegalInterest({
      scenario: 'loan_unagreed',
      loanUnagreedStage: 'overdue_after_due',
      principalYuan: '100000',
      lprBenchmarkDate: '2019-06-01',
      lprRatePct: '3',
      startDate: '2019-06-01',
      endDate: '2021-06-01',
    });
    expect(oldUnagreedLoan.status).toBe('ok');
    expect(oldUnagreedLoan.rate.kind).toBe('zero_or_verify');
    expect(oldUnagreedLoan.copyKind).toBe('memo_only');
    expect(oldUnagreedLoan.interestYuan).toBeUndefined();
  });

  it('calculates judgment delay double interest separately with explicit base warning', () => {
    const res = calculateLegalInterest({
      scenario: 'judgment_delay',
      principalYuan: '100000',
      startDate: '2026-01-01',
      endDate: '2026-03-02', // 60 days
      execBaseConfirmed: false,
    });
    expect(res.status).toBe('ok');
    expect(res.days).toBe(60);
    expect(res.interestYuan).toBe(1050); // 100000 * 0.000175 * 60
    expect(res.warnings.some((w) => w.includes('原本金并非永远等于'))).toBe(true);
    expect(res.copyKind).toBe('memo_only');
  });

  it('rejects same-era inverted startDate vs benchmarkDate for loan_agreed, sale_unagreed, and overdue_date loan_unagreed', () => {
    // 复审实测样例：10,000元、3% LPR、约定 15%、计息 2024-01-01~2024-12-31、成立日 2024-07-01
    const invertedLoan = calculateLegalInterest({
      scenario: 'loan_agreed',
      principalYuan: '10000',
      lprRatePct: '3',
      agreedAnnualRatePct: '15',
      lprBenchmarkDate: '2024-07-01',
      startDate: '2024-01-01',
      endDate: '2024-12-31',
    });
    expect(invertedLoan.status).toBe('invalid');
    expect(invertedLoan.canCopy).toBe(false);
    expect(invertedLoan.copyKind).toBe('memo_only');
    expect(invertedLoan.interestYuan).toBeUndefined();
    expect(invertedLoan.errorMessage).toContain('早于合同成立日');

    // 买卖合同同周期逆序：违约日 2024-07-01 晚于计息起算日 2024-01-01
    const invertedSale = calculateLegalInterest({
      scenario: 'sale_unagreed',
      salePeriod: 'post_2019_08_20',
      principalYuan: '10000',
      lprRatePct: '3',
      lprBenchmarkDate: '2024-07-01',
      startDate: '2024-01-01',
      endDate: '2024-12-31',
    });
    expect(invertedSale.status).toBe('invalid');
    expect(invertedSale.canCopy).toBe(false);
    expect(invertedSale.interestLowYuan).toBeUndefined();
    expect(invertedSale.errorMessage).toContain('早于违约行为发生日');

    // 借贷未约定：默认「逾期还款基准日」口径拦截逆序
    const invertedUnagreed = calculateLegalInterest({
      scenario: 'loan_unagreed',
      loanUnagreedStage: 'overdue_after_due',
      principalYuan: '10000',
      lprRatePct: '3',
      lprBenchmarkDate: '2024-07-01',
      startDate: '2024-01-01',
      endDate: '2024-12-31',
    });
    expect(invertedUnagreed.status).toBe('invalid');
    expect(invertedUnagreed.canCopy).toBe(false);
    expect(invertedUnagreed.errorMessage).toContain('起诉/参照时点');

    // 借贷未约定：切换为「起诉/参照时点」口径时允许起诉日晚于逾期起算日（如 1 月逾期、7 月起诉）
    const filingDateUnagreed = calculateLegalInterest({
      scenario: 'loan_unagreed',
      loanUnagreedStage: 'overdue_after_due',
      loanUnagreedBenchmarkKind: 'filing_date',
      principalYuan: '10000',
      lprRatePct: '3',
      lprBenchmarkDate: '2024-07-01',
      startDate: '2024-01-01',
      endDate: '2024-12-31',
    });
    expect(filingDateUnagreed.status).toBe('ok');
    expect(filingDateUnagreed.copyKind).toBe('memo_only');
    expect(filingDateUnagreed.warnings.some((w) => w.includes('起诉/参照时点'))).toBe(true);
  });
});
