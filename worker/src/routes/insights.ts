import { Hono } from 'hono';
import type { Env } from '../types';
import { requireBearer } from '../lib/auth';
import { cacheRead, periodOf } from '../lib/cache';
import { getDailyExport } from '../lib/analytics';
import { readRoutes, parseId } from './read';

/**
 * 外部向け読取 API(計画書 §3・§5.5)。すべて Bearer READ_API_TOKEN。
 * /api/summary, /api/followers/diff, /api/likes/series, /api/monitor, /api/overview,
 * /api/audience, /api/posts, /api/posts/:id/series(中身は routes/read.ts で /ui と共通)と
 * /api/export/daily。/api/series・/api/events・/api/reports は別ファイル。
 */
const insights = new Hono<{ Bindings: Env }>();

insights.use('*', requireBearer('READ_API_TOKEN'));

insights.route('/', readRoutes());

// GAS スプレッドシート連携用の日次エクスポート(docs/gas-spreadsheet.md)。
// ?format=csv で CSV、既定は JSON({columns, rows})。
insights.get('/export/daily', cacheRead, async (c) => {
  const accountId = parseId(c.req.query('account_id'));
  if (accountId === null) return c.json({ error: 'account_id is required' }, 400);
  const { from, to } = periodOf(c);
  const data = await getDailyExport(c.env.DB, accountId, from, to);
  if (c.req.query('format') === 'csv') {
    const esc = (v: string | number | null) => {
      if (v === null) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [data.columns.join(','), ...data.rows.map((r) => r.map(esc).join(','))];
    return c.text(lines.join('\n'), 200, { 'Content-Type': 'text/csv; charset=utf-8' });
  }
  return c.json(data);
});

export default insights;
