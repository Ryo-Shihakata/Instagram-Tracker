import type { AccountRow } from './accounts';
import type { EventRow } from './queries';
import { KUMO_TOKENS, KUMO_BASE, headMeta, SW_REGISTER, logoImg, icon } from './theme';

export interface DashboardData {
  accounts: AccountRow[];
  events: EventRow[];
  defaultAccountId: number;
}

/** レポート導線アイコン(theme.ts の icon() には無いため本ファイル内に持つ。reportHtml.ts の PRINT_ICON と同じ流儀)。 */
const REPORT_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h8l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M15 3v5h5"/><path d="M8.5 12h7M8.5 15.5h7M8.5 9h3"/></svg>`;

/**
 * Instagram-Tracker ダッシュボード(v4)。Kumo デザイン言語 + Noto Sans JP + PWA。
 *
 *   概要        : アカウント別(KPI×4 + フォロワー面 + いいね多系列 + 増減バー)/
 *                 「全アカウント」選択時は全アカウントの増減サマリー一覧 + 期間純増の比較
 *   投稿別分析  : サムネイル(/img プロキシ)+ 全文キャプション + 指標。managed は reach/saved も
 *   オーディエンス: Graph API 連携後に有効化するプレースホルダ
 *   設定        : アカウント管理(handle/display_name/active/managed の編集 + 追加 + 削除)
 *   イベント    : 異常イベント一覧
 *
 * データは同一オリジン /ui/*(トークン非埋込)から取得。チャートは手書き SVG(dataviz 準拠)。
 */
