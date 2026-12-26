import assert from 'node:assert/strict';
import { test } from 'node:test';

const BASE = process.env.BASE;
const call = async (method, path, { cookie, token, body, headers = {} } = {}) => {
  const r = await fetch(BASE + path, {
    method,
    redirect: 'manual',
    headers: { origin: BASE, ...(cookie && { cookie }), ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // 画面・画像
  }
  return { status: r.status, text, json, headers: r.headers };
};
const get = (path, o) => call('GET', path, o);
const login = async () => {
  const r = await call('POST', '/ui/auth/login', { body: { password: 'dev-password' } });
  assert.equal(r.status, 200, r.text);
  return r.headers.get('set-cookie').split(';')[0];
};

test('画面と読み取りが開く', async () => {
  for (const p of ['/', '/monitor', '/ui/report', '/manifest.webmanifest', '/sw.js', '/icons/icon.svg']) assert.equal((await get(p)).status, 200, p);
  assert.ok((await get('/')).text.includes('Instagram-Tracker'));
  for (const p of ['/ui/overview', '/ui/summary?account_id=1', '/ui/followers/diff?account_id=1', '/ui/likes/series?account_id=1', '/ui/posts?account_id=1', '/ui/posts/1/series', '/ui/audience?account_id=1', '/ui/monitor?account_id=1', '/ui/reports', '/ui/app-settings']) {
    const r = await get(p);
    assert.equal(r.status, 200, `${p} ${r.text}`);
    assert.ok(r.json, p);
  }
  assert.equal((await get('/ui/overview')).json.overview.length, 3);
  assert.match((await get('/img/1')).headers.get('content-type'), /^image\//);
});
test('全部の応答に安全のためのヘッダが付く', async () => {
  const r = await get('/');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});
test('collector と外部の読み取りは、それぞれの鍵で', async () => {
  assert.equal((await get('/accounts', { token: 'dev-ingest' })).json.accounts.length, 3);
  assert.equal((await get('/api/summary?account_id=1', { token: 'dev-read' })).status, 200);
  for (const [p, token] of [['/accounts', 'dev-read'], ['/accounts', undefined], ['/settings', 'x'], ['/api/summary?account_id=1', 'dev-ingest'], ['/api/summary?account_id=1', undefined]]) assert.equal((await get(p, { token })).status, 401, p);
});
const WRITES = [
  ['PUT', '/ui/app-settings', { key: 'follower_goal', value: '1000' }],
  ['POST', '/ui/accounts', { platform_id: 'instagram', handle: 'new_one' }],
  ['PATCH', '/ui/accounts/3', { display_name: 'x' }],
  ['DELETE', '/ui/accounts/3'],
];
test('設定を直せるのは、パスワードでログインした人が同じ画面から送ったときだけ', async () => {
  const cookie = await login();
  for (const [m, p, body] of WRITES) {
    assert.equal((await call(m, p, { body })).status, 401, `ログインなし ${p}`);
    assert.equal((await call(m, p, { body, cookie: 'tracker_settings_auth=9999999999999.00' })).status, 401, `偽の cookie ${p}`);
    for (const origin of ['https://other.example.com', 'null']) assert.equal((await call(m, p, { body, cookie, headers: { origin } })).status, 403, `${origin} ${p}`);
  }
  assert.equal((await get('/ui/auth/status')).json.authed, false);
  assert.equal((await get('/ui/auth/status', { cookie })).json.authed, true);
  assert.equal((await call('PUT', '/ui/app-settings', { cookie, body: WRITES[0][2] })).status, 200);
  assert.equal((await get('/ui/app-settings')).json.settings.follower_goal, '1000');
});
test('同じ数は覚えておき、収集や変更があったらすぐ新しくなる', async () => {
  const hit = async (p, o) => {
    const r = await get(p, o);
    assert.equal(r.status, 200, p);
    return r.headers.get('x-cache');
  };
  const url = (ms) => `/ui/summary?account_id=1&to=${encodeURIComponent(new Date(Math.floor(Date.now() / 36e5) * 36e5 + ms).toISOString())}`;
  await hit(url(1000));
  // 時刻が少し違っても、鍵の道からでも、同じものを返す
  assert.equal(await hit(url(2000)), 'HIT');
  assert.equal(await hit(url(3000).replace('/ui', '/api'), { token: 'dev-read' }), 'HIT');
  // 覚えたものがあっても、鍵が違えば返さない
  assert.equal((await get(url(1000).replace('/ui', '/api'), { token: 'x' })).status, 401);

  const collected_at = new Date().toISOString();
  const post = (o) => ({ external_id: 'X1', likes: 999, ...o });
  const r = await call('POST', '/ingest', { token: 'dev-ingest', body: { snapshots: [{ platform: 'instagram', handle: 'example_account', collected_at, followers: 4321, recent_posts: [post(), post({ external_id: 'NEW', posted_at: collected_at }), {}] }], runs: [{ platform: 'instagram', handle: 'example_account', ran_at: collected_at, status: 'ok' }] } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.snapshots_inserted, r.json.posts_upserted, r.json.post_snapshots_inserted, r.json.runs_recorded], [1, 2, 2, 1]);
  assert.equal((await get('/ui/summary?account_id=1')).json.summary.followers, 4321);
  assert.equal((await get('/ui/posts?account_id=1&limit=1')).json.posts[0].external_id, 'NEW');

  await hit('/ui/overview');
  assert.equal((await call('PATCH', '/ui/accounts/3', { cookie: await login(), body: { display_name: '新しい名前' } })).status, 200);
  assert.ok((await get('/ui/overview')).text.includes('新しい名前'));
  assert.ok((await get('/')).text.includes('新しい名前'));
});
test('パスワードを続けて間違えると、しばらく受け付けない', async () => {
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await call('POST', '/ui/auth/login', { body: { password: 'wrong' } })).status);
  assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
});
