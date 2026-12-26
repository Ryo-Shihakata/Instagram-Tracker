# Instagram-Tracker

複数の Instagram アカウント(YouTube も可)のフォロワー数と投稿ごとの指標を定期取得し、Cloudflare (Workers + D1) に蓄積して推移を見られるようにするトラッカー。

## 概要

SNS 運用では「フォロワーがいつ増減したか」「どの投稿が伸びたか」を後から振り返りたくなりますが、公式の画面では他アカウントを含めた時系列を一覧しにくく、履歴も残りません。

このリポジトリは次のように解決します。

- 自宅サーバー上の Python 製 collector が 1 日数回、フォロワー数と最新投稿の公開指標を取得する (Instagram の住宅 IP 以外からの取得はブロックされやすいため、取得だけは自宅側で行う)
- 取得結果は collector のローカル SQLite に必ず記録(バックアップ兼 outbox)し、同時に Cloudflare Workers の `/ingest` へ送る
- Workers (Hono) + D1 がデータを保持し、ダッシュボード・API・日次レポートを提供する

collector と worker の境界は HTTP API だけで、互いのコードには依存しません。

## 主な機能

- フォロワー数の時系列取得とグラフ・表表示(複数アカウント)
- 投稿ごとの指標(いいね・コメント・再生数など)の取得と一覧。反応率などの割合、中央値との比較、投稿後の伸びも見られる
- 管理しているアカウントは公式 Instagram Graph API でリーチ・保存数などのインサイトも取得
- プラグイン式の取得機構 (`platforms/`: Instagram 未ログイン取得 / Instagram Graph API / YouTube)
- 急変動・投稿の急伸・取得停止を「イベント」として D1 に保存し、ダッシュボード表示と `GET /api/events` で外部提供。通知チャネルのアダプタ (Discord / LINE / Teams) を用意
- 日次・週次・月次レポート(A4 印刷対応)と分析(前期間比較・トレンド・成長予測・コンテンツのテーマ別集計・オーディエンス表示)。講評は Workers AI で生成し、設定で Anthropic API に切り替え可能
- 取得時の礼儀ルール(ばらつき付き待機、全滅時の即中断、リトライ最大 1 回)
- D1 の無料枠に収めるための工夫(データが変わるまで応答をキャッシュ、変わった分だけ書き込み)
- ログ・エラー文からのアクセストークンの伏せ字化

## 技術スタック

| 領域 | 使用技術 |
|------|----------|
| collector | Python 3.12+ / uv / curl-cffi / httpx / SQLite / Docker / systemd timer |
| worker | TypeScript / Hono / Cloudflare Workers / D1 / Cron Triggers / Workers AI |
| テスト | pytest (pytest-asyncio, respx) / vitest / node:test (ローカルの Worker を立てて叩く e2e) |
| CI/CD | GitHub Actions (Worker は Cloudflare へ、collector は rsync + ssh で配備) |

## アーキテクチャ

```mermaid
flowchart LR
  subgraph home[自宅サーバー Docker]
    T[systemd timer] --> C[collector]
    C --> L[(ローカル SQLite)]
  end
  C -- "HTTPS + Bearer" --> I[Workers /ingest]
  subgraph cf[Cloudflare]
    I --> D[(D1)]
    D --> A["/api/series /api/posts /api/events"]
    D --> UI[ダッシュボード]
    CR[Cron] --> R[レポート / 鮮度点検]
    R --> D
  end
```

## セットアップと起動

前提: Node.js 22 以上、Python 3.12+、[uv](https://docs.astral.sh/uv/)、Cloudflare アカウント。

### worker

```bash
cd worker
npm ci
npm run dev                  # 架空のデータ入りで http://localhost:8871 に立つ(Cloudflare のアカウント不要)
npm run typecheck
npm test
npm run test:e2e
```

本番に出すとき:

1. `npx wrangler d1 create instagram-tracker` で出た ID を `wrangler.jsonc` の `database_id` に書き、`REPORT_BASE_URL` を自分の URL にする
2. `migrations/0002_seed_accounts.sql` の `example_account` などを、見たいアカウントに書き換える(後から設定画面でも変えられる)
3. `npm run deploy`(マイグレーションを当ててから公開する)
4. `npx wrangler secret put` で `INGEST_SECRET`・`READ_API_TOKEN`・`SETTINGS_PASSWORD` を入れる

> **公開範囲に注意**: `SETTINGS_PASSWORD` を入れないと、設定(アカウントの追加・削除)は誰でも変えられます。
> 入れても守られるのは設定の変更だけで、ダッシュボードの閲覧は URL を知っていれば誰でもできます。
> リーチやフォロワー属性を見せたくない場合は、Cloudflare Access などを前に置いてください([docs/settings-auth.md](docs/settings-auth.md))。

### collector

```bash
cd collector
uv sync
uv run pytest                                  # 実ネットワークを使わないテスト
uv run python -m collector.main --dry-run      # モック値でローカル保存のみ
cp .env.example .env                           # WORKERS_BASE_URL / INGEST_SECRET などを設定
uv run python -m collector.main                # 本番相当(実取得・送信)
```

本番は Docker Compose + systemd timer (`deploy/systemd/`) で定期実行します。GitHub Actions の設定は [docs/ci-cd.md](docs/ci-cd.md)、設定値は `<your-subdomain>` などのプレースホルダを自分の環境の値に置き換えてください。

## ディレクトリ構成

```
collector/        Python 取得器 (src/collector/platforms がプラグイン、tests と fixtures)
worker/           Hono + D1 (src/routes, src/lib, migrations, scripts, test, public)
scripts/          運用スクリプト (ローカル SQLite から D1 を復旧する等)とそのテスト
deploy/systemd/   collector の timer / service
docs/             実装計画書・各機能の計画書・CI/CD 手順
.github/workflows テストと、Worker / collector のデプロイ(既定では push しても動かない)
CLAUDE.md         Claude Code 向けプロジェクト指示
```

## Claude Code での開発

このリポジトリは Claude Code と「計画 → 実装 → 検証」の順で作りました。

- **計画**: [docs/implementation-plan.md](docs/implementation-plan.md) に設計判断(取得場所、保存先、頻度、ログイン方針など)を決定事項として先に確定。機能追加ごとに計画書も書いている ([dashboard-v3-plan.md](docs/dashboard-v3-plan.md)、[insights-reports-plan.md](docs/insights-reports-plan.md))
- **CLAUDE.md**: 「実装前に計画書を読む」「決定事項を勝手に再解釈しない」「取得の礼儀ルールを守る」「パース処理には固定フィクスチャのテストを付ける」といった規約を記載
- **実装**: worker と collector は境界が HTTP API だけなので、独立したパーツとして分担して進められる構成
- **検証**: collector には JSON の固定フィクスチャによるパーステスト、`/ingest` の統合テスト、トークン更新・取得対象選択などの pytest がある。worker には、本番と同じマイグレーションを当てた SQLite で集計を確かめる単体テストと、ローカルに Worker を立てて認証・キャッシュ・書き込みを確かめる e2e がある

## ライセンス

未定
