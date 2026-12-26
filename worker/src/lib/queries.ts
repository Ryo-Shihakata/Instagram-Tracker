/**
 * 読取系(GET /api/series, /api/posts, /api/events)とダッシュボード(dashboard.ts)が
 * 共有する SELECT クエリ群。書込は lib/accounts.ts, lib/events.ts 側に分離してある。
 */
import type { AccountRow } from './accounts';
import { dayEndsStatement, rowsOf } from './dayEnds';

export interface SeriesPoint {
  collected_at: string;
  followers: number;
}

export interface AccountSeries {
  account_id: number;
  platform_id: string;
  handle: string;
  display_name: string | null;
  points: SeriesPoint[];
}

export async function getSeriesForAccounts(
  db: D1Database,
  accountIds: number[],
  from: string | null,
  to: string | null
): Promise<AccountSeries[]> {
  const result: AccountSeries[] = [];
  for (const id of accountIds) {
    const account = await db
      .prepare(`SELECT id, platform_id, handle, display_name FROM accounts WHERE id = ?`)
      .bind(id)
      .first<Pick<AccountRow, 'id' | 'platform_id' | 'handle' | 'display_name'>>();
    if (!account) continue;

    let query = `SELECT collected_at, followers FROM snapshots WHERE account_id = ?`;
    const binds: unknown[] = [id];
    if (from) {
      query += ` AND collected_at >= ?`;
      binds.push(from);
    }
    if (to) {
      query += ` AND collected_at <= ?`;
      binds.push(to);
    }
    query += ` ORDER BY collected_at ASC`;

    const { results } = await db.prepare(query).bind(...binds).all<SeriesPoint>();
    result.push({
      account_id: account.id,
      platform_id: account.platform_id,
      handle: account.handle,
      display_name: account.display_name,
      points: results ?? [],
    });
  }
  return result;
}

/** 投稿の指標列(post_snapshots)。managed 以外・取得できない形式では NULL。 */
export const POST_METRIC_COLUMNS = [
  'likes',
  'comments',
  'views',
  'reach',
  'impressions',
  'saved',
  'shares',
  'follows',
  'profile_visits',
  'total_interactions',
  'avg_watch_time_ms',
  'total_watch_time_ms',
] as const;
export type PostMetricColumn = (typeof POST_METRIC_COLUMNS)[number];

export type LatestPostMetrics = { collected_at: string; insights_at: string | null } & Record<
  PostMetricColumn,
  number | null
>;

export interface PostWithLatest {
  id: number;
  external_id: string;
  url: string | null;
  posted_at: string | null;
  media_type: string | null;
  caption_head: string | null;
  caption_full: string | null;
  theme: string | null;
  has_thumbnail: boolean; // thumbnail_url を持つか(URL 自体はプロキシ経由なのでクライアントに渡さない)
  latest: LatestPostMetrics | null;
}

/** insights 系の列(Graph API の media insights でまとめて入る)。 */
const INSIGHT_COLUMNS: readonly PostMetricColumn[] = [
  'views',
  'reach',
  'impressions',
  'saved',
  'shares',
  'follows',
  'profile_visits',
  'total_interactions',
  'avg_watch_time_ms',
  'total_watch_time_ms',
];

/**
 * 投稿一覧と、各投稿の最新指標。
 *
 * 毎時の graph-only 収集は直近の投稿にしか insights を取りに行かないので、古い投稿の
 * 「最新の行」は likes/comments だけで reach などが NULL になる。insights 系の列は
 * 「reach が入っている最後の行」から取る(部分インデックス idx_ps_insights で1回の探索)。
 * likes/comments は最新の行から取る。
 *
 * 以前は対象投稿の post_snapshots を全行読んでいた(管理アカウントで約7万行)。
 */
