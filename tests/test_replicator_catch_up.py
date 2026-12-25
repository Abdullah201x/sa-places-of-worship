"""The replicator loop: catching up, timestamps, bad diffs and lost connections."""
import io
import os
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from datetime import datetime, timezone

import psycopg
import pytest

pipeline_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "pipeline"))
if pipeline_dir not in sys.path:
    sys.path.insert(0, pipeline_dir)

import live_replicator as lr  # noqa: E402

EMPTY_OSC = b'<osmChange version="0.6"></osmChange>'
MOSQUE_OSC = b"""<osmChange version="0.6"><create>
  <node id="7" version="1" changeset="9" timestamp="2026-10-30T00:00:30Z" lat="24.7" lon="46.6">
    <tag k="amenity" v="place_of_worship"/><tag k="religion" v="muslim"/>
  </node></create></osmChange>"""
OLD_TS = datetime(2026, 10, 29, tzinfo=timezone.utc)


def ts(seq):
    return f"2026-10-30T00:{seq % 60:02d}:00Z"


class Stop(BaseException):
    """Ends the daemon loop from a fake sleep."""


class FakeDb:
    """Committed state shared by every connection."""

    def __init__(self, sequence=None, osm_timestamp=OLD_TS):
        self.state = sequence and {"sequence": sequence, "osm_timestamp": osm_timestamp}
        self.events = []
        self.version = "v1"
        self.fail_on = None  # SQL fragment that raises


class FakeConn:
    def __init__(self, db):
        self.db = db
        self.closed = False
        self.lost = False
        self.result = []

    @contextmanager
    def cursor(self):
        yield self

    @contextmanager
    def transaction(self):
        before = (self.db.state, list(self.db.events))
        try:
            yield
        except BaseException:
            self.db.state, self.db.events = before
            raise

    def execute(self, sql, params=None):
        if self.closed or self.lost:
            raise psycopg.OperationalError("the connection is lost")
        if self.db.fail_on and self.db.fail_on in sql:
            raise RuntimeError("write failed")
        self.result = []
        if "SELECT sequence" in sql:
            self.result = [self.db.state] if self.db.state else []
        elif "FROM dataset_versions" in sql:
            self.result = [{"version": self.db.version}]
        elif "INSERT INTO replication_state" in sql:
            self.db.state = {"sequence": params[0], "osm_timestamp": params[1]}
        elif "INSERT INTO change_events" in sql:
            self.db.events.append(params)

    def fetchone(self):
        return self.result[0] if self.result else None

    def fetchall(self):
        return self.result

    def close(self):
        self.closed = True


class Feed:
    """Fake replication server, plugged in below the module's own fetchers."""

    def __init__(self, newest):
        self.newest = newest
        self.diffs = {}
        self.states = {}  # sequence -> state file text, or an HTTP error code
        self.diff_requests = []

    def state_text(self, seq):
        return f"sequenceNumber={seq}\ntimestamp={ts(seq)}\n".replace("00:", r"00\:")

    def urlopen(self, req, timeout=None):
        name = req.full_url.removeprefix(lr.DEFAULT_REPLICATION_URL + "/")
        if name == "state.txt":
            return io.BytesIO(self.state_text(self.newest).encode())
        seq = int(name.split(".")[0].replace("/", ""))
        if name.endswith(".state.txt"):
            state = self.states.get(seq, self.state_text(seq))
            if isinstance(state, int):
                raise urllib.error.HTTPError(req.full_url, state, "error", {}, None)
            return io.BytesIO(state.encode())
        import gzip
        self.diff_requests.append(seq)
        return io.BytesIO(gzip.compress(self.diffs.get(seq, EMPTY_OSC)))


@pytest.fixture
def feed(monkeypatch):
    f = Feed(newest=105)
    monkeypatch.setattr(urllib.request, "urlopen", f.urlopen)
    monkeypatch.delenv("MANARA_LIVE_PLACES_SYNC", raising=False)
    return f


@pytest.fixture
def run_daemon(monkeypatch):
    """Runs the daemon until it has slept `sleeps` times; returns the sleeps."""
    def run(connect, sleeps, on_sleep=None):
        slept = []

        def fake_sleep(seconds):
            slept.append(seconds)
            if on_sleep:
                on_sleep(len(slept))
            if len(slept) >= sleeps:
                raise Stop

        monkeypatch.setattr(lr.time, "sleep", fake_sleep)
        with pytest.raises(Stop):
            lr.run_replicator(connect, 60)
        return slept
    return run


def test_catches_up_through_event_free_diffs_then_sleeps_the_interval(feed, run_daemon):
    db = FakeDb(100)
    slept = run_daemon(lambda: FakeConn(db), sleeps=6)
    assert feed.diff_requests == [101, 102, 103, 104, 105]
    assert slept == [lr.CATCH_UP_DELAY_SECONDS] * 4 + [60, 60]
    assert db.state == {"sequence": 105, "osm_timestamp": ts(105)}


def test_events_in_the_newest_diff_do_not_shorten_the_sleep(feed, run_daemon):
    feed.diffs[105] = MOSQUE_OSC
    db = FakeDb(104)
    assert run_daemon(lambda: FakeConn(db), sleeps=1) == [60]
    assert len(db.events) == 1


def test_once_processes_every_available_sequence(feed, monkeypatch):
    monkeypatch.setattr(lr.time, "sleep", lambda s: None)
    db = FakeDb(100)
    conn = FakeConn(db)
    lr.run_replicator(lambda: conn, 60, once=True)
    assert db.state["sequence"] == 105
    assert conn.closed


