import { Hono } from 'hono';
import type { Env } from './types';
import ingest from './routes/ingest';
import accounts from './routes/accounts';
import settingsRoute from './routes/settings';
import series from './routes/series';
import events from './routes/events';
import dashboard from './routes/dashboard';
import ui from './routes/ui';
import insights from './routes/insights';
import monitor from './routes/monitor';
import img from './routes/img';
import reportsRoute, { reportsUiMirror } from './routes/reports';
import { runFreshnessCheck, runReportGeneration } from './cron';
import { bumpDataVersion } from './lib/cache';

const app = new Hono<{ Bindings: Env }>();

// 全応答に付ける最低限のセキュリティヘッダ。設定画面を他サイトの iframe に
// 埋め込ませない(クリックジャッキング)・MIME 推測をさせない。
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});

// /ui/* の書き込み(POST/PUT/PATCH/DELETE)は同じオリジンの画面からだけ受け付ける(CSRF 対策)。
// 設定の cookie は SameSite=Lax だが、workers.dev の同じサブドメイン配下(他の Worker)は
// 「同一サイト」扱いになり cookie が付いてしまうため、Origin でも確かめる。
app.use('/ui/*', async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();
  const origin = c.req.header('Origin');
  const self = new URL(c.req.url).origin;
  if (origin !== self) {
    return c.json({ error: 'cross-origin request rejected' }, 403);
  }
  await next();
});

app.route('/', dashboard);
app.route('/monitor', monitor);
app.route('/ui', ui);
// レポートの同一オリジンミラー(/ui/reports*)。routes/ui.ts は別実装なので追加マウントで足す
app.route('/ui', reportsUiMirror);
app.route('/img', img);

app.route('/ingest', ingest);
app.route('/accounts', accounts);
app.route('/settings', settingsRoute);

app.route('/api/series', series);
app.route('/api/events', events);

// レポート API(insights の use('*') より先に登録し、こちらの認証設定を使う)
app.route('/api/reports', reportsRoute);
// v3 追加読取 API(/api/summary, /api/followers/diff, /api/likes/series, /api/monitor)
app.route('/api', insights);

export default {
  fetch: app.fetch,
  // 毎朝 7:00(JST)に、鮮度点検(計画書 §5.7)とレポート生成(docs/insights-reports-plan.md §4)。
  // 片方が失敗しても、もう片方は動かす
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      Promise.allSettled([runFreshnessCheck(env), runReportGeneration(env)]).then(async (done) => {
        await bumpDataVersion(env.DB);
        for (const d of done) if (d.status === 'rejected') throw d.reason;
      })
    );
  },
};
