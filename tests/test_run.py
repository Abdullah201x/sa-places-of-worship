import datetime
import threading
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

import run

UTC = datetime.timezone.utc


def test_parse_state_reads_sequence_number():
    text = ("# original OSM minutely replication sequence number 7348838\n"
            "timestamp=2026-10-28T21\\:21\\:02Z\nsequenceNumber=3869\n")
    assert run.parse_state(text) == 3869
    assert run.parse_state("timestamp=x\n") is None


def _fake_extract(monkeypatch, tmp_path, local, remote):
    pbf = tmp_path / "gcc.osm.pbf"
    pbf.write_bytes(b"")
    monkeypatch.setattr(run, "PBF_PATH", str(pbf))
    monkeypatch.setattr(run, "replication_header", lambda path: (local, "https://example.org/updates/"))
    if isinstance(remote, Exception):
        def fail(url):
            raise remote
        monkeypatch.setattr(run, "remote_sequence", fail)
    else:
        monkeypatch.setattr(run, "remote_sequence", lambda url: remote)


def test_update_available_only_when_geofabrik_is_ahead(monkeypatch, tmp_path):
    _fake_extract(monkeypatch, tmp_path, 3868, 3869)
    assert run.update_available() is True
    _fake_extract(monkeypatch, tmp_path, 3869, 3869)
    assert run.update_available() is False


def test_update_available_falls_back_to_a_run_when_the_check_fails(monkeypatch, tmp_path):
    _fake_extract(monkeypatch, tmp_path, 3869, OSError("network down"))
    assert run.update_available() is True


def test_update_available_without_an_extract(monkeypatch, tmp_path):
    monkeypatch.setattr(run, "PBF_PATH", str(tmp_path / "missing.pbf"))
    assert run.update_available() is True


def test_failed_run_is_retried_after_six_hours():
    now = datetime.datetime(2026, 10, 30, 12, 0, tzinfo=UTC)
    failed = {"last_result": "failed", "last_attempt": "2026-10-30T05:30:00+00:00"}
    assert run.failed_run_due(failed, now) is True
    recent = {"last_result": "failed", "last_attempt": "2026-10-30T09:00:00+00:00"}
    assert run.failed_run_due(recent, now) is False
    assert run.failed_run_due({"last_result": "no new data", "last_attempt": "2026-10-29T00:00:00+00:00"}, now) is False
    assert run.failed_run_due({}, now) is False


def test_killed_run_is_retried():
    now = datetime.datetime(2026, 10, 30, 12, 0, tzinfo=UTC)
    assert run.failed_run_due({"last_result": "running", "last_attempt": "2026-10-30T05:30:00+00:00"}, now) is True


def _pipeline(monkeypatch, tmp_path, step_error=None):
    """run_once() with every external step faked; returns the list of publishes."""
    published = []
    (tmp_path / "current").mkdir(exist_ok=True)
    for name, value in {"STATE_DIR": tmp_path, "PUBLISH_DIR": tmp_path, "CURRENT_LINK": tmp_path / "current",
                        "LOCK_PATH": tmp_path / "run.lock", "STATUS_PATH": tmp_path / "status.json"}.items():
        monkeypatch.setattr(run, name, str(value))

    def run_steps():
        if step_error:
            raise step_error
    monkeypatch.setattr(run, "download", lambda *a, **k: False)
    monkeypatch.setattr(run, "run_steps", run_steps)
    monkeypatch.setattr(run, "run_step", lambda step: None)
    monkeypatch.setattr(run, "publish", lambda: published.append(1) or "v1")
    return published


@pytest.mark.parametrize("error", [RuntimeError("step failed"), KeyboardInterrupt()])
def test_an_update_whose_run_did_not_finish_is_still_published(monkeypatch, tmp_path, error):
    published = _pipeline(monkeypatch, tmp_path, step_error=error)
    monkeypatch.setattr(run, "update_extract", lambda: True)
    try:
        run.run_once()
    except KeyboardInterrupt:
        pass
    assert published == []

    # The extract is up to date now, so the next check finds nothing new
    published = _pipeline(monkeypatch, tmp_path)
    monkeypatch.setattr(run, "update_extract", lambda: False)
    assert run.run_once() is True
    assert published == [1]
    assert run.run_once() is True
    assert published == [1]
    assert run.read_status()["last_result"] == "no new data"


def test_truncated_download_is_not_kept(tmp_path):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", "100")
            self.send_header("ETag", '"new"')
            self.end_headers()
            self.wfile.write(b"x" * 40)  # then the connection drops

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.handle_request, daemon=True).start()
    dest = tmp_path / "sa.json"
    dest.write_text("previous")
    try:
        with pytest.raises((OSError, HTTPException)):
            run.download(f"http://127.0.0.1:{server.server_port}/", str(dest), etag_path=str(dest) + ".etag")
    finally:
        server.server_close()
    assert dest.read_text() == "previous"
    assert not (tmp_path / "sa.json.etag").exists()
