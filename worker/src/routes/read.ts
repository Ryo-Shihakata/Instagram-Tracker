import { Hono } from 'hono';
import type { Env } from '../types';
import { cacheRead, periodOf } from '../lib/cache';
import { getPostsWithLatest, getPostSeries } from '../lib/queries';
import {
  getSummary,
  getFollowersDiff,
  getLikesSeries,
  getMonitor,
  getOverview,
  getAudienceStats,
  normalizeBucket,
} from '../lib/analytics';

/**
 * 読み取り系の共通ルート。同じものを2か所にマウントする:
 * - `/api/*`(routes/insights.ts): 外部用。Bearer READ_API_TOKEN
 * - `/ui/*`(routes/ui.ts): ダッシュボード同一オリジン用(トークンをブラウザに渡さない)
 *
 * どちらも lib/cache.ts で覚え、同じ置き場を分け合う。
 *
 * 以前は insights.ts / ui.ts / posts.ts にほぼ同じハンドラが3重に書かれていて、
 * 片方だけ直すと食い違う状態だった。レスポンスの形(キー名)は外部(ほかのアプリなど)が使っているので変えないこと。
 */

/** 整数 ID。不正なら null。 */
export function parseId(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

/** limit の解釈。範囲外・不正は既定値。上限は D1 のバインド数(100)と応答量で決める。 */
export function parseLimit(v: string | undefined, def: number, max: number): number {
  const n = Number(v ?? def);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def;
}

export function readRoutes() {
  const r = new Hono<{ Bindings: Env }>();

  r.get('/summary', cacheRead, async (c) => {
    const accountId = parseId(c.req.query('account_id'));
    if (accountId === null) return c.json({ error: 'account_id is required' }, 400);
    const { from, to } = periodOf(c);
    const data = await getSummary(c.env.DB, accountId, from, to);
    if (!data) return c.json({ error: 'account not found' }, 404);
    return c.json({ summary: data });
  });

  r.get('/followers/diff', cacheRead, async (c) => {
    const accountId = parseId(c.req.query('account_id'));
    if (accountId === null) return c.json({ error: 'account_id is required' }, 400);
    const { from, to } = periodOf(c);
    const data = await getFollowersDiff(
      c.env.DB,
      accountId,
      from,
      to,
      normalizeBucket(c.req.query('bucket'))
    );
    if (!data) return c.json({ error: 'account not found' }, 404);
    return c.json({ diff: data });
  });

  r.get('/likes/series', cacheRead, async (c) => {
    const accountId = parseId(c.req.query('account_id'));
    if (accountId === null) return c.json({ error: 'account_id is required' }, 400);
    const data = await getLikesSeries(c.env.DB, accountId, parseLimit(c.req.query('limit'), 6, 12));
    if (!data) return c.json({ error: 'account not found' }, 404);
    return c.json({ likes: data });
  });

  r.get('/monitor', cacheRead, async (c) => {
    const accountId = parseId(c.req.query('account_id'));
    if (accountId === null) return c.json({ error: 'account_id is required' }, 400);
    const data = await getMonitor(c.env.DB, accountId);
    if (!data) return c.json({ error: 'account not found' }, 404);
    return c.json({ monitor: data });
  });

  // 概要の「全アカウント」表示用。active な全アカウントの増減サマリー。
  r.get('/overview', cacheRead, async (c) => {
    const { from, to } = periodOf(c);
    const items = await getOverview(c.env.DB, from, to);
    return c.json({ overview: items });
  });

  r.get('/audience', cacheRead, async (c) => {
    const accountId = parseId(c.req.query('account_id'));
    if (accountId === null) return c.json({ error: 'account_id is required' }, 400);
    const data = await getAudienceStats(c.env.DB, accountId);
    if (!data) return c.json({ error: 'account not found' }, 404);
    return c.json({ audience: data });
  });

  r.get('/posts', cacheRead, async (c) => {
    const accountIdParam = c.req.query('account_id');
    if (!accountIdParam) return c.json({ error: 'account_id is required' }, 400);
    const accountId = parseId(accountIdParam);
    if (accountId === null) return c.json({ error: 'invalid account_id' }, 400);
    const data = await getPostsWithLatest(c.env.DB, accountId, parseLimit(c.req.query('limit'), 20, 50));
    return c.json({ posts: data });
  });

  r.get('/posts/:post_id/series', cacheRead, async (c) => {
    const postId = parseId(c.req.param('post_id'));
    if (postId === null) return c.json({ error: 'invalid post_id' }, 400);
    const data = await getPostSeries(c.env.DB, postId);
    if (!data.post) return c.json({ error: 'post not found' }, 404);
    return c.json(data);
  });

  return r;
}
