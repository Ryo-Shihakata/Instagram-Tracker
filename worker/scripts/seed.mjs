// 手元用の架空のデータ（SQL を標準出力へ）。何度流しても同じ
const out = [`DELETE FROM post_snapshots; DELETE FROM posts; DELETE FROM snapshots; DELETE FROM events; DELETE FROM reports; DELETE FROM accounts;`,
  `INSERT INTO accounts (id, platform_id, handle, display_name, active, managed) VALUES (1,'instagram','example_account','サンプル高校生徒会',1,1),(2,'instagram','example_school','サンプル高校',1,0),(3,'instagram','example_club','サンプル高校ダンス部',1,0);`];
const now = Date.now();
const iso = (t) => new Date(t).toISOString();
for (const [id, base, step] of [[1, 640, 2.9], [2, 5800, 3.7], [3, 800, -0.6]])
  for (let d = 40; d >= 0; d--) out.push(`INSERT INTO snapshots (account_id, collected_at, followers, following, posts, source${id === 1 ? ', reach, views' : ''}) VALUES (${id},'${iso(now - d * 864e5 - 6e4)}',${Math.round(base + (40 - d) * step + Math.sin(d) * 3)},100,50,'seed'${id === 1 ? `,${300 + ((d * 37) % 400)},${700 + ((d * 91) % 900)}` : ''});`);
for (let p = 1; p <= 6; p++) {
  const at = now - p * 5 * 864e5;
  out.push(`INSERT INTO posts (id, account_id, external_id, url, posted_at, caption_head) VALUES (${p},1,'X${p}','https://www.instagram.com/p/X${p}/','${iso(at)}','体育祭の準備 その${p}');`);
  for (const h of [1, 6, 24, 72, 120]) if (at + h * 36e5 < now) out.push(`INSERT INTO post_snapshots (post_id, collected_at, likes, comments, views) VALUES (${p},'${iso(at + h * 36e5)}',${Math.round(30 * Math.log2(h + 1) + p * 4)},${p},${Math.round(300 * Math.log2(h + 1))});`);
}
out.push(`INSERT INTO events (id, type, account_id, message) VALUES (1,'stale',2,'@example_school が 40時間 収集されていません');`);
process.stdout.write(out.join('\n'));
