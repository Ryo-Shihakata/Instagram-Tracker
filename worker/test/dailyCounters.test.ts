import { describe, expect, it } from 'vitest';
import { pacificDay, sumCounters, type CounterRow } from '../src/lib/dailyCounters';

const row = (collected_at: string, reach: number, views: number, follows_gained = 0): CounterRow => ({
  collected_at,
  reach,
  views,
  follows_gained,
  follows_lost: 0,
  accounts_engaged: null,
  total_interactions: null,
});

describe('pacificDay', () => {
  it('冬は 08:00Z、夏は 07:00Z に日付が変わる', () => {
    const d = (iso: string) => pacificDay(Date.parse(iso));
    expect(d('2026-12-16T08:00:00Z') - d('2026-12-16T07:59:59Z')).toBe(1);
    expect(d('2026-07-15T07:00:00Z') - d('2026-07-15T06:59:59Z')).toBe(1);
    expect(d('2026-07-15T08:00:00Z') - d('2026-07-15T07:00:00Z')).toBe(0);
  });
  it('夏時間の切り替え(2026-03-08 / 2026-11-01)', () => {
    const d = (iso: string) => pacificDay(Date.parse(iso));
    expect(d('2026-03-08T08:00:00Z') - d('2026-03-08T07:59:59Z')).toBe(1);
    expect(d('2026-03-09T07:00:00Z') - d('2026-03-09T06:59:59Z')).toBe(1);
    expect(d('2026-11-01T07:00:00Z') - d('2026-11-01T06:59:59Z')).toBe(1);
    expect(d('2026-11-02T08:00:00Z') - d('2026-11-02T07:59:59Z')).toBe(1);
  });
});

describe('sumCounters', () => {
  // JST 2026-12-17 = [12-16T15:00Z, 12-17T15:00Z)。値は本番の実測
  const rows = [
    row('2026-12-16T08:47:00Z', 414, 917),
    row('2026-12-16T14:48:00Z', 539, 1174),
    row('2026-12-16T15:46:00Z', 556, 1205),
    row('2026-12-16T17:46:00Z', 573, 1248, 1),
    row('2026-12-17T07:48:00Z', 625, 1353, 1),
    row('2026-12-17T08:47:00Z', 294, 534),
    row('2026-12-17T14:46:00Z', 617, 1244),
  ];
  it('0 に戻る前の増分と、戻ったあとの値を足す', () => {
    const t = sumCounters(rows, '2026-12-16T15:00:00.000Z');
    expect(t.reach).toBe(625 - 539 + 617);
    expect(t.views).toBe(1353 - 1174 + 1244);
    expect(t.follows_gained).toBe(1);
    expect(t.accounts_engaged).toBe(0);
  });
  it('戻ったあとの値が前日より大きくても、日付の変わり目で戻ったとみなす', () => {
    const t = sumCounters([row('2026-12-08T07:47:00Z', 100, 200), row('2026-12-08T08:47:00Z', 900, 1500)], '2026-12-08T08:00:00Z');
    expect(t.views).toBe(1500);
  });
  it('夏時間の終わりに Meta が1時間早く戻っても、二重に数えない', () => {
    const t = sumCounters(
      [
        row('2026-11-02T06:47:00Z', 80, 300),
        row('2026-11-02T07:48:00Z', 5, 10),
        row('2026-11-02T08:47:00Z', 9, 25),
        row('2026-11-02T14:47:00Z', 40, 120),
      ],
      '2026-11-02T07:00:00Z'
    );
    expect(t.views).toBe(120);
    expect(t.reach).toBe(40);
  });
  it('取れなかった値(null)は飛ばし、次に取れた値で続ける', () => {
    const blank = { ...row('2026-12-16T12:00:00Z', 0, 0), reach: null, views: null };
    const t = sumCounters([row('2026-12-16T09:00:00Z', 10, 20), blank, row('2026-12-16T13:00:00Z', 30, 50)], '2026-12-16T10:00:00Z');
    expect(t.reach).toBe(20);
    expect(t.views).toBe(30);
  });
});
