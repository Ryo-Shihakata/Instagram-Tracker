import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env } from '../types';
import { requireBearer } from '../lib/auth';
import { bumpDataVersion, cacheRead } from '../lib/cache';
import {
  isReportKind,
  listReports,
  getReport,
  periodFromStart,
  generateReportsForPeriod,
  jstTodayString,
} from '../lib/reports';
import { parseLimit } from './read';

/**
 * レポート API(docs/insights-reports-plan.md §4)。
 * - /api/reports/*: 外部用。読取は Bearer READ_API_TOKEN、regenerate は書込系なので INGEST_SECRET。
 * - /ui/reports/*(reportsUiMirror): ダッシュボード同一オリジン用のトークン非埋込ミラー
 *   (routes/ui.ts の /ui/summary 等と同じ方式。本番は Cloudflare Access が保護する前提)。
 *
 * キャッシュは /api も /ui も lib/cache.ts の cacheRead(作り直すと版が進む)。
 */

type ReportContext = Context<{ Bindings: Env }>;

// ---- /api と /ui ミラーで共有するハンドラ ----

// 一覧(メタのみ。metrics/llm 本文は含めない)
async function handleList(c: ReportContext) {
  const kindParam = c.req.query('kind') ?? null;
  if (kindParam !== null && !isReportKind(kindParam)) {
    return c.json({ error: 'kind must be daily|weekly|monthly' }, 400);
  }
  const limit = parseLimit(c.req.query('limit'), 30, 100);
  const items = await listReports(c.env.DB, { kind: kindParam, limit });
  return c.json({ reports: items });
}

// 本文。account_id 省略時は最小 account_id(現状 managed は1アカウント)。
async function handleDetail(c: ReportContext) {
  const kind = c.req.param('kind');
  if (!isReportKind(kind)) return c.json({ error: 'kind must be daily|weekly|monthly' }, 400);
  const periodStart = c.req.param('period_start') ?? '';

  let accountId: number | null = null;
  const accountIdParam = c.req.query('account_id');
  if (accountIdParam !== undefined) {
    const n = Number(accountIdParam);
    if (!Number.isInteger(n)) return c.json({ error: 'invalid account_id' }, 400);
    accountId = n;
  }

  const report = await getReport(c.env.DB, kind, periodStart, accountId);
  if (!report) return c.json({ error: 'report not found' }, 404);
  return c.json({ report });
}

// ---- /api/reports(Bearer 認証 + Workers Cache)----

const reports = new Hono<{ Bindings: Env }>();

reports.get('/', requireBearer('READ_API_TOKEN'), cacheRead, handleList);
reports.get(
  '/:kind/:period_start',
  requireBearer('READ_API_TOKEN'),
  cacheRead,
  handleDetail
);

// 再集計 + LLM 再生成(管理操作。書込系なので INGEST_SECRET)
reports.post('/:kind/:period_start/regenerate', requireBearer('INGEST_SECRET'), async (c) => {
  const kind = c.req.param('kind');
  if (!isReportKind(kind)) return c.json({ error: 'kind must be daily|weekly|monthly' }, 400);
  const period = periodFromStart(kind, c.req.param('period_start') ?? '');
  if (!period) return c.json({ error: 'invalid period_start (YYYY-MM-DD。weekly は月曜、monthly は1日)' }, 400);

  const result = await generateReportsForPeriod(c.env, period);

  await bumpDataVersion(c.env.DB);
  return c.json({ ok: true, ...result });
});

// ---- /ui ミラー(トークン非埋込。index.ts で app.route('/ui', reportsUiMirror))----

export const reportsUiMirror = new Hono<{ Bindings: Env }>();

reportsUiMirror.get('/reports', cacheRead, handleList);
reportsUiMirror.get('/reports/:kind/:period_start', cacheRead, handleDetail);

export default reports;
