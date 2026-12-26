-- UNIQUE (account_id, collected_at) が同じ索引を持っている。二重だと 1 行足すたびに書き込みが 1 行増える
DROP INDEX IF EXISTS idx_snapshots_account_time;
