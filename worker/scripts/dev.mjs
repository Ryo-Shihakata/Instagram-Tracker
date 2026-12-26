// 手元で動かす: 移行と架空のデータを入れたローカルの D1 で Worker を立てる(Cloudflare のアカウントは要らない)
//   npm run dev        http://localhost:8871 。設定のパスワードは dev-password
//   npm run test:e2e   空のデータで立て、test/api.e2e.mjs を流して止める
// Workers AI は使わない。講評の生成まで試すときは `npx wrangler dev` を直接使う。
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));
const test = process.argv.includes('--test');
const PORT = Number(process.env.PORT ?? (test ? 8872 : 8871));
const BASE = `http://localhost:${PORT}`;
const WRANGLER = path.resolve('node_modules/wrangler/bin/wrangler.js');
const dir = mkdtempSync(path.join(tmpdir(), 'tracker-'));
const persist = test ? dir : path.resolve('.wrangler/dev');
mkdirSync(persist, { recursive: true });

const conf = JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
for (const k of ['$schema', 'triggers', 'ai']) delete conf[k];
conf.main = path.resolve(conf.main);
conf.assets.directory = path.resolve(conf.assets.directory);
conf.d1_databases[0].database_id = 'local';
conf.d1_databases[0].migrations_dir = path.resolve('migrations');
conf.vars = { INGEST_SECRET: 'dev-ingest', READ_API_TOKEN: 'dev-read', SETTINGS_PASSWORD: 'dev-password' };
const file = path.join(dir, 'wrangler.json');
writeFileSync(file, JSON.stringify(conf));

const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
const wr = (...args) => execFileSync(process.execPath, [WRANGLER, ...args, '--local', '--persist-to', persist, '-c', file], { stdio: 'pipe', env });
wr('d1', 'migrations', 'apply', 'DB');
const seed = path.join(dir, 'seed.sql');
writeFileSync(seed, execFileSync(process.execPath, ['scripts/seed.mjs']));
wr('d1', 'execute', 'DB', '--file', seed);

const dev = spawn(process.execPath, [WRANGLER, 'dev', '--local', '--port', String(PORT), '--inspector-port', String(PORT + 1000), '--persist-to', persist, '-c', file], {
  stdio: test ? 'pipe' : 'inherit',
  detached: process.platform !== 'win32',
  env,
});
let log = '';
dev.stdout?.on('data', (d) => (log += d));
dev.stderr?.on('data', (d) => (log += d));
const stop = () => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(dev.pid), '/t', '/f'], { stdio: 'ignore' });
    else process.kill(-dev.pid, 'SIGTERM');
  } catch {
    // もういない
  }
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // Windows で掴まれたまま。一時フォルダなので放っておく
  }
};
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => (stop(), process.exit(0)));
if (test) {
  let up = false;
  let dead = false;
  dev.on('exit', () => (dead = true));
  for (let i = 0; i < 200 && !up && !dead; i++) {
    up = await fetch(`${BASE}/accounts`, { headers: { authorization: 'Bearer dev-ingest' } }).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 300));
  }
  let code = 1;
  if (!up) console.error('起動しない');
  else code = await new Promise((r) => spawn(process.execPath, ['--test', 'test/api.e2e.mjs'], { stdio: 'inherit', env: { ...process.env, BASE } }).on('exit', r));
  if (code) console.error(log.slice(-4000));
  stop();
  process.exit(code);
}
