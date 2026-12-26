-- 2026-12-08 全体見直し(refactor/full-review-2026-12-08)。
--
-- 1. posts.posted_at の形式を揃える。Graph API 経路だけ `2026-12-07T08:28:49+0000` で
--    入っていて、他の経路(`...Z`)と文字列比較の範囲検索で境界がずれていた。
--    以後は ingest 側で `YYYY-MM-DDTHH:MM:SSZ` に正規化する(lib/time.ts)。
UPDATE posts
SET posted_at = substr(posted_at, 1, 19) || 'Z'
-- (D1 は長い GLOB パターンを受け付けないので、長さと末尾で絞る)
WHERE length(posted_at) = 24 AND substr(posted_at, 11, 1) = 'T' AND substr(posted_at, 20) = '+0000';

-- 2. collection_runs の二重登録を消す。毎時の graph-only と1日3回の全件収集が重なると
--    同じ outbox を両方が送っていた(本番で36件)。同じ (account_id, ran_at, status) の
--    最小 id だけ残す。再発は collector 側の送信ロックと1件ずつの送信で防ぐ。
DELETE FROM collection_runs
WHERE id NOT IN (
  SELECT MIN(id) FROM collection_runs GROUP BY account_id, ran_at, status
);

-- 3. 期間指定の投稿検索(レポート・急伸判定・テーマ分類)用。
CREATE INDEX IF NOT EXISTS idx_posts_account_posted ON posts(account_id, posted_at);

-- 4. 設定画面ログインの失敗記録(総当たり対策。lib/uiAuth.ts)。
CREATE TABLE IF NOT EXISTS login_attempts (
  ip           TEXT NOT NULL,
  attempted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts(ip, attempted_at);
