/**
 * 日時文字列の正規化。
 *
 * D1 の日時列(collected_at / posted_at / ran_at)は文字列比較で範囲検索しているため、
 * 形式が混ざると境界がずれる。Graph API は `2026-12-07T08:28:49+0000`、collector の
 * 他経路は `2026-12-07T08:28:49Z` を返していたので、ingest の入口で
 * `YYYY-MM-DDTHH:MM:SSZ`(UTC・秒まで)に揃える。
 */

/** 解釈できれば `YYYY-MM-DDTHH:MM:SSZ`、できなければ null。 */
export function normalizeIso(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  // `+0000` のようなコロン無しオフセットも Date.parse は受け付けるが、念のため補う。
  const s = value.trim().replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
