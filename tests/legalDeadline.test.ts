import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  addCalendarMonths,
  calculateLegalDeadline,
  parseIsoDate,
} from '../src/lib/legalDeadline';

describe('legalDeadline pure calendar math (fix-plan #1)', () => {
  it('truncates month-end dates per Civil Code Art. 202 without JS Date overflow', () => {
    const start = parseIsoDate('2025-08-31')!;
    expect(addCalendarMonths(start, 6)).toEqual({ year: 2026, month: 2, day: 28 });

    const leap = parseIsoDate('2024-02-29')!;
    expect(addCalendarMonths(leap, 12)).toEqual({ year: 2025, month: 2, day: 28 });
    expect(addCalendarMonths(leap, 48)).toEqual({ year: 2028, month: 2, day: 29 });
  });

  it('adds days strictly in whole UTC calendar days', () => {
    const start = parseIsoDate('2025-01-01')!;
    expect(addCalendarDays(start, 90)).toEqual({ year: 2025, month: 4, day: 1 });
  });

  it('rejects impossible calendar dates', () => {
    expect(parseIsoDate('2025-02-29')).toBeNull();
    expect(parseIsoDate('2025-04-31')).toBeNull();
    expect(parseIsoDate('2025-13-01')).toBeNull();
    expect(parseIsoDate('not-a-date')).toBeNull();
  });

  it('computes dual-line revocation period and picks the earlier controlling line', () => {
    // 行为 2020-01-01，知悉 2024-12-01 -> 一年线 2025-12-01，五年线 2025-01-01，先届满取 2025-01-01
    const res = calculateLegalDeadline({
      ruleId: 'revoke-fraud-unfair-1y',
      originEventDate: '2020-01-01',
      primaryStartDate: '2024-12-01',
      todayIso: '2024-12-15',
    });
    expect(res.status).toBe('ok');
    expect(res.lines).toHaveLength(2);
    expect(res.lines[0].baseEndDateIso).toBe('2025-12-01');
    expect(res.lines[1].baseEndDateIso).toBe('2025-01-01');
    expect(res.controllingLine?.id).toBe('max');
    expect(res.controllingLine?.baseEndDateIso).toBe('2025-01-01');
    expect(res.controllingLine?.diffDaysFromToday).toBe(17);
  });

  it('applies Art. 152 5-year cap to major misunderstanding (90-day rule) as well', () => {
    const res = calculateLegalDeadline({
      ruleId: 'revoke-misunderstanding-90d',
      originEventDate: '2020-03-01',
      primaryStartDate: '2025-02-15',
      todayIso: '2025-02-20',
    });
    expect(res.status).toBe('ok');
    expect(res.lines[0].baseEndDateIso).toBe('2025-05-16'); // 90 days
    expect(res.lines[1].baseEndDateIso).toBe('2025-03-01'); // 5-year max
    expect(res.controllingLine?.baseEndDateIso).toBe('2025-03-01');
  });

  it('returns incomplete when required originEventDate is missing for revocation', () => {
    const res = calculateLegalDeadline({
      ruleId: 'revoke-fraud-unfair-1y',
      primaryStartDate: '2025-01-10',
      originEventDate: '',
    });
    expect(res.status).toBe('incomplete');
    expect(res.controllingLine).toBeNull();
  });

  it('rejects inverted dates where discovery precedes act date', () => {
    const res = calculateLegalDeadline({
      ruleId: 'creditor-revoke-1y',
      originEventDate: '2025-06-01',
      primaryStartDate: '2025-05-01',
    });
    expect(res.status).toBe('invalid');
    expect(res.controllingLine).toBeNull();
    expect(res.errorMessage).toContain('倒置');
  });

  it('requires grace-period verification when guarantee principal due date is unclear', () => {
    const res = calculateLegalDeadline({
      ruleId: 'guarantee-general-6m',
      primaryStartDate: '2025-08-31',
      principalDueClear: false,
    });
    expect(res.status).toBe('incomplete');
    expect(res.controllingLine).toBeNull();
    expect(res.incompleteReason).toContain('宽限期');
  });

  it('supports statutory 6m guarantee month-end truncation and does not blindly roll weekends', () => {
    // 2026-02-28 is a Saturday — must stay 2026-02-28 with Art. 203 verify warning
    const res = calculateLegalDeadline({
      ruleId: 'guarantee-general-6m',
      primaryStartDate: '2025-08-31',
      guaranteeMode: 'statutory',
      principalDueClear: true,
      todayIso: '2026-02-20',
    });
    expect(res.status).toBe('ok');
    expect(res.controllingLine?.baseEndDateIso).toBe('2026-02-28');
    expect(res.legalBasis.length).toBeGreaterThan(0);
    expect(res.assumptions.some((a) => a.includes('月末截断'))).toBe(true);
  });

  it('supports agreed guarantee period in custom months and validates invalid inputs', () => {
    const ok = calculateLegalDeadline({
      ruleId: 'guarantee-joint-6m',
      primaryStartDate: '2025-01-31',
      guaranteeMode: 'agreed',
      agreedGuaranteeMonths: '24',
      principalDueClear: true,
    });
    expect(ok.status).toBe('ok');
    expect(ok.controllingLine?.baseEndDateIso).toBe('2027-01-31');

    const bad = calculateLegalDeadline({
      ruleId: 'guarantee-joint-6m',
      primaryStartDate: '2025-01-31',
      guaranteeMode: 'agreed',
      agreedGuaranteeMonths: '0',
      principalDueClear: true,
    });
    expect(bad.status).toBe('invalid');
    expect(bad.controllingLine).toBeNull();
  });
});
