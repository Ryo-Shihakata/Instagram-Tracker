# collector

SNS フォロワー推移トラッカーの自宅サーバー側コンポーネント。Instagram(未ログイン) /
YouTube(公式 API) からフォロワー数+最新12投稿の公開指標を取得し、ローカル SQLite に
記録しつつ Cloudflare Workers の `/ingest` へ送信する。設計の全体像・データモデル・
API 契約は `docs/implementation-plan.md`(リポジトリルート) を参照。

## ローカル開発 (Windows/macOS/Linux 共通)

```bash
cd collector
uv sync                 # 依存インストール (venv は collector/.venv に作られる)
uv run pytest           # ユニット/統合テスト (実ネットワークアクセスなし)
uv run pytest ../scripts/tests   # scripts/resync_d1_from_local.py のテスト

# ドライラン (モック値でローカル SQLite に保存するだけ。送信なし)
uv run python -m collector.main --dry-run

# 本番相当のラン (WORKERS_BASE_URL / INGEST_SECRET が必須)
cp .env.example .env    # 値を埋める
set -a && source .env && set +a   # .env を環境変数として読み込む (bash の場合)
uv run python -m collector.main
```

`--dry-run` 以外の本番ランは Instagram に実アクセスするため、開発機では
`--dry-run` かフィクスチャ経由のテストだけに留めること。

## ステルスブラウザ (手段3) を有効化する場合

既定では入れていない (`playwright`/`patchright` 等の重い依存とブラウザバイナリの
別途インストールが必要になるため)。有効化する場合のみ:

```bash
uv sync --extra stealth
uv run python -m scrapling install    # ブラウザバイナリ導入
```

そのうえで環境変数 `IG_ENABLE_STEALTH` を有効にすると、手段1が失敗したアカウントだけ手段3で取り直す
(`.env.example` 参照)。Docker イメージには最初から入っている。

## Docker での実行

```bash
cd collector
cp .env.example .env    # 値を埋める
docker compose build
docker compose run --rm collector            # ドライランではなく本番ラン
docker compose run --rm collector --dry-run  # 動作確認だけしたい場合
```

`./data` ディレクトリがコンテナの `/data` にマウントされ、`LOCAL_DB_PATH=/data/local.sqlite`
(既定値、`.env.example` 参照) がそこに永続化される。

## Ubuntu Server への配置 (systemd timer で1日3回自動実行)

前提: Ubuntu Server 上に Docker / Docker Compose plugin (`docker compose`) が導入済み。

unit ファイルの正本はリポジトリ直下の `deploy/systemd/`（`collector/` の外。実行するマシンの
`/etc/systemd/system/` に置く）。CI は `collector/` だけを VM に同期するので、unit を
変えたときは手で配置し直す。

1. collector を配置する (本番は CI が `~/apps/instagram-tracker/collector/` へ同期する。
   unit の `WorkingDirectory`・`User` はそのパスに合わせてある):
   ```bash
   mkdir -p ~/apps/instagram-tracker
   git clone <this-repo-url> /tmp/sft && cp -r /tmp/sft/collector ~/apps/instagram-tracker/
   cd ~/apps/instagram-tracker/collector
   cp .env.example .env
   $EDITOR .env   # WORKERS_BASE_URL / INGEST_SECRET / YOUTUBE_API_KEY 等を設定
   mkdir -p data
   docker compose build
   ```
2. 動作確認 (1回だけ手動実行):
   ```bash
   docker compose run --rm collector --dry-run
   docker compose run --rm collector
   ```
3. systemd unit を配置する (リポジトリ直下の `deploy/systemd/` から。`User`・
   `WorkingDirectory` が違う環境では編集してから):
   ```bash
   sudo cp deploy/systemd/collector.{service,timer} deploy/systemd/collector-graph.{service,timer} /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now collector.timer collector-graph.timer
   ```
4. 確認:
   ```bash
   systemctl list-timers collector.timer
   sudo systemctl start collector.service   # 即時に1回実行して確認
   journalctl -u collector.service -n 100 --no-pager
   ```

`collector.timer` は 02:15 / 10:15 / 18:15 (マシンのローカルタイムゾーン) に
`RandomizedDelaySec=600` の揺らぎを付けて起動する (docs/implementation-plan.md §8 トラックC3)。
`collector-graph.timer` は毎時45分に managed アカウントだけを Graph API で取る。

全件収集 (25分前後) と毎時の graph-only は時間が重なることがある。どちらも同じ
`data/local.sqlite` を使うので、outbox の送信は `local.sqlite.flush.lock` のファイルロックで
1プロセスずつに絞っている (2026-12 までは重なると同じ送信が二重に届き、収集記録が重複していた)。

1回の実行には上限時間がある (全件 1740秒 / graph-only 840秒。`COLLECTOR_WATCHDOG_SECONDS`
で変更可)。systemd の `TimeoutStartSec` より先に Python 側で終わらせないと、
`docker compose run` だけが殺されてコンテナが残る。

outbox の `sent` は 0=未送信 / 1=送信済み / 2=worker が恒久的に拒否 (400 等。理由は
`last_error`)。拒否された1件が後ろの送信を詰まらせないよう、2 にして先へ進む。

## D1 が失われたときの復旧 (resync)

ローカル SQLite の送信履歴 (outbox) から Workers `/ingest` へ再送し、D1 を再構築できる。
D1 側は UNIQUE 制約 + `ON CONFLICT DO NOTHING` で冪等なので、同じデータを再送しても壊れない。

```bash
cd collector
uv run python ../scripts/resync_d1_from_local.py \
  --local-db /data/local.sqlite \
  --workers-base-url https://<your-worker>.workers.dev \
  --ingest-secret "$INGEST_SECRET" \
  --dry-run     # まず件数だけ確認してから --dry-run を外して本実行する
```

## 計画書との違い

- Instagram の手段2 (HTML 埋め込み抽出) は、値が HTML に入っていなかったため実装していない
  (`platforms/instagram.py` のコメント参照)。手段1の次は手段3へ進む。
- TLS/JA3 偽装は計画書が指定する Scrapling の Fetcher ではなく `curl_cffi` を
  直接使っている (`platforms/instagram.py` 冒頭のコメント参照)。Scrapling の
  非ブラウザ Fetcher が import 時点で playwright/patchright に依存しており、
  重い `fetchers` extra を必須にしてしまうため。
