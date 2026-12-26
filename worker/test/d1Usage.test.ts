import { describe, expect, it } from 'vitest';
import { bumpDataVersion, dataVersion, roundHour } from '../src/lib/cache';
import { getSettingsMap } from '../src/lib/settings';
import { dayEndsStatement } from '../src/lib/dayEnds';
import { thumbnailNeedsUpdate, writePosts } from '../src/lib/ingestPosts';
import { createTestDb } from './d1';

const H = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const T0 = Date.parse('2026-11-01T00:30:00Z');

// アカウント 1 は migrations で入っている
const setup = createTestDb;

describe('日ごとの最後の行', () => {
  const { db, sqlite } = setup();
  const all: { collected_at: string; followers: number }[] = [];
  for (let h = 0; h < 24 * 10; h++) {
    if (h >= 72 && h < 120) continue; // 2日止まっていた
    all.push({ collected_at: iso(T0 + h * H), followers: h });
    sqlite.prepare('INSERT INTO snapshots (account_id, collected_at, followers) VALUES (1, ?, ?)').run(iso(T0 + h * H), h);
  }
  const expected = (shift: number, keep = (_: string) => true) => {
    const m = new Map<string, number>();
    for (const r of all) if (keep(r.collected_at)) m.set(iso(Date.parse(r.collected_at) + shift * H).slice(0, 10), r.followers);
    return [...m.values()];
  };
  const read = async (tz: 'utc' | 'jst', range = {}) =>
    (await dayEndsStatement(db, 'snapshots', 1, 's.followers', tz, range).all<{ followers: number }>()).results.map((r) => r.followers);

  it('全部読んで間引いたときと同じ', async () => {
    expect(await read('utc')).toEqual(expected(0));
    expect(await read('jst')).toEqual(expected(9));
    const [from, to] = [iso(T0 + 30 * H), iso(T0 + 130 * H)];
    expect(await read('jst', { from, to })).toEqual(expected(9, (t) => t >= from && t <= to));
    expect(await read('utc', { from, before: to })).toEqual(expected(0, (t) => t >= from && t < to));
    expect(await read('utc', { to: '2020-01-01' })).toEqual([]);
  });

  it('表を総なめしない(どの探し方も、アカウントと時刻の両方で絞る)', () => {
    let sql = '';
    dayEndsStatement({ prepare: (q: string) => ((sql = q), { bind: () => null }) } as any, 'snapshots', 1, 's.followers', 'utc');
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1, '', '9999').map((r: any) => r.detail as string);
    const search = plan.filter((d) => /snapshots|\bs\b/.test(d));
    expect(search).toHaveLength(3);
    for (const d of search) expect(d).toMatch(/^SEARCH .*account_id=\? AND collected_at[=<]/);
  });
});

describe('投稿の書き込み', () => {
  const posted = T0;
  const p = (o = {}) => ({ external_id: 'X', url: 'https://e/X', posted_at: iso(posted), caption_head: 'a', likes: 5, reach: 10, ...o });
  const at = (h: number) => iso(posted + h * H);

  it('72時間を過ぎたら、変わったときか約1日ごとにだけ残す', async () => {
    const { db, sqlite } = setup();
    const go = async (h: number, o = {}) => (await writePosts(db, 1, at(h), 'graph', [p(o)])).snapshots;
    expect(await go(1)).toBe(1);
    expect(await go(2)).toBe(1); // 初速は毎回
    expect(await go(2)).toBe(0); // 同じ時刻は二度書かない
    expect(await go(80)).toBe(1);
    expect(await go(81)).toBe(0);
    expect(await go(82, { reach: null })).toBe(0); // 取れなかっただけ
    expect(await go(83, { likes: 6 })).toBe(1);
    expect(await go(84, { likes: 6 })).toBe(0);
    expect(await go(106, { likes: 6 })).toBe(1); // 23時間たった
    expect(sqlite.prepare('SELECT COUNT(*) n FROM posts').get()).toEqual({ n: 1 });
  });

  it('変わった列だけ直し、null で届いた列は残す。壊れた要素は捨てる', async () => {
    const { db, sqlite } = setup();
    await writePosts(db, 1, at(1), null, [p()]);
    const r = await writePosts(db, 1, at(2), null, [null, {}, { external_id: 3 }, p({ caption_head: 'b', url: null }), p({ external_id: 'Y' })]);
    expect(r).toEqual({ seen: 2, snapshots: 2 });
    expect(sqlite.prepare("SELECT caption_head, url FROM posts WHERE external_id = 'X'").get()).toEqual({ caption_head: 'b', url: 'https://e/X' });
    const n = () => (sqlite.prepare('SELECT total_changes() n').get() as { n: number }).n;
    const before = n();
    await writePosts(db, 1, at(200), null, [p({ caption_head: 'b' })]);
    await writePosts(db, 1, at(201), null, [p({ caption_head: 'b' })]);
    expect(n() - before).toBe(1); // 同じ中身の2回目は1行も書かない
  });

  it('サムネの URL は、期限が近いか画像が替わったときだけ', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const u = (path: string, days: number, sig: string) => `https://cdn.example/${path}?oe=${Math.floor(now / 1000 + days * 86400).toString(16)}&s=${sig}`;
    expect(thumbnailNeedsUpdate(u('a.jpg', 5, '1'), u('a.jpg', 5, '2'), now)).toBe(false);
    expect(thumbnailNeedsUpdate(u('a.jpg', 1, '1'), u('a.jpg', 5, '2'), now)).toBe(true);
    expect(thumbnailNeedsUpdate(u('a.jpg', 5, '1'), u('b.jpg', 5, '2'), now)).toBe(true);
    expect(thumbnailNeedsUpdate('https://cdn.example/a.jpg', 'https://cdn.example/a.jpg?s=2', now)).toBe(true);
    expect(thumbnailNeedsUpdate(null, 'x', now)).toBe(true);
    expect(thumbnailNeedsUpdate('x', null, now)).toBe(false);
  });
});

it('データの版は 0 から 1 ずつ増え、設定の一覧には出ない', async () => {
  const { db } = setup();
  const seen = [await dataVersion(db)];
  for (let i = 0; i < 11; i++) await bumpDataVersion(db);
  seen.push(await dataVersion(db));
  expect(seen).toEqual([0, 11]);
  expect(await getSettingsMap(db)).not.toHaveProperty('data_version');
});

it('期間は時間単位に広げる方へ丸める', () => {
  expect(roundHour('2026-12-25T03:12:45.123Z', false)).toBe('2026-12-25T03:00:00.000Z');
  expect(roundHour('2026-12-25T03:12:45.123Z', true)).toBe('2026-12-25T04:00:00.000Z');
  expect(roundHour('2026-12-25', true)).toBe('2026-12-25T00:00:00.000Z');
  expect(roundHour('zzz', true)).toBe('zzz');
});
