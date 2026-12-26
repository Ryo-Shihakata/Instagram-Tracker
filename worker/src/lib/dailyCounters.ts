/**
 * Instagram の日次カウンター(reach / views / follows_* など)を JST 暦日に割り当てる。
 *
 * snapshots に入るのは「Meta の1日が始まってからの累計」で、太平洋時間の 0:00
 * (= JST 16:00/17:00)に 0 へ戻る。JST 日の最後の値をその日の値とみなすと、
 * JST 0:00〜17:00 の分が丸ごと落ちる(2026-12-23 に発見。1か月間、新規フォローが常に 0 だった)。
 * そこで直前の snapshot との差(戻った直後はその値そのもの)を足していく。
 *
 * reach のような人数の指標は、Meta の1日をまたいだ同じ人を2回数えることがある(日ごとの和と同じ扱い)。
 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const COUNTER_KEYS = [
  'reach',
  'views',
  'follows_gained',
  'follows_lost',
  'accounts_engaged',
  'total_interactions',
] as const;
export type CounterKey = (typeof COUNTER_KEYS)[number];
export type CounterTotals = Record<CounterKey, number>;
export type CounterRow = { collected_at: string } & Record<CounterKey, number | null>;

/** 期間の前に、カウンターの途中経過を知るために読む幅(Meta の1日より少し長く)。 */
export const COUNTER_LOOKBACK_MS = 25 * HOUR_MS;

/** その年の month(0始まり)の n 回目の日曜の UTC 0:00。 */
function nthSunday(year: number, month: number, n: number): number {
  const first = Date.UTC(year, month, 1);
  return first + (((7 - new Date(first).getUTCDay()) % 7) + (n - 1) * 7) * DAY_MS;
}

/** 太平洋時間の暦日の通し番号。行数が多いので Intl を使わず米国の夏時間の規則で計算する。 */
export function pacificDay(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const dstStart = nthSunday(year, 2, 2) + 10 * HOUR_MS; // 3月第2日曜 2:00 PST
  const dstEnd = nthSunday(year, 10, 1) + 9 * HOUR_MS; // 11月第1日曜 2:00 PDT
  const offset = ms >= dstStart && ms < dstEnd ? 7 : 8;
  return Math.floor((ms - offset * HOUR_MS) / DAY_MS);
}

/**
 * rows(昇順。期間の前の COUNTER_LOOKBACK_MS 分を含む)のうち、fromIso 以降に増えた分の合計。
 *
 * 0 に戻ったかどうかは太平洋時間の日付で判断する。ただし夏時間の切り替え直後は Meta の側が
 * 数日ずれる(2026-11-02・03 は1時間早く戻った)ので、その時間帯に views が減ったときも
 * 戻ったとみなし、直後の日付の変わり目では二重に数えない。
 */
export function sumCounters(rows: CounterRow[], fromIso: string): CounterTotals {
  const totals = Object.fromEntries(COUNTER_KEYS.map((k) => [k, 0])) as CounterTotals;
  const fromMs = Date.parse(fromIso);
  let prev: Partial<Record<CounterKey, number>> = {};
  let prevDay: number | null = null;
  let lastResetMs = -Infinity;

  for (const row of rows) {
    const ms = Date.parse(row.collected_at);
    if (!Number.isFinite(ms)) continue;
    const day = pacificDay(ms);
    const hour = new Date(ms).getUTCHours();
    const dropped = row.views !== null && prev.views !== undefined && row.views < prev.views;
    const dayChanged = prevDay !== null && day !== prevDay;
    if ((dayChanged && ms - lastResetMs > 3 * HOUR_MS) || (dropped && hour >= 7 && hour < 10)) {
      prev = {};
      lastResetMs = ms;
    }
    for (const key of COUNTER_KEYS) {
      const value = row[key];
      if (value === null) continue;
      if (ms >= fromMs) totals[key] += value - (prev[key] ?? 0);
      prev[key] = value;
    }
    prevDay = day;
  }
  // 訂正で値が減ることがあり、期間の切れ目ではその分だけ負になりうる
  for (const key of COUNTER_KEYS) totals[key] = Math.max(0, totals[key]);
  return totals;
}