export function renderDashboardHtml(data: DashboardData): string {
  const embedded = JSON.stringify(data).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ja">
<head>
${headMeta('Instagram-Tracker')}
<style>
${KUMO_TOKENS}
${KUMO_BASE}
${CSS}
</style>
</head>
<body>
<div class="layout">
  <aside class="sidebar">
    <div class="brand">${logoImg(26)}<span class="brand-name">Instagram-Tracker</span></div>
    <nav id="nav">
      <button class="nav-item active" data-view="overview">${icon('overview')}<span class="nl">概要</span><span class="ns">概要</span></button>
      <button class="nav-item" data-view="posts">${icon('posts')}<span class="nl">投稿別分析</span><span class="ns">投稿</span></button>
      <button class="nav-item" data-view="audience">${icon('audience')}<span class="nl">オーディエンス</span><span class="ns">属性</span></button>
      <button class="nav-item" data-view="events">${icon('events')}<span class="nl">イベント</span><span class="ns">イベント</span></button>
      <button class="nav-item" data-view="settings">${icon('settings')}<span class="nl">設定</span><span class="ns">設定</span></button>
      <a class="nav-item" href="/ui/report" target="_blank" rel="noreferrer">${REPORT_ICON}<span class="nl">レポート</span><span class="ns">レポート</span></a>
    </nav>
  </aside>

  <main class="main">
    <header class="topbar">
      <div class="topbar-controls">
        <label class="ctl">アカウント
          <select id="account-select"></select>
        </label>
        <label class="ctl">期間
          <select id="period-select">
            <option value="7">直近7日</option>
            <option value="30" selected>直近30日</option>
            <option value="90">直近90日</option>
            <option value="9999">全期間</option>
          </select>
        </label>
      </div>
      <a class="btn btn-ghost" id="monitor-link" href="/monitor" target="_blank" rel="noreferrer">${icon('monitor', 16)}<span>モニターモード</span></a>
    </header>

    <!-- 概要 -->
    <section class="view" id="view-overview">
      <!-- 単一アカウント -->
      <div id="overview-single">
        <div class="kpi-grid" id="kpi-grid"></div>
        <div class="chart-row">
          <section class="card chart-card">
            <div class="card-head">
              <h2>フォロワー推移</h2>
              <div class="seg" id="bucket-seg">
                <button data-bucket="day" class="active">日次</button>
                <button data-bucket="week">週次</button>
                <button data-bucket="month">月次</button>
              </div>
            </div>
            <div class="chart-host" id="chart-followers"></div>
          </section>
          <section class="card chart-card">
            <div class="card-head">
              <h2>いいねの伸び</h2>
              <span class="hint">直近6投稿・投稿からの経過</span>
            </div>
            <div class="legend" id="likes-legend"></div>
            <div class="chart-host" id="chart-likes"></div>
          </section>
        </div>
        <section class="card chart-card">
          <div class="card-head">
            <h2>フォロワー増減数の推移</h2>
            <span class="legend-inline"><i class="sw sw-up"></i>増 <i class="sw sw-down"></i>減</span>
          </div>
          <div class="chart-host" id="chart-diff"></div>
        </section>
      </div>

      <!-- 全アカウント -->
      <div id="overview-all" class="hidden">
        <div class="card-head all-head"><h2>全アカウントの増減</h2><span class="hint" id="all-hint"></span></div>
        <div class="account-grid" id="account-grid"></div>
        <section class="card chart-card">
          <div class="card-head"><h2>アカウント別 期間純増</h2><span class="legend-inline"><i class="sw sw-up"></i>増 <i class="sw sw-down"></i>減</span></div>
          <div class="chart-host" id="chart-accounts-net"></div>
        </section>
      </div>
    </section>

    <!-- 投稿別分析 -->
    <section class="view hidden" id="view-posts">
      <section class="card posts-card">
        <div class="card-head">
          <h2>投稿別分析</h2>
          <div class="posts-tools">
            <div class="seg" id="posts-type-seg">
              <button data-type="all" class="active">すべて</button>
              <button data-type="feed">画像・複数枚</button>
              <button data-type="video">リール</button>
            </div>
            <label class="sort-ctl">並べ替え
              <select id="posts-sort"></select>
            </label>
          </div>
        </div>
        <div class="posts-median" id="posts-median"></div>
        <div id="posts-table" class="ptable"></div>
      </section>
    </section>

    <!-- オーディエンス -->
    <section class="view hidden" id="view-audience">
      <section class="card placeholder" id="audience-placeholder">
        <h2>オーディエンス(性別・年齢)</h2>
        <p class="ph-lead">性別・年齢の属性サマリーは公開データでは取得できません。</p>
        <p class="ph-sub">管理アカウント(example_account)で Instagram Graph API を連携後に有効化されます。</p>
        <div class="ph-box">Graph API 連携後に有効化</div>
      </section>
      <div id="audience-content" class="hidden">
        <p class="hint" id="audience-collected"></p>
        <div class="chart-row">
          <section class="card chart-card">
            <div class="card-head"><h2>年齢分布</h2></div>
            <div class="chart-host" id="chart-audience-age"></div>
          </section>
          <section class="card chart-card">
            <div class="card-head"><h2>性別分布</h2></div>
            <div class="chart-host" id="chart-audience-gender"></div>
          </section>
        </div>
        <section class="card">
          <div class="card-head"><h2>都市(トップ10)</h2></div>
          <div class="table-wrap"><table id="audience-city-table"></table></div>
        </section>
        <section class="card chart-card">
          <div class="card-head"><h2>アクティブな時間帯</h2></div>
          <div class="chart-host" id="chart-audience-hours"></div>
          <p class="ph-sub" id="audience-hours-note" hidden>Instagramからまだ提供されていません。</p>
        </section>
      </div>
    </section>

    <!-- 設定(アカウント管理)。v11: SETTINGS_PASSWORD 設定時はパスワードロック -->
    <section class="view hidden" id="view-settings">
      <section class="card" id="settings-lock" hidden>
        <div class="card-head"><h2>設定のロック解除</h2><span class="hint">設定の変更にはパスワードが必要です</span></div>
        <form id="settings-lock-form" class="goal-form">
          <input type="password" id="settings-password" placeholder="パスワード" autocomplete="current-password" required />
          <button type="submit" class="btn btn-primary">${icon('check', 15)}解除</button>
          <span class="hint" id="settings-lock-status"></span>
        </form>
      </section>
      <div id="settings-content">
      <section class="card">
        <div class="card-head"><h2>アカウント管理</h2><span class="hint">handle・表示名・active・managed を編集できます</span></div>
        <form id="add-account-form" class="add-account-form">
          <select name="platform_id" required>
            <option value="instagram">instagram</option>
            <option value="youtube">youtube</option>
          </select>
          <input name="handle" placeholder="handle" required />
          <input name="display_name" placeholder="表示名(任意)" />
          <label class="mini-check"><input type="checkbox" name="managed" /> managed</label>
          <button type="submit" class="btn btn-primary">${icon('plus', 15)}追加</button>
        </form>
        <div class="table-wrap">
          <table id="accounts-table"></table>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h2>フォロワー目標</h2><span class="hint">達成予測・レポートの目標到達日の計算に使われます</span></div>
        <form id="goal-form" class="goal-form">
          <label class="ctl">フォロワー目標(人)
            <input type="number" id="goal-input" name="goal" min="0" step="1" placeholder="例: 1000" />
          </label>
          <button type="submit" class="btn btn-primary">${icon('check', 15)}保存</button>
          <span class="hint" id="goal-status"></span>
        </form>
      </section>
      </div>
    </section>

    <!-- イベント -->
    <section class="view hidden" id="view-events">
      <section class="card">
        <div class="card-head"><h2>イベント</h2></div>
        <div id="events-list" class="events-list"></div>
      </section>
    </section>
  </main>
</div>

<div id="tooltip" class="tooltip" hidden></div>

<script>
window.__DATA__ = ${embedded};
${JS}
</script>
${SW_REGISTER}
</body>
</html>`;
}

const CSS = `
.layout { display: flex; min-height: 100vh; min-height: 100dvh; }
.sidebar {
  width: 216px; flex-shrink: 0;
  background: var(--k-base); border-right: 1px solid var(--k-line);
  padding: 1.1rem 0.7rem; position: sticky; top: 0; height: 100vh; height: 100dvh;
}
.brand { display: flex; align-items: center; gap: 0.5rem; font-weight: 800; font-size: 0.98rem; padding: 0.1rem 0.5rem 1.1rem; white-space: nowrap; }
#nav { display: flex; flex-direction: column; gap: 0.15rem; }
.nav-item {
  display: flex; align-items: center; gap: 0.6rem;
  text-align: left; background: transparent; color: var(--k-text-subtle); text-decoration: none;
  border: none; border-radius: var(--radius); padding: 0.55rem 0.7rem; font-size: 0.9rem;
}
.nav-item svg { flex-shrink: 0; }
.nav-item:hover { background: var(--k-recessed); color: var(--k-text); }
.nav-item.active { background: var(--k-recessed); color: var(--k-text); font-weight: 700; }
.main { flex: 1; min-width: 0; padding: 1.25rem 1.5rem 3rem; max-width: 1240px; padding-bottom: calc(3rem + env(safe-area-inset-bottom)); }
.topbar { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; margin-bottom: 1.25rem; }
.topbar-controls { display: flex; gap: 1rem; flex-wrap: wrap; }
.ctl { display: flex; flex-direction: column; font-size: 0.7rem; color: var(--k-text-subtle); gap: 0.2rem; }
#monitor-link { text-decoration: none; }
.view { display: flex; flex-direction: column; gap: 1.25rem; }
.hidden { display: none; }
#overview-single, #overview-all { display: flex; flex-direction: column; gap: 1.25rem; }
#overview-single.hidden, #overview-all.hidden { display: none; }
.all-head { margin-bottom: 0; }

/* KPI カード */
.kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1rem; }
.kpi { background: var(--k-base); border: 1px solid var(--k-line); border-radius: var(--radius-lg); padding: 0.9rem 1rem; display: flex; flex-direction: column; gap: 0.3rem; min-width: 0; box-shadow: var(--shadow-sm); }
.kpi-label { font-size: 0.78rem; color: var(--k-text-subtle); }
.kpi-value { font-size: 1.7rem; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.kpi-value.up { color: var(--up); } .kpi-value.down { color: var(--down); } .kpi-value.net { color: var(--violet); }
.kpi-badge { font-size: 0.75rem; font-weight: 600; display: inline-flex; align-items: center; gap: 0.25rem; }
.kpi-badge.up { color: var(--up); } .kpi-badge.down { color: var(--down); } .kpi-badge.muted { color: var(--k-text-subtle); }
.kpi-spark { height: 34px; margin-top: 0.1rem; }

.chart-row { display: grid; grid-template-columns: 1fr 1fr; gap: 1.25rem; }
.chart-host { width: 100%; }
.seg { display: inline-flex; border: 1px solid var(--k-line); border-radius: var(--radius-sm); overflow: hidden; }
.seg button { background: transparent; color: var(--k-text-subtle); border: none; padding: 0.32rem 0.65rem; font-size: 0.8rem; }
.seg button.active { background: var(--k-interactive); color: #fff; }
.legend { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-bottom: 0.4rem; }
.legend .lg { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.76rem; color: var(--k-text-subtle); }
.legend .lg i { width: 12px; height: 3px; border-radius: 2px; display: inline-block; }
.legend-inline { font-size: 0.78rem; color: var(--k-text-subtle); display: inline-flex; align-items: center; gap: 0.3rem; }
.legend-inline .sw { width: 12px; height: 12px; border-radius: 3px; display: inline-block; margin-left: 0.4rem; }
.sw-up { background: var(--up); } .sw-down { background: var(--down); }

/* 全アカウントカード */
.account-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 1rem; }
.acc-card { background: var(--k-base); border: 1px solid var(--k-line); border-radius: var(--radius-lg); padding: 0.85rem 0.95rem; display: flex; flex-direction: column; gap: 0.35rem; box-shadow: var(--shadow-sm); cursor: pointer; }
.acc-card:hover { border-color: var(--k-line-strong); }
.acc-name { font-weight: 700; font-size: 0.92rem; display: flex; align-items: center; gap: 0.35rem; }
.acc-plat { font-size: 0.66rem; color: var(--k-text-subtle); border: 1px solid var(--k-line); border-radius: 4px; padding: 0 0.25rem; }
.acc-followers { font-size: 1.4rem; font-weight: 800; font-variant-numeric: tabular-nums; }
.acc-deltas { display: flex; gap: 0.75rem; font-size: 0.76rem; }
.acc-deltas b { font-variant-numeric: tabular-nums; }
.acc-up { color: var(--up); } .acc-down { color: var(--down); }
.acc-spark { height: 30px; }

/* 投稿別分析 */
.posts-card { padding-bottom: 0.4rem; }
.posts-tools { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
.sort-ctl { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.78rem; color: var(--k-text-subtle); }
.sort-ctl select { padding: 0.3rem 0.5rem; font-size: 0.82rem; }
.posts-median { display: flex; flex-wrap: wrap; gap: 0.2rem 1.1rem; font-size: 0.8rem; color: var(--k-text-subtle); padding: 0.55rem 0.1rem 0.75rem; border-bottom: 1px solid var(--k-line); }
.posts-median b { color: var(--k-text); font-variant-numeric: tabular-nums; font-weight: 700; }
.posts-median .pm-title { color: var(--k-text); font-weight: 700; }
.ptable { --cols: 1fr; }
.prow { display: grid; grid-template-columns: minmax(0, 1fr) var(--cols); align-items: center; border-bottom: 1px solid var(--k-line); }
.prow.phead { position: sticky; top: 0; z-index: 2; background: var(--k-base); font-size: 0.74rem; color: var(--k-text-subtle); font-weight: 600; }
.phead .pc { padding: 0.55rem 0.5rem; text-align: right; cursor: pointer; user-select: none; white-space: nowrap; }
.phead .pc:first-child { text-align: left; cursor: default; }
.phead .pc.sorted { color: var(--k-text); }
.phead .pc.sorted::after { content: " ↓"; }
.phead .pc.sorted.asc::after { content: " ↑"; }
.prow.pitem { cursor: pointer; }
.prow.pitem:hover { background: var(--k-recessed); }
.prow.pitem.open { background: var(--k-recessed); }
.pc { min-width: 0; }
.pc-post { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 0.7rem; align-items: center; padding: 0.55rem 0.5rem 0.55rem 0.1rem; }
.pthumb { width: 52px; height: 52px; border-radius: var(--radius-sm); object-fit: cover; background: var(--k-recessed); display: block; }
.pcap { font-size: 0.84rem; line-height: 1.35; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.psub { font-size: 0.72rem; color: var(--k-text-subtle); margin-top: 0.15rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-num { position: relative; text-align: right; padding: 0.55rem 0.5rem; font-variant-numeric: tabular-nums; font-size: 0.86rem; font-weight: 600; }
.pc-num .bar { position: absolute; right: 0.5rem; bottom: 0.4rem; height: 3px; border-radius: 2px; background: var(--k-interactive); opacity: 0.35; }
.pc-num .na { color: var(--k-text-inactive); font-weight: 400; }
.pc-num .ml { display: none; }
.pmore { text-align: center; padding: 0.8rem 0 0.4rem; }

/* 投稿の詳細 */
.pdetail { border-bottom: 1px solid var(--k-line); background: var(--k-canvas); padding: 1rem 0.9rem 1.1rem; display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 1.25rem; }
.pd-img { width: 100%; aspect-ratio: 4 / 5; object-fit: cover; border-radius: var(--radius); background: var(--k-recessed); display: block; }
.pd-meta { font-size: 0.78rem; color: var(--k-text-subtle); margin: 0.6rem 0 0.4rem; line-height: 1.6; }
.pd-cap { font-size: 0.82rem; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 16rem; overflow: auto; }
.pd-body { min-width: 0; display: flex; flex-direction: column; gap: 1rem; }
.pd-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); background: var(--k-base); border: 1px solid var(--k-line); border-radius: var(--radius); overflow: hidden; }
.tile { padding: 0.6rem 0.75rem; min-width: 0; box-shadow: 1px 0 0 var(--k-line), 0 1px 0 var(--k-line); }
.tile-l { font-size: 0.72rem; color: var(--k-text-subtle); }
.tile-v { font-size: 1.3rem; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.25; letter-spacing: -0.01em; }
.tile-c { font-size: 0.72rem; font-variant-numeric: tabular-nums; color: var(--k-text-subtle); }
.tile-c.hi { color: var(--up); font-weight: 700; } .tile-c.lo { color: var(--down); }
.tile.rate .tile-v { font-size: 1.1rem; }
.pd-sec-head { display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
.pd-sec-head h3 { margin: 0; font-size: 0.86rem; }
.chips { display: flex; flex-wrap: wrap; gap: 0.3rem; }
.chip { background: var(--k-base); border: 1px solid var(--k-line); color: var(--k-text-subtle); border-radius: var(--radius-sm); padding: 0.22rem 0.55rem; font-size: 0.76rem; }
.chip.active { border-color: var(--k-interactive); color: var(--k-interactive); font-weight: 700; }
.pd-chart { background: var(--k-base); border: 1px solid var(--k-line); border-radius: var(--radius); padding: 0.4rem 0.3rem 0.1rem; }
.pd-early { width: 100%; font-size: 0.8rem; }
.pd-early th, .pd-early td { padding: 0.35rem 0.45rem; }
.pd-early td { font-variant-numeric: tabular-nums; }
.pd-foot { font-size: 0.72rem; color: var(--k-text-subtle); }

/* イベント */
.events-list { display: flex; flex-direction: column; gap: 0.6rem; }
.event-item { border: 1px solid var(--k-line); border-radius: var(--radius); padding: 0.65rem 0.85rem; display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; }
.event-meta { font-size: 0.76rem; color: var(--k-text-subtle); margin-top: 0.15rem; }
.event-item.acked { opacity: 0.5; }

/* アカウント管理 */
.add-account-form { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; margin-bottom: 1rem; }
.mini-check { font-size: 0.8rem; color: var(--k-text-subtle); display: inline-flex; align-items: center; gap: 0.25rem; }
#accounts-table td .edit-input { width: 100%; min-width: 90px; }
.row-actions { display: inline-flex; gap: 0.35rem; }

/* フォロワー目標 */
.goal-form { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; }
.goal-form input[type="number"] { width: 10rem; }

/* オーディエンス */
#audience-content { display: flex; flex-direction: column; gap: 1.25rem; }
#audience-content.hidden { display: none; }
#audience-collected { margin: 0; }
#audience-city-table td:nth-child(2), #audience-city-table td:nth-child(3) { text-align: right; }

/* プレースホルダ */
.placeholder .ph-lead { font-size: 0.95rem; margin: 0.3rem 0; }
.placeholder .ph-sub { font-size: 0.85rem; color: var(--k-text-subtle); margin: 0 0 1rem; }
.ph-box { border: 1px dashed var(--k-line-strong); border-radius: var(--radius-lg); padding: 2.5rem; text-align: center; color: var(--k-text-subtle); font-size: 0.9rem; }

/* ツールチップ */
.tooltip { position: fixed; z-index: 20; pointer-events: none; background: var(--k-base); color: var(--k-text); border: 1px solid var(--k-line); border-radius: var(--radius-sm); padding: 0.4rem 0.55rem; font-size: 0.78rem; box-shadow: var(--shadow); max-width: 240px; }
.tooltip .tt-row { display: flex; align-items: center; gap: 0.35rem; white-space: nowrap; }
.tooltip .tt-row i { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
.tooltip .tt-title { font-weight: 600; margin-bottom: 0.15rem; }
.tooltip b { font-variant-numeric: tabular-nums; }
.loading { color: var(--k-text-subtle); font-size: 0.85rem; padding: 1rem 0; }

@media (max-width: 900px) {
  .kpi-grid { grid-template-columns: repeat(2, 1fr); }
  .chart-row { grid-template-columns: 1fr; }
  .sidebar { width: 60px; padding: 1.1rem 0.4rem; }
  .brand-name { display: none; }
  .nav-item span { display: none; }
  .nav-item { justify-content: center; padding: 0.6rem 0.2rem; }
  .pdetail { grid-template-columns: 200px minmax(0, 1fr); }
  .main { padding: 1rem 1rem 3rem; }
}
.nav-item .ns { display: none; }

/* スマホ: サイドバーを下部タブにし、投稿の表をカードにする */
@media (max-width: 700px) {
  .layout { display: block; }
  .sidebar {
    position: fixed; left: 0; right: 0; bottom: 0; top: auto; z-index: 30;
    width: 100%; height: auto; padding: 0.25rem 0.25rem calc(0.25rem + env(safe-area-inset-bottom));
    border-right: none; border-top: 1px solid var(--k-line);
  }
  .brand { display: none; }
  #nav { flex-direction: row; justify-content: space-around; gap: 0; }
  .nav-item, .nav-item:hover { flex: 1; flex-direction: column; gap: 0.15rem; padding: 0.4rem 0.1rem; font-size: 0.66rem; background: transparent; justify-content: center; align-items: center; }
  .nav-item.active { background: var(--k-recessed); color: var(--k-text); }
  .nav-item .nl { display: none; }
  .nav-item .ns { display: inline; }
  .main { padding: 0.75rem 0.75rem calc(5rem + env(safe-area-inset-bottom)); }
  .topbar { margin-bottom: 0.9rem; }
  .topbar-controls { width: 100%; gap: 0.6rem; flex-wrap: nowrap; }
  .topbar-controls .ctl { flex: 1; min-width: 0; }
  .topbar-controls select { width: 100%; }
  #monitor-link { display: none; }
  .card { padding: 0.85rem 0.8rem; }
  .kpi-grid { gap: 0.6rem; }
  .kpi { padding: 0.7rem 0.75rem; }
  .kpi-value { font-size: 1.45rem; }
  .view, #overview-single, #overview-all { gap: 0.9rem; }

  .posts-tools { width: 100%; justify-content: space-between; }
  .phead { display: none !important; }
  .prow.pitem { grid-template-columns: repeat(4, minmax(0, 1fr)); padding: 0.6rem 0 0.5rem; }
  .prow.pitem .pc-post { grid-column: 1 / -1; padding: 0 0 0.35rem; }
  .prow.pitem .pc-num { text-align: left; padding: 0.15rem 0.3rem 0.15rem 0; display: flex; flex-direction: column; font-size: 0.92rem; }
  .prow.pitem .pc-num.nomob { display: none; }
  .pc-num .ml { display: block; font-size: 0.66rem; color: var(--k-text-subtle); font-weight: 400; }
  .pc-num .bar { display: none; }
  .pdetail { grid-template-columns: 1fr; padding: 0.85rem 0.1rem 1rem; gap: 0.9rem; }
  .pd-media { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 0.75rem; }
  .pd-img { aspect-ratio: 1; }
  .pd-meta { margin-top: 0; }
  .pd-cap { grid-column: 1 / -1; max-height: 9rem; }
  .pd-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .tile { padding: 0.5rem 0.55rem; }
  .tile-v { font-size: 1.1rem; }
  .pd-early-wrap { overflow-x: auto; }
}
`;

const JS = `
(function () {
  var DATA = window.__DATA__;
  var SVGNS = 'http://www.w3.org/2000/svg';
  var nf = new Intl.NumberFormat('ja-JP');
  var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  var CAT = dark
    ? ['#3987e5','#199e70','#c98500','#008300','#9085e9','#e66767']
    : ['#2a78d6','#1baf7a','#eda100','#008300','#4a3aa7','#e34948'];
  // ?mock=1 のとき /ui/audience・/ui/app-settings をモックデータで代替する(バックエンド未実装時の表示検証用)。
  var MOCK = new URLSearchParams(location.search).get('mock');
  var jstHour = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  var state = { accountId: DATA.defaultAccountId, days: 30, bucket: 'day', managed: false, summary: null, diff: null, likes: null };
  // 週次/月次は「期間(state.days)」と独立した集計粒度でしかないため、期間セレクタが
  // 直近30日のままだと週次で数点、月次で1点しか出ない。バケット切替時に期間側も
  // 最低限のレンジへ引き上げる(period-select の既存 option 値 90/9999 を流用)。
  var BUCKET_MIN_DAYS = { week: 90, month: 9999 };

  function cssVar(name) { return getComputedStyle(document.body).getPropertyValue(name).trim() || '#888'; }
  function el(id) { return document.getElementById(id); }
  function isAll() { return state.accountId === 'all'; }

  function periodRange() {
    var days = state.days;
    var to = new Date();
    if (days >= 9999) return { from: null, to: null };
    var from = new Date(to.getTime() - days * 86400000);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  function qs(params) {
    return Object.keys(params).filter(function (k) { return params[k] !== null && params[k] !== undefined; })
      .map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; });
  }
  // 外部リンクは https だけを通す(javascript: などを href に入れない)
  function safeUrl(u) { return typeof u === 'string' && u.toLowerCase().indexOf('https://') === 0 ? u : ''; }

  // ---- SVG ----
  function mk(tag, attrs) { var e = document.createElementNS(SVGNS, tag); for (var k in attrs) { if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]); } return e; }
  // グラフは表示幅そのままの座標で描く(縮小表示で文字が潰れないように)。
  function chartW(host, def) { var w = Math.floor(host.clientWidth || 0); return w >= 200 ? w : def; }
  function newSvg(host, w, h) { host.innerHTML = ''; var svg = mk('svg', { viewBox: '0 0 ' + w + ' ' + h, width: w, height: h, preserveAspectRatio: 'xMidYMid meet' }); host.appendChild(svg); return svg; }

  var tip = el('tooltip');
  function showTip(html, evt) {
    tip.innerHTML = html; tip.hidden = false;
    var x = evt.clientX + 14, y = evt.clientY + 14; var r = tip.getBoundingClientRect();
    if (x + r.width > window.innerWidth) x = evt.clientX - r.width - 14;
    if (y + r.height > window.innerHeight) y = evt.clientY - r.height - 14;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function hideTip() { tip.hidden = true; }

  // マウスとタッチの両方でツールチップを出す(hover 不可端末でも値が必ず分かるように)。
  // move ハンドラは evt.clientX/clientY を参照するので、タッチは touches[0] を渡す。
  function bindPointer(target, move, leave) {
    target.addEventListener('mousemove', move);
    target.addEventListener('mouseleave', leave);
    target.addEventListener('touchstart', function (e) { if (e.touches && e.touches[0]) { move(e.touches[0]); e.preventDefault(); } }, { passive: false });
    target.addEventListener('touchmove', function (e) { if (e.touches && e.touches[0]) { move(e.touches[0]); e.preventDefault(); } }, { passive: false });
    target.addEventListener('touchend', leave);
  }
  function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function fmtBucket(key) {
    if (!key) return '';
    if (key.length === 7) return key.replace('-', '/');
    var d = new Date(key); return (d.getMonth() + 1) + '/' + d.getDate();
  }

  // ---- 面グラフ(フォロワー推移)----
  function renderFollowersArea() {
    var host = el('chart-followers');
    var buckets = state.diff ? state.diff.buckets : [];
    var W = chartW(host, 560), H = W < 480 ? 210 : 260, mL = 52, mR = 14, mT = 12, mB = 26;
    var svg = newSvg(host, W, H);
    if (buckets.length === 0) { drawEmpty(svg, W, H); return; }
    var vals = buckets.map(function (b) { return b.followers; });
    var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
    var pad = Math.max(1, (maxV - minV) * 0.08); var nr = niceRange(minV - pad, maxV + pad, 4); minV = nr.min; maxV = nr.max;
    var n = buckets.length, pw = W - mL - mR, ph = H - mT - mB;
    function x(i) { return mL + (n === 1 ? pw / 2 : (i / (n - 1)) * pw); }
    function y(v) { return mT + ph - ((v - minV) / (maxV - minV)) * ph; }
    drawGridY(svg, minV, maxV, y, mL, W - mR, function (v) { return nf.format(Math.round(v)); });
    var dLine = '';
    buckets.forEach(function (b, i) { dLine += (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(b.followers).toFixed(1) + ' '; });
    var dArea = dLine + 'L' + x(n - 1).toFixed(1) + ' ' + (mT + ph) + ' L' + x(0).toFixed(1) + ' ' + (mT + ph) + ' Z';
    svg.appendChild(mk('path', { d: dArea, fill: cssVar('--followers-fill'), stroke: 'none' }));
    svg.appendChild(mk('path', { d: dLine, fill: 'none', stroke: cssVar('--followers'), 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    drawXTicks(svg, buckets, x, mT + ph, function (b) { return fmtBucket(b.bucket_start); });
    // 最新値を常時ラベル表示(hover しなくても総数が分かるように)。
    var lastB = buckets[n - 1], lx = x(n - 1), ly = y(lastB.followers);
    var lastLbl = mk('text', { x: Math.min(lx - 4, W - mR), y: Math.max(mT + 10, ly - 8), 'font-size': 11, 'font-weight': 700, fill: cssVar('--followers'), 'text-anchor': 'end' });
    lastLbl.textContent = nf.format(lastB.followers); svg.appendChild(lastLbl);
    var cross = mk('line', { stroke: cssVar('--axis'), 'stroke-width': 1, y1: mT, y2: mT + ph, x1: -10, x2: -10 });
    var dot = mk('circle', { r: 4, fill: cssVar('--followers'), stroke: cssVar('--k-base'), 'stroke-width': 2, cx: -10, cy: -10 });
    svg.appendChild(cross); svg.appendChild(dot);
    var overlay = mk('rect', { x: mL, y: mT, width: pw, height: ph, fill: 'transparent' }); svg.appendChild(overlay);
    bindPointer(overlay, function (evt) {
      var rect = svg.getBoundingClientRect(); var sx = (evt.clientX - rect.left) * (W / rect.width);
      var i = n === 1 ? 0 : Math.round(((sx - mL) / pw) * (n - 1)); i = Math.max(0, Math.min(n - 1, i));
      var b = buckets[i];
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(b.followers));
      showTip('<div class="tt-title">' + fmtBucket(b.bucket_start) + '</div><div class="tt-row"><i style="background:' + cssVar('--followers') + '"></i>フォロワー <b>' + nf.format(b.followers) + '</b></div>', evt);
    }, function () { hideTip(); cross.setAttribute('x1', -10); cross.setAttribute('x2', -10); dot.setAttribute('cx', -10); });
  }

  // ---- いいねの伸び(投稿時刻をそろえた多系列) ----
  // 投稿日の違う投稿を同じ日付軸に並べると比べられないので、横軸を投稿からの経過時間にする。
  var LIKES_MAX_H = 168;
  function likesPoints(s) {
    var base = Date.parse(s.posted_at || '');
    return s.points.filter(function (p) { return p.likes != null; }).map(function (p) { return { h: (Date.parse(p.collected_at) - base) / 3600000, v: p.likes, at: p.collected_at }; })
      .filter(function (q) { return isFinite(q.h) && q.h <= LIKES_MAX_H; });
  }
  function renderLikes() {
    var host = el('chart-likes');
    var series = state.likes ? state.likes.series.map(function (s) { return { s: s, pts: likesPoints(s) }; }).filter(function (x) { return x.pts.length > 0; }) : [];
    var W = chartW(host, 560), H = W < 480 ? 210 : 260, mL = 44, mR = 14, mT = 12, mB = 26;
    var svg = newSvg(host, W, H); renderLikesLegend(series.map(function (x) { return x.s; }));
    if (series.length === 0) { drawEmpty(svg, W, H); return; }
    var maxH = Math.max(24, Math.max.apply(null, series.map(function (x) { return x.pts[x.pts.length - 1].h; })));
    var maxV = Math.max.apply(null, series.map(function (x) { return Math.max.apply(null, x.pts.map(function (q) { return q.v; })); })); maxV = niceRange(0, Math.max(1, maxV * 1.05), 4).max;
    var pw = W - mL - mR, ph = H - mT - mB;
    function x(h) { return mL + Math.max(0, h) / maxH * pw; }
    function y(v) { return mT + ph - v / maxV * ph; }
    drawGridY(svg, 0, maxV, y, mL, W - mR, function (v) { return nf.format(Math.round(v)); });
    elapsedTicks(maxH).forEach(function (h) { var t = mk('text', { x: x(h), y: mT + ph + 16, 'font-size': 10, fill: cssVar('--k-text-subtle'), 'text-anchor': h === 0 ? 'start' : 'middle' }); t.textContent = tickLabel(h); svg.appendChild(t); });
    series.forEach(function (it, si) {
      var color = CAT[si % CAT.length], d = '';
      it.pts.forEach(function (q, i) { d += (i === 0 ? 'M' : 'L') + x(q.h).toFixed(1) + ' ' + y(q.v).toFixed(1) + ' '; });
      if (it.pts.length > 1) svg.appendChild(mk('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      var lp = it.pts[it.pts.length - 1];
      svg.appendChild(mk('circle', { cx: x(lp.h), cy: y(lp.v), r: 3, fill: color }));
    });
    var overlay = mk('rect', { x: mL, y: mT, width: pw, height: ph, fill: 'transparent' }); svg.appendChild(overlay);
    bindPointer(overlay, function (evt) {
      var rect = svg.getBoundingClientRect(); var hx = ((evt.clientX - rect.left) * (W / rect.width) - mL) / pw * maxH; var rows = '';
      series.forEach(function (it, si) {
        var v = null; it.pts.forEach(function (q) { if (q.h <= hx) v = q.v; });
        if (v != null) rows += '<div class="tt-row"><i style="background:' + CAT[si % CAT.length] + '"></i>' + escapeHtml(fmtBucket((it.s.posted_at || '').slice(0, 10))) + ' <b>' + nf.format(v) + '</b></div>';
      });
      if (rows) showTip('<div class="tt-title">投稿から ' + fmtElapsed(Math.max(0, hx)) + '</div>' + rows, evt);
    }, hideTip);
  }
  function renderLikesLegend(series) {
    var lg = el('likes-legend'); lg.innerHTML = '';
    series.forEach(function (s, si) { var span = document.createElement('span'); span.className = 'lg'; var label = (s.posted_at ? fmtBucket(s.posted_at.slice(0,10)) : (s.external_id || '')) + '(' + (s.latest_likes == null ? 'N/A' : nf.format(s.latest_likes)) + ')'; span.title = s.caption_head || ''; span.innerHTML = '<i style="background:' + CAT[si % CAT.length] + '"></i>' + escapeHtml(label); lg.appendChild(span); });
  }

  // ---- 増減バー(共通: buckets を渡す) ----
  function renderDiffBarInto(hostId, buckets, W) {
    var host = el(hostId);
    W = chartW(host, W || 1130); var H = W < 480 ? 190 : 220, mL = 44, mR = 10, mT = 12, mB = 40;
    var svg = newSvg(host, W, H);
    if (!buckets || buckets.length === 0) { drawEmpty(svg, W, H); return; }
    var nets = buckets.map(function (b) { return b.net; });
    var maxV = Math.max.apply(null, nets.concat([0])), minV = Math.min.apply(null, nets.concat([0]));
    if (maxV === minV) { maxV += 1; minV -= 1; }
    var nr = niceRange(minV, maxV, 4); minV = nr.min; maxV = nr.max;
    var n = buckets.length, pw = W - mL - mR, ph = H - mT - mB;
    function y(v) { return mT + ph - ((v - minV) / (maxV - minV)) * ph; }
    var y0 = y(0), slot = pw / n, bw = Math.max(2, Math.min(slot - 2, 26));
    drawGridY(svg, minV, maxV, y, mL, W - mR, function (v) { return (v > 0 ? '+' : '') + nf.format(Math.round(v)); });
    svg.appendChild(mk('line', { x1: mL, x2: W - mR, y1: y0, y2: y0, stroke: cssVar('--axis'), 'stroke-width': 1 }));
    buckets.forEach(function (b, i) {
      var cx = mL + slot * i + slot / 2, up = b.net >= 0, yv = y(b.net); var top = up ? yv : y0; var hgt = Math.max(1, Math.abs(yv - y0));
      var color = up ? cssVar('--up') : cssVar('--down');
      var rect = mk('rect', { x: cx - bw / 2, y: top, width: bw, height: hgt, rx: 3, fill: color });
      var tipHtml = '<div class="tt-title">' + (b.label || fmtBucket(b.bucket_start)) + '</div><div class="tt-row"><i style="background:' + color + '"></i>純増減 <b>' + (up ? '+' : '') + nf.format(b.net) + '</b></div>';
      rect.addEventListener('mouseenter', function (evt) { showTip(tipHtml, evt); });
      rect.addEventListener('mousemove', function (evt) { showTip(tipHtml, evt); });
      rect.addEventListener('mouseleave', hideTip);
      rect.addEventListener('touchstart', function (evt) { if (evt.touches && evt.touches[0]) { showTip(tipHtml, evt.touches[0]); evt.preventDefault(); } }, { passive: false });
      svg.appendChild(rect);
      // バー間隔が十分なら値を常時ラベル表示(タッチ端末でも総数が分かるように)。
      if (slot >= 24) {
        var vly = up ? Math.max(mT + 8, yv - 3) : Math.min(mT + ph + mB - 26, yv + 10);
        var vlbl = mk('text', { x: cx, y: vly, 'font-size': 9, fill: cssVar('--k-text-subtle'), 'text-anchor': 'middle' });
        vlbl.textContent = (b.net > 0 ? '+' : '') + nf.format(b.net); svg.appendChild(vlbl);
      }
    });
    drawXTicks(svg, buckets, function (i) { return mL + slot * i + slot / 2; }, mT + ph, function (b) { return b.label || fmtBucket(b.bucket_start); });
  }
  function renderDiffBar() { renderDiffBarInto('chart-diff', state.diff ? state.diff.buckets : [], 1130); }

  // ---- 軸/グリッド ----
  // 切りのよい目盛り幅(1・2・2.5・5 × 10^n)。軸の範囲もこの幅の倍数に広げて使う。
  function niceStep(span, n) {
    var raw = span / (n || 4); if (!(raw > 0)) return 1;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var f = [1, 2, 2.5, 5, 10].filter(function (k) { return k * mag >= raw; })[0];
    return Math.max(1, f * mag);
  }
  function niceRange(minV, maxV, n) {
    var step = niceStep(maxV - minV, n);
    return { min: Math.floor(minV / step) * step, max: Math.ceil(maxV / step) * step, step: step };
  }
  function fmtAxis(v) {
    var a = Math.abs(v);
    if (a >= 10000) return (v / 10000).toFixed(a % 10000 === 0 ? 0 : 1) + '万';
    return nf.format(Math.round(v));
  }
  function drawGridY(svg, minV, maxV, y, x1, x2, fmt) {
    var step = niceStep(maxV - minV, 4);
    for (var v0 = Math.ceil(minV / step - 1e-9) * step; v0 <= maxV + 1e-9; v0 += step) { var v = Math.abs(v0) < 1e-9 ? 0 : v0; var yy = y(v);
      svg.appendChild(mk('line', { x1: x1, x2: x2, y1: yy, y2: yy, stroke: cssVar('--grid'), 'stroke-width': 1 }));
      var lbl = mk('text', { x: x1 - 6, y: yy + 3, 'font-size': 10, fill: cssVar('--k-text-subtle'), 'text-anchor': 'end' }); lbl.textContent = fmt(v); svg.appendChild(lbl); }
  }
  function drawXTicks(svg, items, xf, yBase, fmt) {
    var n = items.length, step = Math.max(1, Math.ceil(n / 8));
    for (var i = 0; i < n; i += step) { var lbl = mk('text', { x: xf(i), y: yBase + 15, 'font-size': 10, fill: cssVar('--k-text-subtle'), 'text-anchor': 'middle' }); lbl.textContent = fmt(items[i]); svg.appendChild(lbl); }
  }
  function drawXTimeTicks(svg, minT, maxT, x, yBase) {
    var ticks = 5;
    for (var t = 0; t <= ticks; t++) { var tt = minT + (t / ticks) * (maxT - minT); var d = new Date(tt); var lbl = mk('text', { x: x(tt), y: yBase + 15, 'font-size': 10, fill: cssVar('--k-text-subtle'), 'text-anchor': 'middle' }); lbl.textContent = (d.getMonth() + 1) + '/' + d.getDate(); svg.appendChild(lbl); }
  }
  function drawEmpty(svg, W, H) { var t = mk('text', { x: W / 2, y: H / 2, 'font-size': 12, fill: cssVar('--k-text-subtle'), 'text-anchor': 'middle' }); t.textContent = 'データがありません'; svg.appendChild(t); }

  function sparkline(host, values, color, w, h) {
    var svg = newSvg(host, w, h); svg.setAttribute('preserveAspectRatio', 'none');
    var vals = (values || []).filter(function (v) { return typeof v === 'number'; });
    if (vals.length < 2) return;
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals); if (min === max) { min -= 1; max += 1; }
    var n = vals.length, pad = 2;
    function x(i) { return pad + (i / (n - 1)) * (w - 2 * pad); }
    function y(v) { return h - pad - ((v - min) / (max - min)) * (h - 2 * pad); }
    var d = ''; vals.forEach(function (v, i) { d += (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' '; });
    svg.appendChild(mk('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 1.75, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  }

  // ---- KPI ----
  function renderKPIs() {
    var s = state.summary; var grid = el('kpi-grid'); grid.innerHTML = '';
    if (!s) { grid.innerHTML = '<div class="loading">読込中...</div>'; return; }
    function badge(delta, pct) {
      if (delta == null) return '<span class="kpi-badge muted">前日比 —</span>';
      var up = delta >= 0; var arrow = up ? '▲' : '▼'; var pctTxt = pct == null ? '' : ' (' + (up ? '+' : '') + (pct * 100).toFixed(2) + '%)';
      return '<span class="kpi-badge ' + (up ? 'up' : 'down') + '">' + arrow + ' ' + (up ? '+' : '') + nf.format(delta) + pctTxt + '</span>';
    }
    var cards = [
      { label: 'フォロワー総数', value: s.followers == null ? '—' : nf.format(s.followers), cls: '', badge: badge(s.day_delta, s.day_pct), spark: s.sparkline, sparkColor: cssVar('--followers') },
      { label: '前日比増減', value: (s.day_delta == null ? '—' : (s.day_delta >= 0 ? '+' : '') + nf.format(s.day_delta)), cls: s.day_delta == null ? '' : (s.day_delta >= 0 ? 'up' : 'down'), badge: s.day_pct == null ? '<span class="kpi-badge muted">—</span>' : '<span class="kpi-badge ' + (s.day_delta >= 0 ? 'up' : 'down') + '">' + (s.day_delta >= 0 ? '+' : '') + (s.day_pct * 100).toFixed(2) + '%</span>', spark: null },
      { label: '期間純増', value: (s.period_net == null ? '—' : (s.period_net >= 0 ? '+' : '') + nf.format(s.period_net)), cls: 'net', badge: s.period_pct == null ? '<span class="kpi-badge muted">—</span>' : '<span class="kpi-badge ' + (s.period_net >= 0 ? 'up' : 'down') + '">' + (s.period_net >= 0 ? '+' : '') + (s.period_pct * 100).toFixed(2) + '%</span>', spark: s.sparkline, sparkColor: cssVar('--violet') },
      { label: '直近投稿の平均いいね', value: s.avg_likes_recent == null ? '—' : nf.format(s.avg_likes_recent), cls: '', badge: '<span class="kpi-badge muted">直近' + s.recent_post_count + '投稿</span>', spark: null }
    ];
    cards.forEach(function (c) {
      var div = document.createElement('div'); div.className = 'kpi';
      div.innerHTML = '<div class="kpi-label">' + c.label + '</div><div class="kpi-value ' + c.cls + '">' + c.value + '</div>' + c.badge;
      var sp = document.createElement('div'); sp.className = 'kpi-spark'; div.appendChild(sp); grid.appendChild(div);
      if (c.spark) sparkline(sp, c.spark, c.sparkColor || cssVar('--k-interactive'), 200, 34);
    });
  }

  // ---- 投稿別分析 ----
  // 指標の定義。tip は列見出しの title(用語の意味をホバーで出す)。
  var PM = {
    views: { label: 'ビュー', tip: '表示された回数。同じ人が何度見ても数える' },
    reach: { label: 'リーチ', tip: '見た人の数' },
    likes: { label: 'いいね' },
    comments: { label: 'コメント' },
    saved: { label: '保存' },
    shares: { label: 'シェア' },
    follows: { label: 'フォロー', tip: 'この投稿を見てフォローした人' },
    profile_visits: { label: 'プロフ訪問', tip: 'この投稿からプロフィールを見た人' },
    total_interactions: { label: '反応合計', tip: 'いいね・コメント・保存・シェアの合計' },
    avg_watch_time_ms: { label: '平均視聴', kind: 'sec' },
    total_watch_time_ms: { label: '合計視聴', kind: 'dur' }
  };
  function interactions(m) {
    if (m.total_interactions != null) return m.total_interactions;
    if (m.likes == null) return null;
    return (m.likes || 0) + (m.comments || 0) + (m.saved || 0) + (m.shares || 0);
  }
  function ratio(a, b) { return a != null && b ? a / b : null; }
  var RATES = {
    er: { label: '反応率', tip: '反応合計 ÷ リーチ', kind: 'pct', f: function (m) { return ratio(interactions(m), m.reach); } },
    save_rate: { label: '保存率', tip: '保存 ÷ リーチ', kind: 'pct', f: function (m) { return ratio(m.saved, m.reach); } },
    share_rate: { label: 'シェア率', tip: 'シェア ÷ リーチ', kind: 'pct', f: function (m) { return ratio(m.shares, m.reach); } },
    vpr: { label: '1人あたり閲覧', tip: 'ビュー ÷ リーチ', kind: 'times', f: function (m) { return ratio(m.views, m.reach); } },
    follow_conv: { label: 'フォロー転換', tip: 'フォロー ÷ プロフ訪問', kind: 'pct', f: function (m) { return ratio(m.follows, m.profile_visits); } }
  };
  var MEDIA_LABEL = { image: '画像', carousel: '複数枚', video: 'リール' };
  var wdJa = ['日', '月', '火', '水', '木', '金', '土'];
  var jstParts = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  function fmtJst(iso, withYear) {
    if (!iso) return '—';
    var d = new Date(iso); if (isNaN(d.getTime())) return iso;
    var o = {}; jstParts.formatToParts(d).forEach(function (p) { o[p.type] = p.value; });
    return (withYear ? o.year + '/' : '') + o.month + '/' + o.day + '(' + o.weekday + ') ' + o.hour + ':' + o.minute;
  }
  function fmtVal(v, kind) {
    if (v == null || !isFinite(v)) return '—';
    if (kind === 'pct') return (v * 100).toFixed(v < 0.1 ? 2 : 1) + '%';
    if (kind === 'times') return v.toFixed(2) + '回';
    if (kind === 'sec') return (v / 1000).toFixed(1) + '秒';
    if (kind === 'dur') { var h = v / 3600000; return h >= 1 ? nf.format(Math.round(h * 10) / 10) + '時間' : nf.format(Math.round(v / 60000)) + '分'; }
    return nf.format(Math.round(v));
  }
  function metricOf(p, key) {
    var m = p.latest || {};
    if (RATES[key]) return RATES[key].f(m);
    return m[key] == null ? null : m[key];
  }
  function kindOf(key) { return RATES[key] ? RATES[key].kind : (PM[key] && PM[key].kind) || 'num'; }
  function labelOf(key) { return (RATES[key] || PM[key]).label; }
  function tipOf(key) { return (RATES[key] || PM[key]).tip || ''; }
  function median(vals) {
    var a = vals.filter(function (v) { return v != null && isFinite(v); }).sort(function (x, y) { return x - y; });
    if (a.length === 0) return null;
    var mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }

  var postsState = { list: [], type: 'all', sort: 'posted_at', asc: false, openId: null, accountId: null, series: {}, chartMetric: null, chartRange: '48h' };

  // 列: insights がある(管理アカウント)ならリーチ等、無ければ公開指標だけ。
  // mob: スマホのカードに出す4つ。
  function postColumns(hasInsights) {
    if (hasInsights) return [
      { key: 'views', mob: true }, { key: 'reach', mob: true }, { key: 'likes', mob: true }, { key: 'comments' },
      { key: 'saved' }, { key: 'shares' }, { key: 'follows' }, { key: 'er', mob: true }
    ];
    return [{ key: 'likes', mob: true }, { key: 'comments', mob: true }, { key: 'views', mob: true }];
  }
  function filteredPosts() {
    var t = postsState.type;
    return postsState.list.filter(function (p) {
      if (t === 'all') return true;
      if (t === 'video') return p.media_type === 'video';
      return p.media_type !== 'video';
    });
  }
  function sortedPosts(list) {
    var k = postsState.sort, dir = postsState.asc ? 1 : -1;
    return list.slice().sort(function (a, b) {
      if (k === 'posted_at') return dir * ((a.posted_at || '') < (b.posted_at || '') ? -1 : (a.posted_at || '') > (b.posted_at || '') ? 1 : 0);
      var va = metricOf(a, k), vb = metricOf(b, k);
      if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
      return dir * (va - vb);
    });
  }

  function renderPosts() {
    var host = el('posts-table');
    if (isAll()) { host.innerHTML = '<p class="loading">アカウントを選ぶと投稿を表示します</p>'; el('posts-median').innerHTML = ''; return; }
    if (postsState.accountId === state.accountId && postsState.list.length) { drawPostsTable(); return; }
    host.innerHTML = '<div class="loading">読込中...</div>'; el('posts-median').innerHTML = '';
    var reqId = state.accountId;
    fetch('/ui/posts?account_id=' + encodeURIComponent(reqId) + '&limit=50')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (reqId !== state.accountId) return;
        postsState.list = data.posts || []; postsState.accountId = reqId; postsState.openId = null; postsState.series = {};
        if (postsState.list.length === 0) { host.innerHTML = '<p class="loading">投稿データがありません</p>'; return; }
        drawPostsTable();
      })
      .catch(function () { host.innerHTML = '<p class="loading">読込に失敗しました</p>'; });
  }

  function drawPostsTable() {
    var hasInsights = postsState.list.some(function (p) { return p.latest && p.latest.reach != null; });
    var cols = postColumns(hasInsights);
    // 並べ替えの選択肢(列に無い指標は出さない)
    var sortSel = el('posts-sort');
    var opts = [['posted_at', '投稿日']].concat(cols.map(function (c) { return [c.key, labelOf(c.key)]; }));
    if (!opts.some(function (o) { return o[0] === postsState.sort; })) { postsState.sort = 'posted_at'; postsState.asc = false; }
    sortSel.innerHTML = opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === postsState.sort ? ' selected' : '') + '>' + o[1] + (o[0] === 'posted_at' ? (postsState.asc ? '(古い順)' : '(新しい順)') : '') + '</option>'; }).join('');

    var list = sortedPosts(filteredPosts());
    // 中央値(絞り込んだ投稿で)
    var medKeys = hasInsights ? ['views', 'reach', 'likes', 'er', 'saved', 'shares'] : ['likes', 'comments'];
    var med = el('posts-median');
    med.innerHTML = list.length === 0 ? '' : '<span class="pm-title">中央値(' + list.length + '投稿)</span>' + medKeys.map(function (k) {
      return '<span>' + labelOf(k) + ' <b>' + fmtVal(median(list.map(function (p) { return metricOf(p, k); })), kindOf(k)) + '</b></span>';
    }).join('');

    var host = el('posts-table');
    host.style.setProperty('--cols', 'repeat(' + cols.length + ', minmax(' + (hasInsights ? '64px' : '76px') + ', 92px))');
    var maxBy = {};
    cols.forEach(function (c) { maxBy[c.key] = Math.max.apply(null, list.map(function (p) { var v = metricOf(p, c.key); return v == null ? 0 : v; }).concat([0])); });
    var head = '<div class="prow phead"><div class="pc">投稿</div>' + cols.map(function (c) {
      var cls = 'pc' + (postsState.sort === c.key ? ' sorted' + (postsState.asc ? ' asc' : '') : '');
      return '<div class="' + cls + '" data-sort="' + c.key + '" title="' + escapeAttr(tipOf(c.key)) + '">' + labelOf(c.key) + '</div>';
    }).join('') + '</div>';
    if (list.length === 0) { host.innerHTML = head + '<p class="loading">該当する投稿がありません</p>'; bindHead(); return; }
    var rows = list.map(function (p) {
      var sub = fmtJst(p.posted_at, true) + ' ・ ' + (MEDIA_LABEL[p.media_type] || p.media_type || '—') + (p.theme ? ' ・ ' + p.theme : '');
      var cells = cols.map(function (c) {
        var v = metricOf(p, c.key), mx = maxBy[c.key];
        var bar = v != null && mx > 0 ? '<span class="bar" style="width:calc((100% - 1rem) * ' + (v / mx).toFixed(3) + ')"></span>' : '';
        return '<div class="pc pc-num' + (c.mob ? '' : ' nomob') + '"><span class="ml">' + labelOf(c.key) + '</span>' + (v == null ? '<span class="na">—</span>' : fmtVal(v, kindOf(c.key))) + bar + '</div>';
      }).join('');
      return '<div class="prow pitem' + (postsState.openId === p.id ? ' open' : '') + '" data-id="' + p.id + '">' +
        '<div class="pc pc-post"><img class="pthumb" loading="lazy" alt="" src="/img/' + p.id + '" />' +
        '<div style="min-width:0"><div class="pcap">' + escapeHtml(p.caption_full || p.caption_head || '(キャプションなし)') + '</div><div class="psub">' + escapeHtml(sub) + '</div></div></div>' +
        cells + '</div>';
    }).join('');
    host.innerHTML = head + rows;
    bindHead();
    host.querySelectorAll('.pitem').forEach(function (row) {
      row.addEventListener('click', function () { togglePostDetail(Number(row.dataset.id)); });
    });
    if (postsState.openId != null) {
      var open = host.querySelector('.pitem[data-id="' + postsState.openId + '"]');
      if (open) renderPostDetail(open, postsState.openId); else postsState.openId = null;
    }
  }
  function bindHead() {
    el('posts-table').querySelectorAll('.phead .pc[data-sort]').forEach(function (h) {
      h.addEventListener('click', function () {
        var k = h.dataset.sort;
        if (postsState.sort === k) postsState.asc = !postsState.asc; else { postsState.sort = k; postsState.asc = false; }
        drawPostsTable();
      });
    });
  }

  function togglePostDetail(id) {
    var host = el('posts-table');
    var prev = host.querySelector('.pdetail'); if (prev) prev.remove();
    host.querySelectorAll('.pitem.open').forEach(function (r) { r.classList.remove('open'); });
    if (postsState.openId === id) { postsState.openId = null; return; }
    postsState.openId = id; postsState.chartMetric = null;
    var row = host.querySelector('.pitem[data-id="' + id + '"]');
    if (row) renderPostDetail(row, id);
  }

  function renderPostDetail(row, id) {
    row.classList.add('open');
    var p = postsState.list.filter(function (x) { return x.id === id; })[0]; if (!p) return;
    var m = p.latest || {};
    var others = filteredPosts();
    function cmp(key, v) {
      var md = median(others.map(function (o) { return metricOf(o, key); }));
      if (v == null || md == null || md === 0) return '<div class="tile-c">&nbsp;</div>';
      var r = v / md;
      return '<div class="tile-c ' + (r >= 1.2 ? 'hi' : r <= 0.8 ? 'lo' : '') + '">中央値の ' + (r >= 10 ? Math.round(r) : r.toFixed(r >= 1 ? 1 : 2)) + '倍</div>';
    }
    function tile(key, isRate) {
      var v = metricOf(p, key);
      return '<div class="tile' + (isRate ? ' rate' : '') + '" title="' + escapeAttr(tipOf(key)) + '"><div class="tile-l">' + labelOf(key) + '</div><div class="tile-v">' + fmtVal(v, kindOf(key)) + '</div>' + cmp(key, v) + '</div>';
    }
    var counts = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'follows', 'profile_visits', 'total_interactions', 'avg_watch_time_ms', 'total_watch_time_ms']
      .filter(function (k) { return m[k] != null; });
    var rates = Object.keys(RATES).filter(function (k) { return RATES[k].f(m) != null; });
    var meta = escapeHtml(fmtJst(p.posted_at, true)) + ' 投稿<br>' + escapeHtml(MEDIA_LABEL[p.media_type] || p.media_type || '—') + (p.theme ? ' ・ ' + escapeHtml(p.theme) : '') +
      (safeUrl(p.url) ? ' ・ <a href="' + escapeAttr(safeUrl(p.url)) + '" target="_blank" rel="noreferrer">Instagramで開く</a>' : '');
    var d = document.createElement('div'); d.className = 'pdetail';
    d.innerHTML =
      '<div class="pd-media"><img class="pd-img" alt="" src="/img/' + p.id + '" /><div class="pd-meta">' + meta + '</div>' +
      '<div class="pd-cap">' + escapeHtml(p.caption_full || p.caption_head || '(キャプションなし)') + '</div></div>' +
      '<div class="pd-body">' +
        '<div class="pd-tiles">' + counts.map(function (k) { return tile(k, false); }).join('') + rates.map(function (k) { return tile(k, true); }).join('') + '</div>' +
        '<div class="pd-sec-head"><h3>投稿からの推移</h3><div class="seg pd-range"><button data-range="48h">48時間</button><button data-range="all">全期間</button></div></div>' +
        '<div class="chips pd-chips"></div>' +
        '<div class="chart-host pd-chart"><div class="loading">読込中...</div></div>' +
        '<div class="pd-early-wrap"><table class="pd-early"></table></div>' +
        '<div class="pd-foot">最終取得 ' + escapeHtml(fmtJst(m.collected_at)) + (m.insights_at && m.insights_at !== m.collected_at ? '(リーチ等は ' + escapeHtml(fmtJst(m.insights_at)) + ' 時点)' : '') + '</div>' +
      '</div>';
    row.insertAdjacentElement('afterend', d);
    d.querySelectorAll('.pd-range button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.range === postsState.chartRange);
      b.addEventListener('click', function () { postsState.chartRange = b.dataset.range; d.querySelectorAll('.pd-range button').forEach(function (x) { x.classList.toggle('active', x === b); }); drawPostChart(d, p); });
    });
    var cached = postsState.series[id];
    var load = cached ? Promise.resolve(cached) : fetch('/ui/posts/' + id + '/series').then(function (r) { return r.json(); }).then(function (j) { postsState.series[id] = j.series || []; return postsState.series[id]; });
    load.then(function () { if (postsState.openId === id) { drawPostChips(d, p); drawPostChart(d, p); } })
      .catch(function () { d.querySelector('.pd-chart').innerHTML = '<div class="loading">推移の読込に失敗しました</div>'; });
  }

  var CHART_KEYS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'follows', 'profile_visits', 'total_interactions'];
  function drawPostChips(d, p) {
    var series = postsState.series[p.id] || [];
    var avail = CHART_KEYS.filter(function (k) { return series.some(function (pt) { return pt[k] != null; }); });
    if (!postsState.chartMetric || avail.indexOf(postsState.chartMetric) < 0) postsState.chartMetric = avail.indexOf('views') >= 0 ? 'views' : avail.indexOf('reach') >= 0 ? 'reach' : avail[0] || 'likes';
    var chips = d.querySelector('.pd-chips');
    chips.innerHTML = avail.map(function (k) { return '<button class="chip' + (k === postsState.chartMetric ? ' active' : '') + '" data-k="' + k + '">' + labelOf(k) + '</button>'; }).join('');
    chips.querySelectorAll('.chip').forEach(function (c) {
      c.addEventListener('click', function () { postsState.chartMetric = c.dataset.k; chips.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('active', x === c); }); drawPostChart(d, p); });
    });
  }

  function fmtElapsed(h) {
    if (h < 1) return Math.round(h * 60) + '分';
    if (h < 48) return (Math.round(h * 10) / 10) + '時間';
    return (Math.round(h / 24 * 10) / 10) + '日';
  }
  function elapsedTicks(maxH) {
    var steps = [1, 3, 6, 12, 24, 48, 72, 168, 336, 720, 1440, 2160, 4320, 8760];
    var step = steps.filter(function (s) { return maxH / s <= 6; })[0] || 8760;
    var out = []; for (var h = 0; h <= maxH + 1e-9; h += step) out.push(h); return out;
  }
  function tickLabel(h) { return h === 0 ? '投稿' : h < 48 ? h + '時間' : Math.round(h / 24) + '日'; }

  function drawPostChart(d, p) {
    var host = d.querySelector('.pd-chart'); if (!host) return;
    var key = postsState.chartMetric, base = Date.parse(p.posted_at || '');
    var pts = (postsState.series[p.id] || []).filter(function (pt) { return pt[key] != null; }).map(function (pt) {
      return { h: (Date.parse(pt.collected_at) - base) / 3600000, v: pt[key], at: pt.collected_at };
    }).filter(function (pt) { return isFinite(pt.h); });
    if (postsState.chartRange === '48h') pts = pts.filter(function (pt) { return pt.h <= 48; });
    var W = chartW(host, 640), H = W < 480 ? 190 : 230, mL = 46, mR = 16, mT = 14, mB = 26;
    var svg = newSvg(host, W, H);
    drawEarly(d, p, key);
    if (pts.length === 0) { drawEmpty(svg, W, H); return; }
    var maxH = postsState.chartRange === '48h' ? 48 : Math.max(1, pts[pts.length - 1].h);
    var maxV = Math.max.apply(null, pts.map(function (q) { return q.v; })); maxV = niceRange(0, Math.max(1, maxV * 1.05), 4).max;
    var pw = W - mL - mR, ph = H - mT - mB;
    function x(h) { return mL + Math.max(0, h) / maxH * pw; }
    function y(v) { return mT + ph - v / maxV * ph; }
    drawGridY(svg, 0, maxV, y, mL, W - mR, fmtAxis);
    elapsedTicks(maxH).forEach(function (h) {
      var t = mk('text', { x: x(h), y: mT + ph + 16, 'font-size': 10, fill: cssVar('--k-text-subtle'), 'text-anchor': h === 0 ? 'start' : 'middle' }); t.textContent = tickLabel(h); svg.appendChild(t);
    });
    var color = cssVar('--k-interactive'), dl = '';
    pts.forEach(function (q, i) { dl += (i === 0 ? 'M' : 'L') + x(q.h).toFixed(1) + ' ' + y(q.v).toFixed(1) + ' '; });
    if (pts.length > 1) {
      svg.appendChild(mk('path', { d: dl + 'L' + x(pts[pts.length - 1].h).toFixed(1) + ' ' + (mT + ph) + ' L' + x(pts[0].h).toFixed(1) + ' ' + (mT + ph) + ' Z', fill: color, 'fill-opacity': 0.08, stroke: 'none' }));
      svg.appendChild(mk('path', { d: dl, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    }
    var last = pts[pts.length - 1];
    svg.appendChild(mk('circle', { cx: x(last.h), cy: y(last.v), r: 3.5, fill: color }));
    var lbl = mk('text', { x: Math.min(x(last.h), W - mR), y: Math.max(mT + 10, y(last.v) - 8), 'font-size': 11, 'font-weight': 700, fill: color, 'text-anchor': 'end' });
    lbl.textContent = nf.format(last.v); svg.appendChild(lbl);
    var cross = mk('line', { stroke: cssVar('--axis'), 'stroke-width': 1, y1: mT, y2: mT + ph, x1: -10, x2: -10 });
    var dot = mk('circle', { r: 4, fill: color, stroke: cssVar('--k-base'), 'stroke-width': 2, cx: -10, cy: -10 });
    svg.appendChild(cross); svg.appendChild(dot);
    var overlay = mk('rect', { x: mL, y: mT, width: pw, height: ph, fill: 'transparent' }); svg.appendChild(overlay);
    bindPointer(overlay, function (evt) {
      var rect = svg.getBoundingClientRect(); var hx = ((evt.clientX - rect.left) * (W / rect.width) - mL) / pw * maxH;
      var best = pts[0], bd = Infinity; pts.forEach(function (q) { var dd = Math.abs(q.h - hx); if (dd < bd) { bd = dd; best = q; } });
      cross.setAttribute('x1', x(best.h)); cross.setAttribute('x2', x(best.h)); dot.setAttribute('cx', x(best.h)); dot.setAttribute('cy', y(best.v));
      showTip('<div class="tt-title">投稿から ' + fmtElapsed(best.h) + '</div><div class="tt-row">' + escapeHtml(fmtJst(best.at)) + '</div><div class="tt-row"><i style="background:' + color + '"></i>' + labelOf(key) + ' <b>' + nf.format(best.v) + '</b></div>', evt);
    }, function () { hideTip(); cross.setAttribute('x1', -10); cross.setAttribute('x2', -10); dot.setAttribute('cx', -10); });
  }

  // 初速: 投稿からの各時点での値と、最新値に対する割合。収集が始まる前の時点は出さない。
  function drawEarly(d, p, key) {
    var table = d.querySelector('.pd-early'); if (!table) return;
    var base = Date.parse(p.posted_at || '');
    var pts = (postsState.series[p.id] || []).filter(function (pt) { return pt[key] != null; })
      .map(function (pt) { return { h: (Date.parse(pt.collected_at) - base) / 3600000, v: pt[key] }; }).filter(function (q) { return isFinite(q.h); });
    if (pts.length === 0) { table.innerHTML = ''; return; }
    var latest = pts[pts.length - 1].v;
    var marks = [1, 3, 6, 24, 48, 168];
    var cells = marks.map(function (mh) {
      if (pts[0].h > mh * 1.25 || pts[pts.length - 1].h < mh) return null;
      var v = null; pts.forEach(function (q) { if (q.h <= mh * 1.05) v = q.v; });
      return v;
    });
    table.innerHTML = '<thead><tr><th>' + labelOf(key) + '</th>' + marks.map(function (mh) { return '<th>' + tickLabel(mh) + '後</th>'; }).join('') + '<th>最新</th></tr></thead><tbody>' +
      '<tr><td>値</td>' + cells.map(function (v) { return '<td>' + (v == null ? '—' : nf.format(v)) + '</td>'; }).join('') + '<td>' + nf.format(latest) + '</td></tr>' +
      '<tr><td>最新比</td>' + cells.map(function (v) { return '<td>' + (v == null || !latest ? '—' : Math.round(v / latest * 100) + '%') + '</td>'; }).join('') + '<td>100%</td></tr></tbody>';
  }

  // ---- 全アカウント概要 ----
  function loadAllOverview() {
    var r = periodRange();
    el('account-grid').innerHTML = '<div class="loading">読込中...</div>';
    el('all-hint').textContent = '';
    fetch('/ui/overview?' + qs({ from: r.from, to: r.to })).then(function (x) { return x.json(); }).then(function (res) {
      var items = res.overview || [];
      state.overviewItems = items;
      renderAccountGrid(items);
      renderAccountsNetBar(items);
    }).catch(function () { el('account-grid').innerHTML = '<div class="loading">読込に失敗しました</div>'; });
  }
  function renderAccountGrid(items) {
    var grid = el('account-grid'); grid.innerHTML = '';
    el('all-hint').textContent = items.length + ' アカウント';
    if (items.length === 0) { grid.innerHTML = '<p class="loading">アクティブなアカウントがありません</p>'; return; }
    items.forEach(function (it) {
      var card = document.createElement('div'); card.className = 'acc-card';
      var dd = it.day_delta, pn = it.period_net;
      var ddHtml = dd == null ? '<span class="acc-deltas">前日比 —</span>' : '<span class="' + (dd >= 0 ? 'acc-up' : 'acc-down') + '">' + (dd >= 0 ? '▲ +' : '▼ ') + nf.format(dd) + '</span>';
      var pnHtml = pn == null ? '—' : '<b class="' + (pn >= 0 ? 'acc-up' : 'acc-down') + '">' + (pn >= 0 ? '+' : '') + nf.format(pn) + '</b>';
      card.innerHTML = '<div class="acc-name">' + escapeHtml(it.display_name || it.handle) + ' <span class="acc-plat">' + escapeHtml(it.platform_id) + '</span></div>' +
        '<div class="acc-followers">' + (it.followers == null ? '—' : nf.format(it.followers)) + '</div>' +
        '<div class="acc-deltas"><span>前日比 ' + ddHtml + '</span><span>期間 ' + pnHtml + '</span></div>' +
        '<div class="acc-spark"></div>';
      card.addEventListener('click', function () { selectAccount(it.account_id); });
      grid.appendChild(card);
      sparkline(card.querySelector('.acc-spark'), it.sparkline, cssVar('--followers'), 200, 30);
    });
  }
  // 横棒グラフ: 縦軸に全アカウント名(間引きなし)、横にゼロ基準の発散バー + 値ラベル。
  function renderAccountsNetBar(items) {
    var host = el('chart-accounts-net');
    var rows = items.map(function (it) { return { name: (it.display_name || it.handle), net: it.period_net == null ? 0 : it.period_net }; });
    rows.sort(function (a, b) { return b.net - a.net; });
    var W = chartW(host, 1130), rowH = 30, mT = 8, mB = 8, labelW = Math.min(210, Math.round(W * 0.36)), valW = W < 480 ? 52 : 74;
    var H = mT + mB + Math.max(1, rows.length) * rowH;
    var svg = newSvg(host, W, H);
    if (rows.length === 0) { drawEmpty(svg, W, 120); return; }
    // ゼロを自然な位置に置く: 全て正なら左端、全て負なら右端、混在なら比例位置。
    var nets = rows.map(function (r) { return r.net; });
    var lo = Math.min(0, Math.min.apply(null, nets)), hi = Math.max(0, Math.max.apply(null, nets));
    if (hi === lo) hi = lo + 1;
    var plotL = labelW, plotR = W - valW, plotW = plotR - plotL;
    function bx(v) { return plotL + ((v - lo) / (hi - lo)) * plotW; }
    var zx = bx(0);
    svg.appendChild(mk('line', { x1: zx, x2: zx, y1: mT, y2: H - mB, stroke: cssVar('--axis'), 'stroke-width': 1 }));
    rows.forEach(function (r, i) {
      var cy = mT + i * rowH + rowH / 2, up = r.net >= 0, x2 = bx(r.net);
      var color = up ? cssVar('--up') : cssVar('--down');
      var rx = Math.min(zx, x2), rw = Math.max(1, Math.abs(x2 - zx));
      svg.appendChild(mk('rect', { x: rx, y: cy - 8, width: rw, height: 16, rx: 3, fill: color }));
      var nm = mk('text', { x: labelW - 8, y: cy + 4, 'font-size': 11, fill: cssVar('--k-text'), 'text-anchor': 'end' });
      nm.textContent = trunc(r.name, Math.max(6, Math.floor((labelW - 10) / 11))); svg.appendChild(nm);
      var vlbl = mk('text', { x: W - 6, y: cy + 4, 'font-size': 11, 'font-weight': 700, fill: color, 'text-anchor': 'end' });
      vlbl.textContent = (r.net > 0 ? '+' : '') + nf.format(r.net); svg.appendChild(vlbl);
      // 行全体をホバー/タップ領域に(名前が切り詰められても full name + 値が読めるように)。
      var hit = mk('rect', { x: 0, y: cy - rowH / 2, width: W, height: rowH, fill: 'transparent' });
      var tipHtml = '<div class="tt-title">' + escapeHtml(r.name) + '</div><div class="tt-row"><i style="background:' + color + '"></i>期間純増 <b>' + (r.net > 0 ? '+' : '') + nf.format(r.net) + '</b></div>';
      bindPointer(hit, function (evt) { showTip(tipHtml, evt); }, hideTip);
      svg.appendChild(hit);
    });
  }

  // ---- データ取得(単一アカウント) ----
  function loadOverview() {
    if (isAll()) { el('overview-single').classList.add('hidden'); el('overview-all').classList.remove('hidden'); loadAllOverview(); return; }
    el('overview-single').classList.remove('hidden'); el('overview-all').classList.add('hidden');
    var r = periodRange(); el('kpi-grid').innerHTML = '<div class="loading">読込中...</div>';
    var base = { account_id: state.accountId, from: r.from, to: r.to };
    Promise.all([
      fetch('/ui/summary?' + qs(base)).then(function (x) { return x.json(); }),
      fetch('/ui/followers/diff?' + qs(Object.assign({ bucket: state.bucket }, base))).then(function (x) { return x.json(); }),
      fetch('/ui/likes/series?' + qs({ account_id: state.accountId, limit: 6 })).then(function (x) { return x.json(); })
    ]).then(function (res) {
      state.summary = res[0].summary || null; state.diff = res[1].diff || null; state.likes = res[2].likes || null;
      renderKPIs(); renderFollowersArea(); renderLikes(); renderDiffBar();
    }).catch(function () { el('kpi-grid').innerHTML = '<div class="loading">読込に失敗しました</div>'; });
  }
  function reloadDiffOnly() {
    if (isAll()) return;
    var r = periodRange();
    fetch('/ui/followers/diff?' + qs({ account_id: state.accountId, from: r.from, to: r.to, bucket: state.bucket })).then(function (x) { return x.json(); }).then(function (res) { state.diff = res.diff || null; renderFollowersArea(); renderDiffBar(); });
  }

  // ---- オーディエンス ----
  // 横棒グラフ(0基準・単系列)。年齢・性別で共用。値は常時ラベル表示。
  function renderHBarChart(hostId, rows, valueSuffix) {
    var host = el(hostId);
    var W = chartW(host, 520), rowH = 30, mT = 6, mB = 6, labelW = 90, valW = 66;
    var H = mT + mB + Math.max(1, rows.length) * rowH;
    var svg = newSvg(host, W, H);
    if (!rows || rows.length === 0) { drawEmpty(svg, W, 90); return; }
    var maxV = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
    var plotL = labelW, plotR = W - valW, plotW = plotR - plotL;
    rows.forEach(function (r, i) {
      var cy = mT + i * rowH + rowH / 2;
      var bw = maxV > 0 ? Math.max(1, (r.value / maxV) * plotW) : 1;
      svg.appendChild(mk('rect', { x: plotL, y: cy - 9, width: bw, height: 18, rx: 3, fill: cssVar('--k-interactive') }));
      var nm = mk('text', { x: labelW - 8, y: cy + 4, 'font-size': 11, fill: cssVar('--k-text'), 'text-anchor': 'end' });
      nm.textContent = r.label; svg.appendChild(nm);
      var vl = mk('text', { x: plotL + bw + 6, y: cy + 4, 'font-size': 11, 'font-weight': 700, fill: cssVar('--k-text'), 'text-anchor': 'start' });
      vl.textContent = nf.format(r.value) + (valueSuffix || ''); svg.appendChild(vl);
    });
  }
  // 時間帯棒グラフ(0-23時、JST表記)。online_followers 用。
  function renderHourBars(hostId, rows) {
    var host = el(hostId);
    var W = chartW(host, 560), H = 180, mL = 34, mR = 10, mT = 10, mB = 26;
    var svg = newSvg(host, W, H);
    if (!rows || rows.length === 0) { drawEmpty(svg, W, H); return; }
    var byHour = {};
    rows.forEach(function (r) { byHour[Number(r.bucket)] = r.value; });
    var maxV = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([1]));
    var n = 24, pw = W - mL - mR, ph = H - mT - mB, slot = pw / n, bw = Math.max(2, Math.min(slot - 2, 20));
    function y(v) { return mT + ph - (maxV > 0 ? (v / maxV) * ph : 0); }
    for (var h = 0; h < 24; h++) {
      var v = byHour[h] || 0;
      var cx = mL + slot * h + slot / 2, top = y(v), hgt = Math.max(1, mT + ph - top);
      var rect = mk('rect', { x: cx - bw / 2, y: top, width: bw, height: hgt, rx: 2, fill: cssVar('--k-interactive') });
      var title = mk('title', {}); title.textContent = h + '時: ' + nf.format(v) + '人'; rect.appendChild(title);
      svg.appendChild(rect);
      if (h % 3 === 0) { var lbl = mk('text', { x: cx, y: mT + ph + 15, 'font-size': 9, fill: cssVar('--k-text-subtle'), 'text-anchor': 'middle' }); lbl.textContent = h + '時'; svg.appendChild(lbl); }
    }
  }
  var GENDER_LABEL = { F: '女性', M: '男性', U: '不明' };
  function renderAudiencePlaceholder() {
    el('audience-placeholder').classList.remove('hidden');
    el('audience-content').classList.add('hidden');
  }
  function mockAudience() {
    return {
      audience: {
        collected_at: '2026-07-15T09:00:00Z',
        kinds: {
          demographics_age: [{ bucket: '18-24', value: 210 }, { bucket: '13-17', value: 120 }, { bucket: '25-34', value: 64 }, { bucket: '35-44', value: 18 }],
          demographics_gender: [{ bucket: 'F', value: 300 }, { bucket: 'M', value: 108 }, { bucket: 'U', value: 4 }],
          demographics_city: [{ bucket: 'Fukuoka', value: 88 }, { bucket: 'Kitakyushu', value: 41 }, { bucket: 'Kurume', value: 22 }, { bucket: 'Osaka', value: 15 }, { bucket: 'Tokyo', value: 12 }],
          online_followers: []
        }
      }
    };
  }
  function loadAudience() {
    if (isAll() || !state.managed) { renderAudiencePlaceholder(); return; }
    var url = '/ui/audience?account_id=' + encodeURIComponent(state.accountId);
    var p = MOCK ? Promise.resolve(mockAudience()) : fetch(url).then(function (r) { return r.json(); });
    p.then(function (data) {
      var audience = (data && data.audience) || { collected_at: null, kinds: {} };
      state.audience = audience;
      var kinds = audience.kinds || {};
      var hasData = !!audience.collected_at && Object.keys(kinds).some(function (k) { return (kinds[k] || []).length > 0; });
      if (!hasData) { renderAudiencePlaceholder(); return; }
      drawAudience(audience);
    }).catch(function () { renderAudiencePlaceholder(); });
  }
  function drawAudience(audience) {
      var kinds = audience.kinds || {};
      el('audience-placeholder').classList.add('hidden');
      el('audience-content').classList.remove('hidden');
      var d = new Date(audience.collected_at);
      el('audience-collected').textContent = '取得日: ' + (isNaN(d.getTime()) ? audience.collected_at : jstHour.format(d));
      renderHBarChart('chart-audience-age', (kinds.demographics_age || []).map(function (r) { return { label: r.bucket + '歳', value: r.value }; }), '人');
      renderHBarChart('chart-audience-gender', (kinds.demographics_gender || []).map(function (r) { return { label: GENDER_LABEL[r.bucket] || r.bucket, value: r.value }; }), '人');
      var cities = (kinds.demographics_city || []).slice(0, 10);
      var totalCity = cities.reduce(function (a, r) { return a + r.value; }, 0);
      var thead = '<thead><tr><th>都市</th><th>フォロワー数</th><th>割合</th></tr></thead>';
      var rows = cities.map(function (r) {
        var pctTxt = totalCity > 0 ? ((r.value / totalCity) * 100).toFixed(1) + '%' : '—';
        return '<tr><td>' + escapeHtml(r.bucket) + '</td><td>' + nf.format(r.value) + '</td><td>' + pctTxt + '</td></tr>';
      }).join('');
      el('audience-city-table').innerHTML = cities.length ? thead + '<tbody>' + rows + '</tbody>' : '<tbody><tr><td>データがありません</td></tr></tbody>';
      var hours = kinds.online_followers || [];
      var hoursHost = el('chart-audience-hours');
      if (hours.length === 0) { hoursHost.innerHTML = ''; el('audience-hours-note').hidden = false; }
      else { el('audience-hours-note').hidden = true; renderHourBars('chart-audience-hours', hours); }
  }

  // ---- 設定: 権限ゲート(v11)。SETTINGS_PASSWORD 未設定なら常に開放 ----
  function showSettingsLock(locked) {
    el('settings-lock').hidden = !locked;
    el('settings-content').hidden = locked;
  }
  function checkSettingsAuth() {
    if (MOCK) { showSettingsLock(false); return; }
    fetch('/ui/auth/status').then(function (r) { return r.json(); }).then(function (st) {
      showSettingsLock(!!(st.required && !st.authed));
    }).catch(function () { showSettingsLock(false); });
  }
  function wireSettingsLock() {
    el('settings-lock-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var status = el('settings-lock-status'); status.textContent = '確認中...';
      fetch('/ui/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: el('settings-password').value })
      }).then(function (r) {
        if (r.ok) { status.textContent = ''; el('settings-password').value = ''; showSettingsLock(false); loadGoal(); }
        else { status.textContent = 'パスワードが違います'; }
      }).catch(function () { status.textContent = '通信に失敗しました'; });
    });
  }

  // ---- 設定: フォロワー目標 ----
  function loadGoal() {
    var p = MOCK ? Promise.resolve({ settings: { follower_goal: '1000' } }) : fetch('/ui/app-settings').then(function (r) { return r.json(); });
    p.then(function (res) {
      var v = res && res.settings && res.settings.follower_goal;
      el('goal-input').value = v == null ? '' : v;
    }).catch(function () {});
  }
  function wireGoalForm() {
    el('goal-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var status = el('goal-status'); status.textContent = '保存中...';
      var val = el('goal-input').value.trim();
      fetch('/ui/app-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'follower_goal', value: val }) })
        .then(function (rr) {
          if (rr.status === 401) { status.textContent = ''; showSettingsLock(true); return; }
          status.textContent = rr.ok ? '保存しました' : '保存に失敗しました';
        })
        .catch(function () { status.textContent = '保存に失敗しました'; });
    });
  }

  // ---- ナビ ----
  function switchView(name) {
    ['overview', 'posts', 'audience', 'settings', 'events'].forEach(function (v) { el('view-' + v).classList.toggle('hidden', v !== name); });
    document.querySelectorAll('.nav-item').forEach(function (b) { b.classList.toggle('active', b.dataset.view === name); });
    if (name === 'posts') renderPosts();
    if (name === 'audience') loadAudience();
    if (name === 'settings') checkSettingsAuth();
  }

  // ---- 設定: アカウント管理(全項目編集 + 削除) ----
  function renderAccountsTable() {
    var table = el('accounts-table');
    var thead = '<thead><tr><th>ID</th><th>platform</th><th>handle</th><th>表示名</th><th>active</th><th>managed</th><th></th></tr></thead>';
    var rows = DATA.accounts.map(function (a) {
      return '<tr data-id="' + a.id + '" data-platform="' + escapeAttr(a.platform_id) + '">' +
        '<td>' + a.id + '</td><td>' + escapeHtml(a.platform_id) + '</td>' +
        '<td><input class="edit-input f-handle" value="' + escapeAttr(a.handle) + '" /></td>' +
        '<td><input class="edit-input f-display" value="' + escapeAttr(a.display_name || '') + '" placeholder="—" /></td>' +
        '<td><input type="checkbox" class="f-active" ' + (a.active ? 'checked' : '') + ' /></td>' +
        '<td><input type="checkbox" class="f-managed" ' + (a.managed ? 'checked' : '') + ' /></td>' +
        '<td><span class="row-actions"><button class="btn btn-primary btn-sm act-save">保存</button><button class="btn btn-danger btn-sm act-del">削除</button></span></td></tr>';
    }).join('');
    table.innerHTML = thead + '<tbody>' + rows + '</tbody>';
    table.querySelectorAll('tbody tr').forEach(function (tr) {
      var id = tr.dataset.id;
      tr.querySelector('.act-save').addEventListener('click', function () {
        var patch = { handle: tr.querySelector('.f-handle').value.trim(), display_name: tr.querySelector('.f-display').value.trim() || null, active: tr.querySelector('.f-active').checked, managed: tr.querySelector('.f-managed').checked };
        if (!patch.handle) { alert('handle は必須です'); return; }
        fetch('/ui/accounts/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
          .then(function (rr) { if (rr.ok) location.reload(); else if (rr.status === 401) showSettingsLock(true); else rr.json().then(function (j) { alert(j.error || '保存に失敗しました'); }); });
      });
      tr.querySelector('.act-del').addEventListener('click', function () {
        if (!confirm('このアカウントと全ての時系列データを削除します。よろしいですか?')) return;
        fetch('/ui/accounts/' + id, { method: 'DELETE' }).then(function (rr) { if (rr.ok) location.reload(); else if (rr.status === 401) showSettingsLock(true); else alert('削除に失敗しました'); });
      });
    });
  }
  function escapeAttr(s) { return escapeHtml(s); }
  function wireAddAccountForm() {
    var form = el('add-account-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault(); var fd = new FormData(form);
      fetch('/ui/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform_id: fd.get('platform_id'), handle: fd.get('handle'), display_name: fd.get('display_name') || null, managed: fd.get('managed') === 'on' }) })
        .then(function (rr) { if (rr.ok) location.reload(); else if (rr.status === 401) showSettingsLock(true); else rr.json().then(function (j) { alert(j.error || '追加に失敗しました'); }); });
    });
  }

  // ---- イベント ----
  var EVENT_LABEL = { anomaly: '急変動', collect_fail: '収集失敗', stale: '鮮度切れ', post_spike: '投稿の急伸', slump: '不調', llm_fail: '講評の失敗', notify_fail: '通知の失敗' };
  function typeLabel(t) { return EVENT_LABEL[t] || t; }
  function badgeClass(t) { return t === 'collect_fail' || t === 'notify_fail' ? 'badge-danger' : t === 'anomaly' || t === 'slump' || t === 'llm_fail' ? 'badge-warning' : 'badge-neutral'; }
  function renderEvents() {
    var container = el('events-list'); container.innerHTML = '';
    if (!DATA.events || DATA.events.length === 0) { container.innerHTML = '<p class="loading">イベントはありません</p>'; return; }
    DATA.events.forEach(function (ev) {
      var item = document.createElement('div'); item.className = 'event-item' + (ev.acknowledged ? ' acked' : '');
      var meta = document.createElement('div');
      meta.innerHTML = '<span class="badge ' + badgeClass(ev.type) + '">' + escapeHtml(typeLabel(ev.type)) + '</span> <strong>' + escapeHtml(ev.message) + '</strong><div class="event-meta">' + escapeHtml(fmtJst(String(ev.created_at).replace(' ', 'T') + (/[zZ]|[+-]\\d\\d:?\\d\\d$/.test(ev.created_at) ? '' : 'Z'), true)) + '</div>';
      var btn = document.createElement('button'); btn.className = 'btn btn-ghost btn-sm'; btn.textContent = ev.acknowledged ? '未確認に戻す' : '確認済にする';
      btn.addEventListener('click', function () { fetch('/ui/events/' + ev.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acknowledged: !ev.acknowledged }) }).then(function () { location.reload(); }); });
      item.appendChild(meta); item.appendChild(btn); container.appendChild(item);
    });
  }

  // ---- アカウントセレクト ----
  function selectAccount(id) {
    var sel = el('account-select'); sel.value = String(id); sel.dispatchEvent(new Event('change'));
  }
  function updateManagedAndLink() {
    var sel = el('account-select'); var o = sel.options[sel.selectedIndex];
    state.managed = o && o.dataset.managed === '1';
    el('monitor-link').href = isAll() ? '/monitor' : '/monitor?account_id=' + state.accountId;
  }
  function renderAccountSelect() {
    var sel = el('account-select'); sel.innerHTML = '';
    var allOpt = document.createElement('option'); allOpt.value = 'all'; allOpt.textContent = '全アカウント'; allOpt.dataset.managed = '0'; sel.appendChild(allOpt);
    DATA.accounts.filter(function (a) { return a.active; }).forEach(function (a) {
      var opt = document.createElement('option'); opt.value = a.id; opt.dataset.managed = a.managed ? '1' : '0'; opt.textContent = (a.display_name || a.handle);
      if (a.id === state.accountId) opt.selected = true; sel.appendChild(opt);
    });
    updateManagedAndLink();
    sel.addEventListener('change', function () {
      state.accountId = sel.value === 'all' ? 'all' : Number(sel.value);
      postsState.list = []; postsState.accountId = null; postsState.openId = null; postsState.series = {};
      updateManagedAndLink();
      loadOverview();
      if (!el('view-posts').classList.contains('hidden')) renderPosts();
      if (!el('view-audience').classList.contains('hidden')) loadAudience();
    });
  }

  // ---- 初期化 ----
  el('period-select').addEventListener('change', function () {
    state.days = Number(this.value);
    // 期間を狭めた結果いま選択中のバケットが成立しなくなったら日次に戻す(週次/月次のまま
    // 極端に狭い期間を見せて点がほぼ出ない状態を防ぐ)。
    var minDays = BUCKET_MIN_DAYS[state.bucket];
    if (minDays && state.days < minDays) {
      state.bucket = 'day';
      el('bucket-seg').querySelectorAll('button').forEach(function (btn) { btn.classList.toggle('active', btn.dataset.bucket === 'day'); });
    }
    loadOverview();
  });
  el('bucket-seg').addEventListener('click', function (e) {
    var b = e.target && e.target.dataset ? e.target.dataset.bucket : null; if (!b) return; state.bucket = b;
    this.querySelectorAll('button').forEach(function (btn) { btn.classList.toggle('active', btn.dataset.bucket === b); });
    var minDays = BUCKET_MIN_DAYS[b];
    if (minDays && state.days < minDays) {
      // 週次/月次に見合うレンジへ期間セレクタごと引き上げる。KPI も期間に連動するため
      // (diff だけの reloadDiffOnly ではなく) loadOverview で summary/likes も揃えて再取得する。
      state.days = minDays;
      el('period-select').value = String(minDays);
      loadOverview();
    } else {
      reloadDiffOnly();
    }
  });
  document.getElementById('nav').addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.nav-item') : null; if (btn && btn.dataset.view) switchView(btn.dataset.view);
  });

  el('posts-type-seg').addEventListener('click', function (e) {
    var t = e.target && e.target.dataset ? e.target.dataset.type : null; if (!t) return;
    postsState.type = t;
    this.querySelectorAll('button').forEach(function (b) { b.classList.toggle('active', b.dataset.type === t); });
    if (postsState.list.length) drawPostsTable();
  });
  el('posts-sort').addEventListener('change', function () {
    var k = this.value;
    if (k === 'posted_at' && postsState.sort === 'posted_at') postsState.asc = !postsState.asc; else { postsState.sort = k; postsState.asc = false; }
    drawPostsTable();
  });

  // 画面幅が変わったら(回転・ウィンドウの大きさ変更)、見えているグラフを描き直す。
  // スマホのスクロールでアドレスバーが出入りしても高さしか変わらないので、幅だけを見る。
  var lastW = window.innerWidth, resizeTimer = null;
  window.addEventListener('resize', function () {
    if (window.innerWidth === lastW) return; lastW = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (!el('view-overview').classList.contains('hidden')) {
        if (isAll()) { if (state.overviewItems) renderAccountsNetBar(state.overviewItems); }
        else if (state.summary) { renderFollowersArea(); renderLikes(); renderDiffBar(); }
      }
      if (!el('view-audience').classList.contains('hidden') && state.audience && !el('audience-content').classList.contains('hidden')) drawAudience(state.audience);
      if (!el('view-posts').classList.contains('hidden') && postsState.openId != null) {
        var d = el('posts-table').querySelector('.pdetail'); var p = postsState.list.filter(function (x) { return x.id === postsState.openId; })[0];
        if (d && p && postsState.series[p.id]) drawPostChart(d, p);
      }
    }, 150);
  });

  renderAccountSelect();
  renderAccountsTable();
  wireAddAccountForm();
  wireGoalForm();
  loadGoal();
  wireSettingsLock();
  renderEvents();
  loadOverview();
})();
`;
