import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 本番と同じ migrations を当てた SQLite を、使っている分だけ D1 の形に見せる。 */
export function createTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(dir + f, 'utf8'));
  }
  const prepare = (sql: string) => {
    const make = (args: any[]) => ({
      bind: (...next: any[]) => make(next),
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      exec: () => {
        const st = sqlite.prepare(sql);
        if (st.columns().length > 0) return { results: st.all(...args), meta: { changes: 0 } };
        return { results: [], meta: { changes: Number(st.run(...args).changes) } };
      },
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
    });
    return make([]);
  };
  const db = { prepare, batch: async (list: { exec(): unknown }[]) => list.map((s) => s.exec()) };
  return { db: db as any, sqlite };
}
