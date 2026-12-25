"""Simultaneous POST /api/v1/edits must not hold the database pool or block the event loop."""
import asyncio
import os
import sys
import threading
from contextlib import nullcontext
from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest
from psycopg_pool import PoolTimeout

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))

from app import database
from app.limiter import limiter
from app.main import app
from app.routers import edits

POOL_SIZE = 2
REPORTS = 8
UID = 12345
OSMCHANGE = b"""<osmChange version="0.6"><modify>
  <way id="9999" version="2"><tag k="amenity" v="place_of_worship"/><tag k="religion" v="muslim"/></way>
</modify></osmChange>"""


class FakeCursor:
    rowcount = 1

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self.sql = sql

    def fetchone(self):
        if "FROM sessions" in self.sql:
            return {"osm_uid": UID, "is_admin": False, "last_seen_at": datetime.now(timezone.utc)}
        return None

    def fetchall(self):
        return [{"osm_id": 9999}]


class FakePool:
    """A pool of POOL_SIZE connections that records who takes them."""

    def __init__(self):
        self.free = threading.Semaphore(POOL_SIZE)
        self.lock = threading.Lock()
        self.held = 0
        self.threads = set()

    def getconn(self, timeout):
        self.threads.add(threading.get_ident())
        if not self.free.acquire(timeout=timeout):
            raise PoolTimeout("timed out")
        with self.lock:
            self.held += 1
        return SimpleNamespace(cursor=FakeCursor, transaction=nullcontext)

    def putconn(self, conn):
        with self.lock:
            self.held -= 1
        self.free.release()


@pytest.fixture
def pool(monkeypatch):
    fake = FakePool()
    monkeypatch.setattr(database, "pool", fake)
    monkeypatch.setattr(database, "POOL_TIMEOUT_SECONDS", 1)
    monkeypatch.setattr(limiter, "enabled", False)
    return fake


def test_more_reports_than_connections_all_succeed(pool, monkeypatch):
    all_waiting = None
    waiting = 0
    held_during_osm = []

    class FakeOsm:
        """OSM answers no report until every report is waiting for it."""

        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def get(self, url, headers=None):
            nonlocal waiting
            waiting += 1
            if waiting == REPORTS:
                held_during_osm.append(pool.held)
                all_waiting.set()
            await asyncio.wait_for(all_waiting.wait(), 5)
            return SimpleNamespace(status_code=200, json=lambda: {"changeset": {
                "uid": UID, "open": False, "tags": {"comment": "Fix #sa-worship-map"}}})

        def stream(self, method, url, headers=None):
            async def aiter_bytes():
                yield OSMCHANGE
            return nullcontext(SimpleNamespace(status_code=200, aiter_bytes=aiter_bytes))

    monkeypatch.setattr(edits, "httpx", SimpleNamespace(AsyncClient=FakeOsm))

    async def report_all():
        nonlocal all_waiting
        all_waiting = asyncio.Event()
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test",
                                     cookies={"manara_session": "token"}) as client:
            return threading.get_ident(), await asyncio.gather(*(
                client.post("/api/v1/edits", json={"changeset_id": 1 + i}, headers={"X-Manara-CSRF": "1"})
                for i in range(REPORTS)))

    loop_thread, responses = asyncio.run(report_all())

    assert [r.status_code for r in responses] == [200] * REPORTS, [r.text for r in responses]
    assert all(r.json()["verified"] for r in responses)
    assert held_during_osm == [0], "a report kept its connection while waiting for OSM"
    assert loop_thread not in pool.threads, "the event loop waited for a database connection"
    assert pool.held == 0


def test_report_without_a_session_is_rejected_and_releases_its_connection(pool):
    async def report():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.post("/api/v1/edits", json={"changeset_id": 1}, headers={"X-Manara-CSRF": "1"})

    assert asyncio.run(report()).status_code == 401
    assert pool.held == 0
