/**
 * 読み取りの応答を Workers Cache(caches.default)に置く。
 *
 * D1 の読み取り行数は、見る人の数ではなくデータが変わった回数で決まるようにする。鍵に「データの版」を
 * 入れ、収集などで版が進むまでは同じ応答を返す(版を読むのは 1 行)。画面(/ui)と外部(/api)は
 * 同じ道なら同じ中身なので、1 つの置き場を分け合う。
 *
 * /api の認証は必ずこの前に済ませる。利用者へ返す応答は private にし、途中の共有プロキシに残させない。
 */
import type { Context, Next } from 'hono';
import type { Env } from '../types';
import { DATA_VERSION_KEY } from './settings';

// Variables が違うどのアプリにも挟めるように、Bindings だけを見る
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CacheContext = Context<any>;

const CLIENT_PRIVATE = 'private, no-store';
/** 版が進まなくても(D1 を手で直したときなど)、この時間で計算し直す */
const MAX_AGE = 3600;
/** 鍵の URL は自分のオリジンの下に作る(実在しない道。外からは取れない) */
const keyBase = (c: CacheContext) => `${new URL(c.req.url).origin}/__cache`;

export async function dataVersion(db: D1Database): Promise<number> {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(DATA_VERSION_KEY).first<{ value: string }>();
  return Number(row?.value) || 0;
}

/** 読み取りの応答に出るものを変えたら呼ぶ */
export async function bumpDataVersion(db: D1Database): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, '1')
       ON CONFLICT (key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`
    )
    .bind(DATA_VERSION_KEY)
    .run();
}

/** 時刻は時間単位に丸める。画面は「今から 30 日前」をミリ秒まで送るので、そのままだと毎回ちがう鍵になる */
export function roundHour(v: string, up: boolean): string {
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return v;
  const h = 3600_000;
  return new Date((up ? Math.ceil(ms / h) : Math.floor(ms / h)) * h).toISOString();
}

/** 鍵と計算の両方に使う問い合わせ。from は切り下げ、to は切り上げ。並びもそろえる */
function normalizedQuery(url: URL): URLSearchParams {
  const q = new URLSearchParams(url.search);
  for (const [k, up] of [['from', false], ['to', true]] as const) {
    const v = q.get(k);
    if (v) q.set(k, roundHour(v, up));
  }
  q.sort();
  return q;
}

/** 読み取り(JSON・CSV)用。handler は期間を periodOf(c) で読むこと */
export async function cacheRead(c: CacheContext, next: Next) {
  if (c.req.method !== 'GET') return next();
  const url = new URL(c.req.url);
  const q = normalizedQuery(url);
  const v = await dataVersion((c.env as Env).DB);
  const path = url.pathname.replace(/^\/(?:ui|api)(?=\/)/, '');
  const key = new Request(`${keyBase(c)}/v${v}${path}?${q}`);
  const hit = await caches.default.match(key);
  if (hit) {
    c.res = withHeaders(hit, { 'Cache-Control': CLIENT_PRIVATE, 'X-Cache': 'HIT' });
    return;
  }
  await next();
  if (c.res.status !== 200) return;
  const body = await c.res.arrayBuffer();
  const stored = withHeaders(c.res, { 'Cache-Control': `public, max-age=${MAX_AGE}` }, body);
  const client = withHeaders(c.res, { 'Cache-Control': CLIENT_PRIVATE, 'X-Cache': 'MISS' }, body);
  c.res = undefined; // Hono: 置き換え前の応答を破棄してから差し替える
  c.res = client;
  c.executionCtx.waitUntil(caches.default.put(key, stored));
}

/** 鍵と同じ形に丸めた期間 */
export function periodOf(c: CacheContext): { from: string | null; to: string | null } {
  const q = normalizedQuery(new URL(c.req.url));
  return { from: q.get('from') || null, to: q.get('to') || null };
}

/** 応答ではなく値を置く(画面に埋め込む分) */
export async function cachedValue<T>(c: CacheContext, name: string, compute: () => Promise<T>): Promise<T> {
  const v = await dataVersion((c.env as Env).DB);
  const key = new Request(`${keyBase(c)}/v${v}/_value/${name}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json<T>();
  const value = await compute();
  c.executionCtx.waitUntil(
    caches.default.put(key, Response.json(value, { headers: { 'Cache-Control': `public, max-age=${MAX_AGE}` } }))
  );
  return value;
}

/** ヘッダを書き換えられる複製を作る(素の fetch レスポンスはヘッダが immutable)。 */
function withHeaders(res: Response, set: Record<string, string>, body: BodyInit | null = res.body): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(set)) headers.set(k, v);
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

/**
 * 画像用。中身が変わらないので版は見ない。途中の共有プロキシには残させず、覚えてよいのは見た人のブラウザだけ。
 * ttl は秒。next の後に決める(プレースホルダだけ短くするため)
 */
export function cacheImage(ttl: (c: CacheContext) => number) {
  return async (c: CacheContext, next: Next) => {
    if (c.req.method !== 'GET') return next();
    const key = new Request(c.req.url);
    const hit = await caches.default.match(key);
    if (hit) {
      const age = /max-age=(\d+)/.exec(hit.headers.get('cache-control') ?? '')?.[1] ?? '3600';
      c.res = withHeaders(hit, { 'Cache-Control': `private, max-age=${age}`, 'X-Cache': 'HIT' });
      return;
    }
    await next();
    if (c.res.status !== 200) return;
    const seconds = ttl(c);
    const stored = withHeaders(c.res, { 'Cache-Control': `public, max-age=${seconds}` });
    c.executionCtx.waitUntil(caches.default.put(key, stored.clone()));
    const client = withHeaders(stored, { 'Cache-Control': `private, max-age=${seconds}`, 'X-Cache': 'MISS' });
    c.res = undefined;
    c.res = client;
  };
}
