"""Storing a verified edit against a real database."""
import os
import sys
from contextlib import nullcontext

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))

from app.routers import edits

UID = 990000043
CHANGESET = 990000043
OBJECTS = [{"type": "way", "id": 9999}]


@pytest.fixture
def conn(monkeypatch):
    """A connection holding one place, a 'fixed' mark on it and a sprint tile around it; all rolled back."""
    if not os.getenv("MANARA_DATABASE_URL"):
        pytest.skip("requires PostGIS")
    import psycopg
    from app.schema import init_app_tables
    from psycopg.rows import dict_row

    with psycopg.connect(os.environ["MANARA_DATABASE_URL"], row_factory=dict_row) as c, c.transaction(force_rollback=True):
        c.execute("CREATE EXTENSION IF NOT EXISTS postgis")
        init_app_tables(c)
        # Temporary, so it hides any real table of that name
        c.execute("CREATE TEMP TABLE places (osm_type text, osm_id bigint, poi_node_id bigint, geom geometry(Point, 4326))")
        c.execute("INSERT INTO places VALUES ('way', 9999, NULL, ST_SetSRID(ST_MakePoint(46.7, 24.7), 4326))")
        c.execute("INSERT INTO users (osm_uid, display_name) VALUES (%s, 'test')", (UID,))
        c.execute("INSERT INTO review_marks (osm_type, osm_id, osm_uid, status, version) VALUES ('way', 9999, %s, 'fixed', 1)", (UID,))
        c.execute("""
            WITH s AS (
                INSERT INTO sprints (slug, title, area, hashtag, created_by)
                VALUES ('test-990000043', '{}', '{}', '#test', %s) RETURNING id
            )
            INSERT INTO sprint_tiles (sprint_id, tile_id, bbox)
            SELECT id, t.tile_id, t.bbox FROM s,
                (VALUES ('990000043-in', '{46.6,24.6,46.8,24.8}'::real[]), ('990000043-out', '{40,20,41,21}'::real[])) AS t(tile_id, bbox)
        """, (UID,))
        monkeypatch.setattr(edits, "get_db_context", lambda: nullcontext(c))
        yield c


def store():
    return edits._store_verified_edit(CHANGESET, UID, "Fix #sa-worship-map", OBJECTS, [])


def recorded(conn):
    edit = conn.execute("SELECT objects FROM edits WHERE changeset_id = %s", (CHANGESET,)).fetchone()
    mark = conn.execute("SELECT verified_changeset FROM review_marks WHERE osm_uid = %s", (UID,)).fetchone()
    return edit and edit["objects"], mark["verified_changeset"]


def test_an_edit_flags_only_the_sprint_tile_around_it(conn):
    assert store() == 1
    assert recorded(conn) == (OBJECTS, CHANGESET)
    flagged = conn.execute("SELECT tile_id FROM sprint_tiles WHERE pending_refresh AND tile_id LIKE '990000043-%'").fetchall()
    assert [r["tile_id"] for r in flagged] == ["990000043-in"]


def test_a_sprint_tile_failure_keeps_the_edit_and_its_marks(conn, caplog):
    conn.execute("ALTER TABLE sprint_tiles RENAME TO sprint_tiles_gone")
    assert store() == 1
    assert recorded(conn) == (OBJECTS, CHANGESET)
    assert "sprint tiles" in caplog.text


def test_a_repeated_report_survives_a_sprint_tile_failure(conn):
    store()
    conn.execute("UPDATE review_marks SET verified_changeset = NULL WHERE osm_uid = %s", (UID,))
    conn.execute("ALTER TABLE sprint_tiles RENAME TO sprint_tiles_gone")
    assert edits._rebind_recorded_edit(CHANGESET, UID)["verified_marks_updated"] == 1
    assert recorded(conn) == (OBJECTS, CHANGESET)