export async function getPostsWithLatest(
  db: D1Database,
  accountId: number,
  limit: number
): Promise<PostWithLatest[]> {
  const cols = POST_METRIC_COLUMNS.map((c) => `l.${c} AS l_${c}, i.${c} AS i_${c}`).join(', ');
  const { results } = await db
    .prepare(
      `SELECT p.id, p.external_id, p.url, p.posted_at, p.media_type, p.caption_head, p.caption_full,
              p.theme, p.thumbnail_url, l.collected_at AS l_at, i.collected_at AS i_at, ${cols}
       FROM posts p
       LEFT JOIN post_snapshots l ON l.post_id = p.id
         AND l.collected_at = (SELECT MAX(collected_at) FROM post_snapshots WHERE post_id = p.id)
       LEFT JOIN post_snapshots i ON i.post_id = p.id
         AND i.collected_at = (SELECT MAX(collected_at) FROM post_snapshots
                               WHERE post_id = p.id AND reach IS NOT NULL)
       WHERE p.account_id = ?
       ORDER BY p.posted_at DESC, p.id DESC LIMIT ?`
    )
    .bind(accountId, limit)
    .all<Record<string, unknown>>();

  return (results ?? []).map((r) => {
    const latest: LatestPostMetrics | null = r.l_at
      ? (Object.fromEntries([
          ['collected_at', r.l_at as string],
          ['insights_at', (r.i_at as string | null) ?? null],
          ...POST_METRIC_COLUMNS.map((c) => {
            const fromLatest = r[`l_${c}`] as number | null;
            const fromInsights = r[`i_${c}`] as number | null;
            // insights 系は最新行に値があればそれ(web 経路の動画 views など)、無ければ insights 行
            const v = INSIGHT_COLUMNS.includes(c) ? fromLatest ?? fromInsights : fromLatest;
            return [c, v ?? null];
          }),
        ]) as LatestPostMetrics)
      : null;
    return {
      id: r.id as number,
      external_id: r.external_id as string,
      url: (r.url as string | null) ?? null,
      posted_at: (r.posted_at as string | null) ?? null,
      media_type: (r.media_type as string | null) ?? null,
      caption_head: (r.caption_head as string | null) ?? null,
      caption_full: (r.caption_full as string | null) ?? null,
      theme: (r.theme as string | null) ?? null,
      has_thumbnail: !!r.thumbnail_url,
      latest,
    };
  });
}

export type PostSeriesPoint = { collected_at: string } & Record<PostMetricColumn, number | null>;

export interface PostSeries {
  post: { id: number; posted_at: string | null; media_type: string | null } | null;
  series: PostSeriesPoint[];
}

/** 投稿直後のこの時間は収集した行をそのまま返す(初速を見るため)。それ以降は日ごとに1点。 */
const SERIES_DETAIL_HOURS = 72;
const JST_OFFSET_MS = 9 * 3600 * 1000;

/** 投稿1件の行を、投稿から72時間は全部、それ以降は JST の日ごとの最後だけ読む(2文。昇順)。 */
export function thinnedStatements(db: D1Database, postId: number, postedAt: string | null, cols: string, only = ''): D1PreparedStatement[] {
  const base = postedAt ? Date.parse(postedAt) : NaN;
  // 投稿日が分からなければ全部を日ごとにする
  const until = Number.isFinite(base) ? new Date(base + SERIES_DETAIL_HOURS * 3600 * 1000).toISOString() : '';
  return [
    db.prepare(`SELECT ${cols} FROM post_snapshots s WHERE s.post_id = ? AND s.collected_at <= ? ORDER BY s.collected_at ASC`).bind(postId, until),
    dayEndsStatement(db, 'post_snapshots', postId, cols, 'jst', { from: until }, only),
  ];
}

/**
 * 投稿1件の指標の時系列。
 *
 * 管理アカウントは毎時収集しているので、数か月前の投稿だと数千行になる。投稿から
 * 72時間は全行、それ以降は JST の日ごとに1点(各列その日の最後の非 NULL 値)に間引く。
 */
