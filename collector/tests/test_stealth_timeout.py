"""手段3 が固まったときに1件の失敗で打ち切れること (2026-12 の収集停止の再発防止)。"""

from __future__ import annotations

import asyncio
import sys
import threading
import time
import types

import pytest

from collector.platforms import instagram
from collector.platforms.instagram import IGFetchError, InstagramCollector, _run_in_daemon_thread


def test_daemon_thread_returns_value() -> None:
    assert asyncio.run(_run_in_daemon_thread(lambda: 42, timeout=5)) == 42


def test_daemon_thread_propagates_exception() -> None:
    def boom() -> None:
        raise ValueError("x")

    with pytest.raises(ValueError):
        asyncio.run(_run_in_daemon_thread(boom, timeout=5))


def test_daemon_thread_times_out_without_blocking_shutdown() -> None:
    release = threading.Event()
    started = time.monotonic()
    with pytest.raises(TimeoutError):
        asyncio.run(_run_in_daemon_thread(lambda: release.wait(30), timeout=0.2))
    # asyncio.run の後始末が固まったスレッドを待たないこと
    assert time.monotonic() - started < 3
    release.set()


def test_hung_stealth_browser_becomes_fetch_error(monkeypatch: pytest.MonkeyPatch) -> None:
    release = threading.Event()

    class HangingFetcher:
        @staticmethod
        def fetch(*args: object, **kwargs: object) -> None:
            release.wait(30)

    fake = types.ModuleType("scrapling.fetchers")
    fake.StealthyFetcher = HangingFetcher  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "scrapling.fetchers", fake)
    monkeypatch.setattr(instagram, "STEALTH_HARD_TIMEOUT_SECONDS", 0.2)

    collector = InstagramCollector(ig_sessionid="dummy", enable_stealth=True)
    started = time.monotonic()
    with pytest.raises(IGFetchError, match="hung"):
        asyncio.run(collector._fetch_via_stealth_browser("someone"))
    assert time.monotonic() - started < 3
    release.set()
