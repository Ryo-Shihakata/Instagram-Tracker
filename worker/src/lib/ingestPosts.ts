/**
 * 収集した投稿を D1 に書く。
 *
 * D1 は書いた行数(索引の分も)で数え、無料プランは 1 日 10 万行を同じアカウントの全アプリで分け合う。
 * 毎回 12 件の投稿がほぼ同じ中身で届くので、変わったものだけを書く。
 */
import { normalizeIso } from './time';

export interface IngestPostInput {
  external_id: string;
  url?: string | null;
  posted_at?: string | null;
  media_type?: string | null;
  caption_head?: string | null;
  caption_full?: string | null;
  thumbnail_url?: string | null;
  likes?: number | null;
  comments?: number | null;
  views?: number | null;
  reach?: number | null;
  impressions?: number | null;
  saved?: number | null;
  // docs/insights-reports-plan.md §2.1 (Graph API 経路のみ。follows/profile_visits は
  // フィード投稿のみ、watch time 2種はリールのみ)。
  follows?: number | null;
  profile_visits?: number | null;
  shares?: number | null;
  total_interactions?: number | null;
  avg_watch_time_ms?: number | null;
  total_watch_time_ms?: number | null;
}

/** 数値でなければ null(文字列や NaN が D1 に入らないように)。 */
export function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 文字列でなければ null。長すぎる値は切る。 */
export function str(v: unknown, max = 10_000): string | null {
  return typeof v === 'string' ? v.slice(0, max) : null;
}

const HOUR_MS = 3600_000;
const POST_COLS = ['url', 'posted_at', 'media_type', 'caption_head', 'caption_full', 'thumbnail_url'] as const;
type PostFields = Record<(typeof POST_COLS)[number], string | null>;
type PostRow = PostFields & { id: number; external_id: string };

const METRICS = [
  'likes', 'comments', 'views', 'reach', 'impressions', 'saved', 'follows', 'profile_visits',
  'shares', 'total_interactions', 'avg_watch_time_ms', 'total_watch_time_ms',
] as const;
type Metrics = Record<(typeof METRICS)[number], number | null>;

/** 投稿から 72 時間は初速を見るので、同じ数字でも毎回残す。その後は、同じ数字なら約 1 日に 1 行 */
const DETAIL_MS = 72 * HOUR_MS;
const KEEP_EVERY_MS = 23 * HOUR_MS;

/**
 * サムネの URL は署名付きで、収集のたびに変わる。中身は同じ画像なので、期限(oe=16進の秒)が
 * 近いときか、画像そのもの(パス)が変わったときだけ書き直す。
 */
export function thumbnailNeedsUpdate(old: string | null, next: string | null, nowMs: number): boolean {
  if (!next || next === old) return false;
  if (!old) return true;
  try {
    const a = new URL(old);
    if (a.pathname !== new URL(next).pathname) return true;
    const exp = parseInt(a.searchParams.get('oe') ?? '', 16) * 1000;
    return !(exp - nowMs > 36 * HOUR_MS);
  } catch {
    return true;
  }
}

/** 既存の行から変わる列だけ。null で届いた列は今の値を残す。 */
export function changedFields(old: PostFields, next: PostFields, nowMs: number): Partial<PostFields> {
  const out: Partial<PostFields> = {};
  for (const k of POST_COLS) {
    const v = next[k];
    if (v === null || v === old[k]) continue;
    if (k === 'thumbnail_url' && !thumbnailNeedsUpdate(old[k], v, nowMs)) continue;
    out[k] = v;
  }
  return out;
}

/** 前の行から新しく分かることがあるか */
export function metricsWorthKeeping(
  prev: (Metrics & { collected_at: string }) | null,
  next: Metrics,
  collectedAt: string,
  postedAt: string | null
): boolean {
  if (!prev) return true;
  const at = Date.parse(collectedAt);
  const posted = postedAt ? Date.parse(postedAt) : NaN;
  if (at - posted <= DETAIL_MS) return true;
  if (at - Date.parse(prev.collected_at) >= KEEP_EVERY_MS) return true;
  return METRICS.some((k) => next[k] !== null && next[k] !== prev[k]);
}

export interface PostsWritten {
  seen: number;
  snapshots: number;
}

