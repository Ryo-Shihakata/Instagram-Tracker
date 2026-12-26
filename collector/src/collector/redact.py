"""ログ・エラー文から秘密を伏せる。

Graph API (`access_token=`)、YouTube Data API (`key=`)、トークン更新
(`access_token=`) はどれも秘密を URL のクエリに載せる。httpx の例外メッセージや
INFO ログには URL がそのまま入るため、何もしないと journald と、収集失敗の
イベント (D1 経由でダッシュボードに表示される) にトークンが残る。
"""

from __future__ import annotations

import logging
import re

_SECRET_PARAM_RE = re.compile(
    r"\b(access_token|client_secret|sessionid|key)=[^&\s'\"<>]+", re.IGNORECASE
)

# ingest に載せるエラー文の上限。worker 側でも切るが、送る前に短くしておく。
ERROR_MAX_CHARS = 500


def redact(text: str) -> str:
    """クエリ文字列中の秘密の値を `***` に置き換える。"""
    return _SECRET_PARAM_RE.sub(r"\1=***", text)


def error_text(exc: BaseException | str, limit: int = ERROR_MAX_CHARS) -> str:
    """例外を、伏せ字済み・長さ制限済みの1行の文字列にする。"""
    text = redact(str(exc)).replace("\n", " ")
    return text if len(text) <= limit else text[:limit] + "…"


class RedactingFilter(logging.Filter):
    """ログレコードの本文 (引数展開後) と例外テキストを伏せ字にするフィルタ。"""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # noqa: BLE001 - 書式エラーのレコードはそのまま通す
            return True
        record.msg = redact(message)
        record.args = None
        if record.exc_info and not record.exc_text:
            record.exc_text = logging.Formatter().formatException(record.exc_info)
        if record.exc_text:
            record.exc_text = redact(record.exc_text)
        return True


def install_log_redaction() -> None:
    """ルートロガーの全ハンドラに伏せ字フィルタを付け、httpx の URL 付き INFO ログを止める。"""
    for handler in logging.getLogger().handlers:
        if not any(isinstance(f, RedactingFilter) for f in handler.filters):
            handler.addFilter(RedactingFilter())
    # httpx は全リクエストの URL (クエリ込み) を INFO で出す
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