def test_once_propagates_errors(feed):
    feed.diffs[101] = b"<osmChange>"
    with pytest.raises(ET.ParseError):
        lr.run_replicator(lambda: FakeConn(FakeDb(100)), 60, once=True)


def test_dataset_swap_is_noticed_while_catching_up(feed, run_daemon, monkeypatch):
    clock = [0.0]
    loads = []
    monkeypatch.setattr(lr.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(lr, "load_known_places", lambda conn: loads.append(db.state["sequence"]) or {})
    db = FakeDb(100)

    def swap(n):
        if n == 1:
            clock[0] += lr.KNOWN_RELOAD_CHECK_SECONDS
            db.version = "v2"

    run_daemon(lambda: FakeConn(db), sleeps=4, on_sleep=swap)
    assert loads == [100, 102]


def test_records_the_sequence_and_element_timestamps_not_the_newest_remote(feed):
    feed.diffs[101] = MOSQUE_OSC
    db = FakeDb(100)
    assert lr.run_replication_step(FakeConn(db), {}) == 4
    assert db.state == {"sequence": 101, "osm_timestamp": ts(101)}
    assert db.events[0][2] == "2026-10-30T00:00:30Z"


@pytest.mark.parametrize("state", [
    404,
    "",
    "<html>not a state file</html>",
    "sequenceNumber=oops",
    "sequenceNumber=101\ntimestamp=soon",
    "sequenceNumber=105\ntimestamp=2026-10-30T00:45:00Z",
])
def test_unusable_state_file_keeps_the_previous_timestamp(feed, state):
    feed.states[101] = state
    db = FakeDb(100)
    lr.run_replication_step(FakeConn(db), {})
    assert db.state == {"sequence": 101, "osm_timestamp": OLD_TS}


def test_temporary_state_file_error_retries_the_sequence(feed):
    feed.states[101] = 503
    db = FakeDb(100)
    with pytest.raises(urllib.error.HTTPError):
        lr.run_replication_step(FakeConn(db), {})
    assert db.state["sequence"] == 100


def test_first_run_does_not_claim_freshness_it_cannot_prove(feed):
    feed.states[104] = 404
    feed.diffs[105] = b"<osmChange>"
    db = FakeDb()
    with pytest.raises(ET.ParseError):
        lr.run_replication_step(FakeConn(db), {})
    assert db.state == {"sequence": 104, "osm_timestamp": datetime(1970, 1, 1, tzinfo=timezone.utc)}


def test_malformed_diff_is_retried_with_backoff_and_never_skipped(feed, run_daemon):
    feed.diffs[101] = MOSQUE_OSC[:-20]
    db = FakeDb(100)

    def repair(n):
        assert db.state["sequence"] == 100
        assert db.events == []
        if n == 2:
            feed.diffs[101] = MOSQUE_OSC

    def on_sleep(n):
        if n <= 2:
            repair(n)

    assert run_daemon(lambda: FakeConn(db), sleeps=3, on_sleep=on_sleep) == [120, 240, lr.CATCH_UP_DELAY_SECONDS]
    assert db.state["sequence"] == 101
    assert len(db.events) == 1


def test_failed_pending_write_rolls_back_the_whole_sequence(feed, monkeypatch):
    monkeypatch.setenv("MANARA_LIVE_PLACES_SYNC", "1")
    feed.diffs[101] = MOSQUE_OSC.replace(b"</create>", b"""
      <way id="8" version="1"><nd ref="999"/><tag k="amenity" v="place_of_worship"/>
      <tag k="religion" v="muslim"/></way></create>""")
    db = FakeDb(100)
    db.fail_on = "INSERT INTO live_pending"
    with pytest.raises(RuntimeError):
        lr.run_replication_step(FakeConn(db), {})
    assert db.state["sequence"] == 100
    assert db.events == []


def test_lost_connection_is_replaced_after_a_backoff(feed, run_daemon):
    db = FakeDb(100)
    conns = []
    attempts = []

    def connect():
        attempts.append(1)
        if len(attempts) == 2:
            raise psycopg.OperationalError("the database system is starting up")
        conns.append(FakeConn(db))
        return conns[-1]

    def drop(n):
        if n == 1:
            conns[0].lost = True

    slept = run_daemon(connect, sleeps=4, on_sleep=drop)
    # processed, lost, still starting up, reconnected
    assert slept == [lr.CATCH_UP_DELAY_SECONDS, 120, 240, lr.CATCH_UP_DELAY_SECONDS]
    assert db.state["sequence"] == 102
    assert len(conns) == 2
    assert all(c.closed for c in conns)


def test_other_errors_keep_the_connection(feed, run_daemon):
    feed.diffs[101] = b"<osmChange>"
    conns = []

    def connect():
        conns.append(FakeConn(FakeDb(100)))
        return conns[-1]

    run_daemon(connect, sleeps=3)
    assert len(conns) == 1


def test_known_places_load_does_not_hide_a_lost_connection():
    conn = FakeConn(FakeDb(100))
    conn.lost = True
    with pytest.raises(psycopg.OperationalError):
        lr.load_known_places(conn)


def test_nothing_is_processed_until_the_known_places_are_loaded(feed, run_daemon):
    db = FakeDb(100)
    db.fail_on = "FROM dataset_versions"

    def on_sleep(n):
        if n == 2:
            assert feed.diff_requests == []
            db.fail_on = None

    assert run_daemon(lambda: FakeConn(db), sleeps=3, on_sleep=on_sleep) == [120, 240, lr.CATCH_UP_DELAY_SECONDS]
    assert db.state["sequence"] == 101
