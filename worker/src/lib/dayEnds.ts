/**
 * 「1 日の最後の行」だけを、索引を飛び飛びにたどって読む。
 *
 * D1 は読んだ行数で数える(無料プランは 1 日 500 万行を、同じアカウントの全アプリで分け合う)。
 * 毎時の収集を期間ぶん全部読んでから間引くと、返す行の 24 倍を読むことになる。
 * 新しい方から「その日の 0 時より前で最後の行」を順に探すので、1 日あたり数行で済む。
 */
const DAY_START = {
  utc: 'substr(d.t, 1, 10)',
  jst: `strftime('%Y-%m-%dT%H:%M:%SZ', date(d.t, '+9 hours'), '-9 hours')`,
} as const;

interface Range {
  /** これ以降。省略で全期間 */
  from?: string | null;
  /** これ以前 */
  to?: string | null;
  /** これより前(to の代わり) */
  before?: string | null;
}

/**
 * CROSS JOIN は結合の順番を固定するため(外すと SQLite が表の方を外側に置き、行数の2乗を読む)。
 * cols は SQL にそのまま入る。呼び出し側の定数だけを渡すこと
 */
export function dayEndsStatement(
  db: D1Database,
  table: 'snapshots' | 'post_snapshots',
  id: number,
  cols: string,
  tz: keyof typeof DAY_START,
  range: Range = {},
  /** 数える行の条件(定数)。部分索引を使うとき */
  only = ''
): D1PreparedStatement {
  const key = table === 'snapshots' ? 'account_id' : 'post_id';
  const cond = only ? ` AND ${only}` : '';
  const upper = range.before ? '<' : '<=';
  return db
    .prepare(
      `WITH RECURSIVE d(t) AS (
         SELECT MAX(collected_at) FROM ${table} WHERE ${key} = ?1 AND collected_at ${upper} ?3${cond}
         UNION ALL
         SELECT (SELECT MAX(collected_at) FROM ${table} WHERE ${key} = ?1 AND collected_at < ${DAY_START[tz]}${cond})
         FROM d WHERE d.t >= ?2
       )
       SELECT ${cols} FROM d CROSS JOIN ${table} s ON s.${key} = ?1 AND s.collected_at = d.t
       WHERE d.t >= ?2 ORDER BY s.collected_at ASC`
    )
    .bind(id, range.from ?? '', range.before ?? range.to ?? '9999');
}

/** batch の結果から i 番目の行を取り出す */
export const rowsOf = <T>(res: D1Result[], i: number): T[] => (res[i]?.results ?? []) as T[];
