"""Overload protection: fail-fast pool, in-flight cap, response cache, index-friendly search."""
import asyncio
import os
import sys
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from psycopg_pool import PoolTimeout

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))

from app import cache, database
from app.database import get_db
from app.main import app
from app.overload import ConcurrencyLimitMiddleware


@pytest.fixture
def db_mocks():
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value.__enter__.return_value = mock_cur
    mock_cur.fetchall.return_value = []
    mock_cur.fetchone.return_value = None

    def override_get_db():
        yield mock_conn

    app.dependency_overrides[get_db] = override_get_db
    yield mock_conn, mock_cur
    app.dependency_overrides.clear()


# --- fail-fast pool -----------------------------------------------------------

def test_exhausted_pool_returns_503_with_retry_after(monkeypatch):
    fake_pool = MagicMock()
    fake_pool.getconn.side_effect = PoolTimeout("timed out")
    monkeypatch.setattr(database, "pool", fake_pool)
    monkeypatch.setattr(database, "init_pool", lambda: None)
    monkeypatch.setattr(database, "close_pool", lambda: None)

    with TestClient(app, raise_server_exceptions=False) as c:
        res = c.get("/api/v1/search?q=mosque")

    assert res.status_code == 503
    assert res.headers["retry-after"] == "5"
    fake_pool.getconn.assert_called_with(timeout=database.POOL_TIMEOUT_SECONDS)
    fake_pool.putconn.assert_not_called()


def test_connection_is_returned_after_request(monkeypatch):
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value.fetchall.return_value = []
    fake_pool = MagicMock()
    fake_pool.getconn.return_value = conn
    monkeypatch.setattr(database, "pool", fake_pool)
    monkeypatch.setattr(database, "init_pool", lambda: None)
    monkeypatch.setattr(database, "close_pool", lambda: None)

    with TestClient(app, raise_server_exceptions=False) as c:
        assert c.get("/api/v1/search?q=mosque").status_code == 200
        assert c.get("/api/v1/stats").status_code == 200

    assert fake_pool.putconn.call_count == 2


def test_db_context_propagates_body_errors_under_override(db_mocks):
    with pytest.raises(ValueError), database.get_db_context():
        raise ValueError("boom")


# --- in-flight cap ------------------------------------------------------------

def _run(scope_path, middleware):
    sent = []

    async def receive():
        return {"type": "http.request", "body": b""}

    async def send(message):
        sent.append(message)

    asyncio.run(middleware({"type": "http", "path": scope_path}, receive, send))
    return sent


def test_concurrency_limit_sheds_overflow_with_503():
    calls = []

    async def inner(scope, receive, send):
        calls.append(scope["path"])

    mw = ConcurrencyLimitMiddleware(inner, max_inflight=2)
    mw.inflight = 2  # two requests already being served

    sent = _run("/api/v1/stats", mw)
    assert calls == []
    assert sent[0]["status"] == 503
    assert (b"retry-after", b"5") in sent[0]["headers"]

    # Health checks still go through, so a busy API is not restarted.
    _run("/api/healthz", mw)
    assert calls == ["/api/healthz"]


def test_concurrency_limit_releases_slot_after_errors():
    async def failing(scope, receive, send):
        raise RuntimeError("boom")

    mw = ConcurrencyLimitMiddleware(failing, max_inflight=1)
    with pytest.raises(RuntimeError):
        _run("/api/v1/stats", mw)
    assert mw.inflight == 0


def test_concurrency_limit_is_installed():
    assert any(m.cls is ConcurrencyLimitMiddleware for m in app.user_middleware)


# --- response cache -----------------------------------------------------------

def test_stats_are_cached_and_public(db_mocks):
    _, mock_cur = db_mocks
    mock_cur.fetchone.return_value = {"total_places": 1}

    with TestClient(app, raise_server_exceptions=False) as c:
        first = c.get("/api/v1/stats")
        mock_cur.fetchone.return_value = {"total_places": 2}
        second = c.get("/api/v1/stats")

    assert first.json() == second.json() == {"total_places": 1}
    assert first.headers["cache-control"] == f"public, max-age={cache.PUBLIC_TTL_SECONDS}"
    assert mock_cur.execute.call_count == 1


def test_leaderboard_cache_is_keyed_by_limit(db_mocks):
    _, mock_cur = db_mocks
    with TestClient(app, raise_server_exceptions=False) as c:
        c.get("/api/v1/leaderboard?limit=10")
        c.get("/api/v1/leaderboard?limit=10")
        c.get("/api/v1/leaderboard?limit=20")
    assert mock_cur.execute.call_count == 2


def test_meta_404_is_not_cached(db_mocks):
    _, mock_cur = db_mocks
    with TestClient(app, raise_server_exceptions=False) as c:
        res = c.get("/api/v1/meta")
        assert res.status_code == 404
        assert "public" not in res.headers.get("cache-control", "")
        c.get("/api/v1/meta")
    assert mock_cur.execute.call_count == 2


def test_cache_expires(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(cache.time, "monotonic", lambda: now[0])
    values = iter([1, 2])
    assert cache.cached("k", 60, lambda: next(values)) == 1
    now[0] += 59
    assert cache.cached("k", 60, lambda: next(values)) == 1
    now[0] += 2
    assert cache.cached("k", 60, lambda: next(values)) == 2


# --- search -------------------------------------------------------------------

def test_search_filters_only_on_indexed_columns(db_mocks):
    _, mock_cur = db_mocks
    with TestClient(app, raise_server_exceptions=False) as c:
        assert c.get("/api/v1/search?q=Mosque").status_code == 200
    sql = mock_cur.execute.call_args[0][0]
    where = sql.split("WHERE", 1)[1]
    assert "LOWER(" not in where and "COALESCE(" not in where
    assert "p.name_en %% %s" in where
