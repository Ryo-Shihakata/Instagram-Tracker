import { beforeEach, describe, expect, it } from 'vitest';
import { generateReportsForPeriod, getReport, periodFromStart } from '../src/lib/reports';
import { createTestDb } from './d1';

let env: any;
let t: ReturnType<typeof createTestDb>;
let prompts: number;

beforeEach(() => {
  t = createTestDb();
  prompts = 0;
  env = {
    DB: t.db,
    AI: {
      run: async () => {
        prompts += 1;
        return { response: JSON.stringify({ summary: 's', factors: ['a'], actions: ['b'] }) };
      },
    },
  };
  t.sqlite.exec(`INSERT OR IGNORE INTO platforms (id, name) VALUES ('instagram', 'Instagram');
    DELETE FROM accounts;
    INSERT INTO accounts (id, platform_id, handle, active, managed) VALUES (1, 'instagram', 'council_test', 1, 1);`);
});

const snap = (at: string, followers: number, reach: number, views: number, gained = 0) =>
  t.sqlite
    .prepare(`INSERT INTO snapshots (account_id, collected_at, followers, reach, views, follows_gained, follows_lost, source) VALUES (1, ?, ?, ?, ?, ?, 0, 'ig-graph')`)
    .run(at, followers, reach, views, gained);

describe('generateReportsForPeriod', () => {
  it('Meta の1日の切れ目をまたいで日報を集計する', async () => {
    snap('2026-12-16T14:48:00Z', 720, 539, 1174);
    snap('2026-12-17T07:48:00Z', 721, 625, 1353, 1);
    snap('2026-12-17T14:46:00Z', 722, 617, 1244);
    const r = await generateReportsForPeriod(env, periodFromStart('daily', '2026-12-17')!);
    expect(r).toMatchObject({ saved: 1, skipped: 0 });
    const report = await getReport(t.db, 'daily', '2026-12-17');
    expect(report!.metrics.kpi).toMatchObject({ followers: 722, delta: 2, reach: 703, views: 1423, follows_gained: 1 });
  });

  it('収集が無かった日は日報も講評も作らない', async () => {
    snap('2026-12-21T01:48:00Z', 726, 226, 835);
    const r = await generateReportsForPeriod(env, periodFromStart('daily', '2026-12-22')!);
    expect(r).toMatchObject({ saved: 0, skipped: 1, llm_ok: 0, llm_failed: 0 });
    expect(await getReport(t.db, 'daily', '2026-12-22')).toBeNull();
    expect(prompts).toBe(0);
  });

  it('フォロワー数しか取れていない日(手動取得)も作らない', async () => {
    t.sqlite
      .prepare(`INSERT INTO snapshots (account_id, collected_at, followers, source) VALUES (1, '2026-12-24T02:36:31Z', 724, 'ig-profile-pc')`)
      .run();
    const r = await generateReportsForPeriod(env, periodFromStart('daily', '2026-12-24')!);
    expect(r).toMatchObject({ saved: 0, skipped: 1 });
    expect(prompts).toBe(0);
  });
});
