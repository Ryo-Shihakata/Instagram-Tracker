import { Hono } from 'hono';
import type { Env } from '../types';
import { createAccount, updateAccount, deleteAccount, normalizeHandle, type AccountPatch } from '../lib/accounts';
import { setEventAcknowledged } from '../lib/queries';
import { renderReportHtml } from '../lib/reportHtml';
import { getSettingsMap } from '../lib/settings';
import { isAuthed, handleLogin, requireSettingsAuth } from '../lib/uiAuth';
import { bumpDataVersion } from '../lib/cache';
import { readRoutes, parseId } from './read';

/**
 * ダッシュボード(同一オリジン)専用の内部エンドポイント。
 *
 * 計画書 §5.5 の「UI 専用パス」方式。Bearer を要求しないので INGEST_SECRET /
 * READ_API_TOKEN をブラウザに渡さずに済む。
 *
 * 注意: 読み取り(/ui/summary 等・managed アカウントのリーチやフォロワー属性を含む)には
 * 認証が無い。URL を知っていれば誰でも見られるので、公開したくない場合は Cloudflare Access などを
 * 前段に置く。書き込みは設定パスワードの cookie(requireSettingsAuth)と Origin 確認(index.ts)で
 * 守っている。イベントの既読化(PATCH /ui/events/:id)だけは誰でもできる仕様(docs/settings-auth.md)。
 */
const ui = new Hono<{ Bindings: Env }>();

// レポートページ(insights-reports-plan §5)。静的シェルを返し、データは同一オリジンの
// /api/reports 系(バックエンドは別実装)からクライアント側で取得する。D1 には触れない。
ui.get('/report', (c) => c.html(renderReportHtml()));

// 読み取り系(/ui/summary ほか)は /api と共通(routes/read.ts)。トークンは要らない。
ui.route('/', readRoutes());

// v11: 設定ビューの権限管理(docs/settings-auth.md)。SETTINGS_PASSWORD 未設定なら開放。
ui.get('/auth/status', async (c) => c.json(await isAuthed(c)));
ui.post('/auth/login', handleLogin);

// v9 Phase B-3: フォロワー目標(settings.follower_goal)の読み書き。/ui はダッシュボードの
// 設定ビューから直接叩く同一オリジン専用パス(既存 /ui/accounts 等と同じ流儀)。
const APP_SETTINGS_ALLOWLIST = new Set(['follower_goal']);

ui.get('/app-settings', async (c) => {
  const map = await getSettingsMap(c.env.DB);
  return c.json({ settings: map });
});

ui.put('/app-settings', requireSettingsAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.key !== 'string' || typeof body.value !== 'string') {
    return c.json({ error: 'key and value (string) are required' }, 400);
  }
  if (!APP_SETTINGS_ALLOWLIST.has(body.key)) {
    return c.json({ error: `key not allowed: ${body.key}` }, 400);
  }
  if (body.value === '') {
    await c.env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(body.key).run();
  } else {
    await c.env.DB
      .prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`)
      .bind(body.key, body.value)
      .run();
  }
  return c.json({ ok: true });
});

ui.post('/accounts', requireSettingsAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.platform_id !== 'string' || typeof body.handle !== 'string' || !normalizeHandle(body.handle)) {
    return c.json({ error: 'platform_id and handle are required' }, 400);
  }
  const platform = await c.env.DB
    .prepare(`SELECT id FROM platforms WHERE id = ?`)
    .bind(body.platform_id)
    .first();
  if (!platform) return c.json({ error: `unknown platform_id: ${body.platform_id}` }, 400);

  try {
    const id = await createAccount(c.env.DB, {
      platform_id: body.platform_id,
      handle: body.handle,
      display_name: body.display_name ?? null,
      active: body.active,
      managed: body.managed,
    });
    await bumpDataVersion(c.env.DB);
    return c.json({ id }, 201);
  } catch {
    return c.json({ error: 'account already exists for this platform_id + handle' }, 409);
  }
});

ui.patch('/accounts/:id', requireSettingsAuth, async (c) => {
  const id = parseId(c.req.param('id'));
  if (id === null) return c.json({ error: 'invalid id' }, 400);
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'invalid body' }, 400);

  const patch: AccountPatch = {};
  if ('active' in body) patch.active = Boolean(body.active);
  if ('managed' in body) patch.managed = Boolean(body.managed);
  if ('display_name' in body) patch.display_name = body.display_name;
  if ('handle' in body) {
    if (typeof body.handle !== 'string' || !normalizeHandle(body.handle)) {
      return c.json({ error: 'handle must be a non-empty string' }, 400);
    }
    patch.handle = body.handle.trim();
  }
  if (Object.keys(patch).length === 0) {
    return c.json({ error: 'no updatable fields provided' }, 400);
  }

  const before = await c.env.DB.prepare(`SELECT id FROM accounts WHERE id = ?`).bind(id).first();
  if (!before) return c.json({ error: 'account not found' }, 404);

  try {
    const updated = await updateAccount(c.env.DB, id, patch);
    await bumpDataVersion(c.env.DB);
    return c.json({ account: updated });
  } catch {
    // handle 変更で UNIQUE(platform_id, handle) 衝突
    return c.json({ error: 'handle already exists for this platform' }, 409);
  }
});

ui.delete('/accounts/:id', requireSettingsAuth, async (c) => {
  const id = parseId(c.req.param('id'));
  if (id === null) return c.json({ error: 'invalid id' }, 400);
  const ok = await deleteAccount(c.env.DB, id);
  if (!ok) return c.json({ error: 'account not found' }, 404);
  await bumpDataVersion(c.env.DB);
  return c.json({ ok: true });
});

ui.patch('/events/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (id === null) return c.json({ error: 'invalid id' }, 400);
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.acknowledged !== 'boolean') {
    return c.json({ error: 'acknowledged (boolean) is required' }, 400);
  }
  const changed = await setEventAcknowledged(c.env.DB, id, body.acknowledged);
  if (!changed) return c.json({ error: 'event not found' }, 404);
  await bumpDataVersion(c.env.DB);
  return c.json({ ok: true });
});

export default ui;
