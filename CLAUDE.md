# CLAUDE.md — Instagram-Tracker

## プロジェクト概要

SNS フォロワー推移トラッカー。自宅サーバー(Ubuntu+Docker)の Python collector が
Instagram 等を未ログイン取得し、Cloudflare Workers(Hono)+D1 に蓄積、
Workers 上のダッシュボードでグラフ表示する。

**実装前に必ず [docs/implementation-plan.md](docs/implementation-plan.md) を読むこと。**
設計判断(§1 決定事項)は grill-me で合意済み。勝手に再解釈しない。

## 構成

- `worker/` — TypeScript + Hono + D1。API 契約は計画書 §5.5、スキーマは §4.1
- `collector/` — Python (uv 管理) + Scrapling。プラグイン式 collector (§5.1)
- 両者の境界は HTTP API のみ。worker と collector は互いのコードに依存しない

## 試験

- `worker/`: `npm run typecheck`・`npm test`(単体)・`npm run test:e2e`(ローカルの D1 で立てて叩く。ポート 8872)。手元で見るのは `npm run dev`
- `collector/`: `uv run pytest`

## D1 の使用量を増やさないための決まり

無料プランの上限は1日に読み500万行・書き10万行。

- 読み取りの応答は `worker/src/lib/cache.ts` が覚える。鍵に「データの版」(`settings` の `data_version`)が入っている。**読み取りに出るデータを変える処理を足したら `bumpDataVersion` を呼ぶ**。D1 を手で直したときは最長1時間古いまま
- 日ごとの値は `lib/dayEnds.ts` で最後の行だけを引く。期間の行を全部読んで JS で間引かない
- 投稿は変わった列だけ書く(`lib/ingestPosts.ts`)。行が無い時刻は「前の行と同じ」と読む
- SQL を足したら、本番に近い行数で `rows_read` を見る

## 規約

- コミット: Conventional Commits (`feat:` `fix:` など)。要約1行、本文日本語可
- 秘密情報 (`.env`, secret) はコミット禁止。`.env.example` のみ
- Instagram 取得の礼儀ルール (§5.2: jitter、全滅即中断、リトライ最大1回) は必ず守る
- パース処理には固定フィクスチャのユニットテストを必ず付ける