/** 1 回の収集(1 アカウント分)の投稿を書く。D1 に聞くのは最大 4 回(batch は 1 回と数えられる) */
export async function writePosts(
  db: D1Database,
  accountId: number,
  collectedAt: string,
  source: string | null,
  input: unknown[]
): Promise<PostsWritten> {
  // external_id が無い要素は捨てる(1件の壊れた要素で payload 全体を 500 にしない。
  // 500 だと collector の outbox が先頭で詰まり、以後の送信がすべて止まる)。
  const posts = new Map<string, IngestPostInput>();
  for (const p of input as IngestPostInput[]) {
    if (!p || typeof p !== 'object' || typeof p.external_id !== 'string' || !p.external_id) continue;
    if (!posts.has(p.external_id)) posts.set(p.external_id, p);
  }
  if (posts.size === 0) return { seen: 0, snapshots: 0 };

  const ids = [...posts.keys()];
  const find = (list: string[]) =>
    db.batch<PostRow>(
      list.map((x) =>
        db
          .prepare(`SELECT id, external_id, ${POST_COLS.join(', ')} FROM posts WHERE account_id = ? AND external_id = ?`)
          .bind(accountId, x)
      )
    );
  const known = new Map<string, PostRow>();
  for (const r of await find(ids)) for (const row of r.results ?? []) known.set(row.external_id, row);

  const now = Date.now();
  const writes: D1PreparedStatement[] = [];
  const added: string[] = [];
  for (const [x, p] of posts) {
    const next: PostFields = {
      url: str(p.url, 2000),
      posted_at: normalizeIso(p.posted_at),
      media_type: str(p.media_type, 50),
      caption_head: str(p.caption_head, 500),
      caption_full: str(p.caption_full),
      thumbnail_url: str(p.thumbnail_url, 4000),
    };
    const old = known.get(x);
    if (!old) {
      added.push(x);
      writes.push(
        db
          .prepare(
            `INSERT INTO posts (account_id, external_id, ${POST_COLS.join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (account_id, external_id) DO NOTHING`
          )
          .bind(accountId, x, ...POST_COLS.map((k) => next[k]))
      );
      continue;
    }
    // 変わった列だけを SET に入れる(posted_at を含めると、同じ値でも索引を書き直す)
    const diff = changedFields(old, next, now);
    const keys = POST_COLS.filter((k) => diff[k] !== undefined);
    if (keys.length === 0) continue;
    writes.push(
      db.prepare(`UPDATE posts SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => diff[k]!), old.id)
    );
    Object.assign(old, diff);
  }
  if (writes.length > 0) await db.batch(writes);
  if (added.length > 0) for (const r of await find(added)) for (const row of r.results ?? []) known.set(row.external_id, row);

  // この収集より前で最後の行(後から古い分が届いても正しく比べられるように、時刻で絞る)
  const rows = [...posts].flatMap(([x, p]) => (known.has(x) ? [{ post: known.get(x)!, p }] : []));
  if (rows.length === 0) return { seen: posts.size, snapshots: 0 };
  const prev = await db.batch<Metrics & { collected_at: string }>(
    rows.map(({ post }) =>
      db
        .prepare(
          `SELECT collected_at, ${METRICS.join(', ')} FROM post_snapshots
           WHERE post_id = ? AND collected_at <= ? ORDER BY collected_at DESC LIMIT 1`
        )
        .bind(post.id, collectedAt)
    )
  );
  const inserts: D1PreparedStatement[] = [];
  rows.forEach(({ post, p }, i) => {
    const m = Object.fromEntries(METRICS.map((k) => [k, num(p[k])])) as Metrics;
    if (!metricsWorthKeeping(prev[i]?.results?.[0] ?? null, m, collectedAt, post.posted_at)) return;
    inserts.push(
      db
        .prepare(
          `INSERT INTO post_snapshots (post_id, collected_at, ${METRICS.join(', ')}, source)
           VALUES (?, ?, ${METRICS.map(() => '?').join(', ')}, ?)
           ON CONFLICT (post_id, collected_at) DO NOTHING`
        )
        .bind(post.id, collectedAt, ...METRICS.map((k) => m[k]), source)
    );
  });
  const done = inserts.length > 0 ? await db.batch(inserts) : [];
  return { seen: posts.size, snapshots: done.filter((r) => r.meta.changes > 0).length };
}
