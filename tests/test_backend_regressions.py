"""API defects that only showed with real rows, real routing or a second user."""

import os
import sys
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))

from app.auth import get_current_user, verify_csrf
from app.database import get_db
from app.limiter import limiter
from app.main import app

DB_URL = os.environ.get("MANARA_DATABASE_URL")
needs_db = pytest.mark.skipif(not DB_URL, reason="needs MANARA_DATABASE_URL (PostGIS)")
UID, OTHER = 990000201, 990000202


@pytest.fixture
def client():
    limiter.reset()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()
    limiter.reset()


@pytest.fixture
def cur(client):
    conn = MagicMock()
    cur = conn.cursor.return_value.__enter__.return_value
    cur.fetchall.return_value = []
    app.dependency_overrides[get_db] = lambda: conn
    return cur


@pytest.fixture
def db(client):
    import psycopg
    from psycopg.rows import dict_row

    from app.schema import init_app_tables, run_migrations
    from load_db import init_db

    with psycopg.connect(DB_URL) as conn, conn.transaction(force_rollback=True):
        init_db(conn)
        init_app_tables(conn)
        run_migrations(conn)
        conn.row_factory = dict_row
        app.dependency_overrides[get_db] = lambda: conn
        yield conn


def _add_place(conn, osm_id, name, religion="muslim", area=1):
    conn.execute(
        """INSERT INTO places (id, osm_type, osm_id, name, religion, geom_type, geom, region_code, area_m2)
           VALUES (%s, 'way', %s, %s, %s, 'Polygon', ST_SetSRID(ST_MakePoint(46, 24), 4326), 'SA-99', %s)""",
        (osm_id, osm_id, name, religion, area),
    )


@needs_db
def test_issue_pages_do_not_overlap(client, db):
    db.execute("DELETE FROM issues")
    db.execute("DELETE FROM places")
    for osm_id in range(1, 151):
        _add_place(db, osm_id, "x")
    db.execute("""
        INSERT INTO issues (rule_id, osm_type, osm_id)
        SELECT r, 'way', g FROM generate_series(1, 150) g,
             unnest(ARRAY['missing_name', 'stale_data', 'size_too_small', 'qibla_deviation']) r
        ORDER BY md5(g::text || r)
    """)
    seen = []
    for offset in range(0, 600, 7):
        page = client.get("/api/v1/issues", params={"limit": 7, "offset": offset}).json()["issues"]
        seen += [(i["osm_id"], i["rule_id"]) for i in page]
    assert len(seen) == len(set(seen)) == 600


@needs_db
def test_deleting_an_account_frees_only_its_own_tile_locks(client, db):
    db.execute("INSERT INTO users (osm_uid, display_name) VALUES (%s, 'a'), (%s, 'b')", (UID, OTHER))
    sprint = db.execute("""
        INSERT INTO sprints (slug, title, area, hashtag, created_by)
        VALUES ('zz-regression', '{}', '{}', '#zz', 1) RETURNING id
    """).fetchone()["id"]
    tiles = [
        ("own-map", "mapping", UID, None),
        ("own-check", "validating", UID, OTHER),
        ("others-check", "validating", OTHER, UID),
    ]
    for tile, state, lock, mapped_by in tiles:
        db.execute(
            """INSERT INTO sprint_tiles (sprint_id, tile_id, bbox, state, lock_uid, lock_display_name,
                                         lock_kind, lock_expires_at, mapped_by)
               VALUES (%s, %s, '{46,24,47,25}', %s, %s, 'n', 'k', NOW() + INTERVAL '1 hour', %s)""",
            (sprint, tile, state, lock, mapped_by),
        )
    app.dependency_overrides[get_current_user] = lambda: {"osm_uid": UID}
    app.dependency_overrides[verify_csrf] = lambda: None

    assert client.delete("/api/v1/me").status_code == 200

    rows = {r["tile_id"]: r for r in db.execute("SELECT * FROM sprint_tiles WHERE sprint_id = %s", (sprint,))}
    # Left in 'mapping' without a lock, nobody could take the tile or see it expire.
    assert (rows["own-map"]["state"], rows["own-map"]["lock_uid"], rows["own-map"]["rev"]) == ("ready", None, 2)
    assert (rows["own-check"]["state"], rows["own-check"]["mapped_by"]) == ("mapped", OTHER)
    other = rows["others-check"]
    assert (other["state"], other["lock_uid"], other["rev"], other["mapped_by"]) == ("validating", OTHER, 1, None)
    assert other["lock_expires_at"] is not None


@needs_db
def test_region_page_lists_only_named_places(client, db):
    db.execute("""
        INSERT INTO regions (code, osm_id, name, name_en, geom)
        VALUES ('SA-99', 1, 'Ù…Ù†Ø·Ù‚Ø©', 'Region', ST_MakeEnvelope(45, 23, 47, 25, 4326))
    """)
    _add_place(db, 990000301, "Mosque", area=900)
    _add_place(db, 990000302, "Place of Worship", "unknown", area=800)
    _add_place(db, 990000303, "Ù…Ø³Ø¬Ø¯ Ø§Ù„Ù†ÙˆØ±", area=100)
    html = client.get("/region/SA-99").text
    assert "/place/way/990000303" in html
    assert "/place/way/990000301" not in html and "/place/way/990000302" not in html


def test_place_page_of_an_unnamed_non_muslim_place(client, cur):
    cur.fetchone.return_value = {
        "osm_type": "way", "osm_id": 5, "version": 1, "name": "Place of Worship", "name_en": "Place of Worship",
        "religion": "christian", "denomination": "unknown", "area_m2": None, "qibla_dev": None,
        "region_code": None, "region_name": None, "lat": 24.0, "lon": 46.0,
    }
    html = client.get("/place/way/5").text
    assert 'content="noindex, follow"' in html  # the sitemap leaves it out too
    assert '"@type": "PlaceOfWorship"' in html and '"@type": "Mosque"' not in html
    assert "unknown" not in html
