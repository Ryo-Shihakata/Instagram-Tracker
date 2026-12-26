"""2026-12-08 見直しで足した振る舞いのテスト。

- outbox の flush: 恒久的な拒否 (400) は退けて次へ進む / 一時的な失敗 (500) は止める /
  同時に走る2つの flush が同じ outbox を二重に送らない
- ログ・エラー文からの秘密の伏せ字
- Graph API: エラー文に access_token を含めない / posted_at を `...Z` 形式にする
"""

from __future__ import annotations

import asyncio
import json
import logging

import httpx
import pytest
import respx

from collector.client import WorkersClient
from collector.main import _flush_outbox, _watchdog_seconds
from collector.platforms.instagram_graph import (
    IGGraphFetchError,
    InstagramGraphCollector,
    _to_utc_iso,
)
from collector.redact import RedactingFilter, error_text, redact
from collector.store import LocalStore

BASE_URL = "https://fake-worker.example.workers.dev"


def _payload(handle: str) -> dict:
    return {"snapshots": [], "runs": [{"platform": "instagram", "handle": handle,
                                       "ran_at": "2026-12-08T00:00:00Z", "status": "ok"}]}


# ---- flush --------------------------------------------------------------------


@pytest.mark.asyncio
@respx.mock
async def test_flush_skips_permanently_rejected_item_and_continues(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if body["runs"][0]["handle"] == "gone":
            return httpx.Response(400, json={"error": "unknown_accounts"})
        return httpx.Response(200, json={"ok": True})

    route = respx.post(f"{BASE_URL}/ingest").mock(side_effect=handler)
    with LocalStore(tmp_path / "local.sqlite") as store:
        store.enqueue_outbox(_payload("gone"), "t")
        store.enqueue_outbox(_payload("acct1"), "t")
        await _flush_outbox(WorkersClient(BASE_URL, "s"), store)

        assert route.call_count == 2
        assert store.pending_outbox() == []  # 400 の1件が後ろを詰まらせない
        rows = store._conn.execute("SELECT sent, last_error FROM outbox ORDER BY id").fetchall()
        assert rows[0]["sent"] == 2 and "400" in rows[0]["last_error"]
        assert rows[1]["sent"] == 1


@pytest.mark.asyncio
@respx.mock
async def test_flush_stops_on_transient_error_and_keeps_items(tmp_path):
    route = respx.post(f"{BASE_URL}/ingest").mock(return_value=httpx.Response(503))
    with LocalStore(tmp_path / "local.sqlite") as store:
        store.enqueue_outbox(_payload("acct1"), "t")
        store.enqueue_outbox(_payload("acct2"), "t")
        await _flush_outbox(WorkersClient(BASE_URL, "s"), store)

        assert route.call_count == 1  # 先頭で止まり、次の run で再送する
        assert len(store.pending_outbox()) == 2


@pytest.mark.asyncio
@respx.mock
async def test_concurrent_flushes_do_not_send_twice(tmp_path):
    """毎時の graph-only と全件収集が重なっても、同じ outbox を二重に送らない。"""

    async def slow_ok(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.05)
        return httpx.Response(200, json={"ok": True})

    route = respx.post(f"{BASE_URL}/ingest").mock(side_effect=slow_ok)
    db = tmp_path / "local.sqlite"
    with LocalStore(db) as setup:
        for handle in ("a", "b", "c"):
            setup.enqueue_outbox(_payload(handle), "t")

    with LocalStore(db) as store1, LocalStore(db) as store2:
        await asyncio.gather(
            _flush_outbox(WorkersClient(BASE_URL, "s"), store1),
            _flush_outbox(WorkersClient(BASE_URL, "s"), store2),
        )
        assert route.call_count == 3
        assert store1.pending_outbox() == []


def test_watchdog_graph_only_finishes_before_systemd_timeout(monkeypatch):
    monkeypatch.delenv("COLLECTOR_WATCHDOG_SECONDS", raising=False)
    assert _watchdog_seconds(graph_only=True) < 900  # collector-graph.service TimeoutStartSec
    assert _watchdog_seconds(graph_only=False) < 1800  # collector.service TimeoutStartSec


# ---- redact -------------------------------------------------------------------


def test_redact_hides_tokens_in_urls():
    text = (
        "Client error '400 Bad Request' for url "
        "'https://graph.instagram.com/v25.0/1/insights?metric=reach&access_token=IGAAsecret123'"
        " and https://www.googleapis.com/youtube/v3/channels?part=statistics&key=AIzaSecret"
    )
    out = redact(text)
    assert "IGAAsecret123" not in out and "AIzaSecret" not in out
    assert "access_token=***" in out and "key=***" in out
    assert "metric=reach" in out  # 秘密以外は残す


def test_error_text_truncates_and_flattens():
    out = error_text(RuntimeError("line1\nline2 " + "x" * 2000))
    assert "\n" not in out
    assert len(out) <= 501


def test_log_filter_redacts_formatted_message():
    record = logging.LogRecord(
        "httpx", logging.INFO, __file__, 1, "HTTP Request: GET %s", ("https://x/?access_token=T0K",), None
    )
    RedactingFilter().filter(record)
    assert "T0K" not in record.getMessage()


# ---- Graph API ----------------------------------------------------------------


@pytest.mark.asyncio
@respx.mock
async def test_graph_error_message_has_no_token():
    respx.get(url__startswith="https://graph.instagram.com/").mock(
        return_value=httpx.Response(
            400, json={"error": {"message": "Error validating access token", "code": 190}}
        )
    )
    collector = InstagramGraphCollector(token="IGAAsupersecret", ig_user_id="123")
    with pytest.raises(IGGraphFetchError) as excinfo:
        await collector.fetch("example_account")
    message = str(excinfo.value)
    assert "IGAAsupersecret" not in message
    assert "HTTP 400" in message and "code 190" in message


def test_graph_timestamp_is_normalized_to_utc_z():
    assert _to_utc_iso("2026-12-07T08:28:49+0000") == "2026-12-07T08:28:49Z"
    assert _to_utc_iso("2026-12-07T17:28:49+0900") == "2026-12-07T08:28:49Z"
    assert _to_utc_iso(None) is None
    assert _to_utc_iso("not a date") is None