export async function getPostSeries(db: D1Database, postId: number): Promise<PostSeries> {
  const post = await db
    .prepare(`SELECT id, posted_at, media_type FROM posts WHERE id = ?`)
    .bind(postId)
    .first<{ id: number; posted_at: string | null; media_type: string | null }>();
  if (!post) return { post: null, series: [] };

  // insights 系の列は最後の行に入っていないことがあるので、その日で最後に入っていた行も読んで重ねる
  const cols = ['collected_at', ...POST_METRIC_COLUMNS].map((c) => `s.${c}`).join(', ');
  const [, insights] = thinnedStatements(db, postId, post.posted_at, cols, 'reach IS NOT NULL');
  const res = await db.batch([...thinnedStatements(db, postId, post.posted_at, cols), insights]);
  const later = new Map<string, PostSeriesPoint>();
  for (const r of [...rowsOf<PostSeriesPoint>(res, 1), ...rowsOf<PostSeriesPoint>(res, 2)]) later.set(r.collected_at, r);
  const rows = [
    ...rowsOf<PostSeriesPoint>(res, 0),
    ...[...later.values()].sort((a, b) => (a.collected_at < b.collected_at ? -1 : 1)),
  ];
  return { post, series: downsamplePostSeries(rows, post.posted_at) };
}

export function downsamplePostSeries(rows: PostSeriesPoint[], postedAt: string | null): PostSeriesPoint[] {
  if (rows.length === 0) return [];
  const base = Date.parse(postedAt ?? rows[0].collected_at);
  const detailUntil = (Number.isFinite(base) ? base : Date.parse(rows[0].collected_at)) + SERIES_DETAIL_HOURS * 3600 * 1000;

  const out: PostSeriesPoint[] = [];
  let day: string | null = null;
  let merged: PostSeriesPoint | null = null;
  for (const row of rows) {
    const t = Date.parse(row.collected_at);
    if (!(t > detailUntil)) {
      out.push(row);
      continue;
    }
    const key = new Date(t + JST_OFFSET_MS).toISOString().slice(0, 10);
    if (key !== day) {
      if (merged) out.push(merged);
      day = key;
      merged = { ...row };
    } else if (merged) {
      merged.collected_at = row.collected_at;
      for (const c of POST_METRIC_COLUMNS) {
        if (row[c] !== null && row[c] !== undefined) merged[c] = row[c];
      }
    }
  }
  if (merged) out.push(merged);
  return out;
}

export interface EventRow {
  id: number;
  type: string;
  account_id: number | null;
  message: string;
  payload_json: string | null;
  created_at: string;
  acknowledged: number;
}

export async function getEvents(
  db: D1Database,
  opts: { since?: string | null; type?: string | null; limit?: number }
): Promise<EventRow[]> {
  let query = `SELECT * FROM events WHERE 1 = 1`;
  const binds: unknown[] = [];
  if (opts.since) {
    // created_at は SQLite の datetime('now') 形式('YYYY-MM-DD HH:MM:SS')。ISO 文字列と
    // そのまま比べると 'T' と ' ' の違いで同じ日の境界がずれるので datetime() で揃える。
    query += ` AND created_at >= datetime(?)`;
    binds.push(opts.since);
  }
  if (opts.type) {
    query += ` AND type = ?`;
    binds.push(opts.type);
  }
  query += ` ORDER BY created_at DESC LIMIT ?`;
  binds.push(opts.limit ?? 200);

  const { results } = await db.prepare(query).bind(...binds).all<EventRow>();
  return results ?? [];
}

export async function setEventAcknowledged(
  db: D1Database,
  id: number,
  acknowledged: boolean
): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE events SET acknowledged = ? WHERE id = ?`)
    .bind(acknowledged ? 1 : 0, id)
    .run();
  return res.meta.changes > 0;
}
