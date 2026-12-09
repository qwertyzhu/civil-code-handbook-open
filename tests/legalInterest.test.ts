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
});
