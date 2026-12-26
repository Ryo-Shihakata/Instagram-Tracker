-- 投稿一覧で「insights(reach 等)が入っている最後の行」を1回の探索で引くための部分インデックス。
-- 毎時の graph-only 収集は直近の投稿にしか insights を取らないので、古い投稿は
-- 最新の行の reach が NULL になる(worker/src/lib/queries.ts getPostsWithLatest)。
CREATE INDEX IF NOT EXISTS idx_ps_insights ON post_snapshots(post_id, collected_at) WHERE reach IS NOT NULL;
