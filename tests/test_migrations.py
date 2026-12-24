import os
import sys
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "pipeline"))

from app.database import run_migrations
from load_db import NORMALIZE_INDEXES, run_retention_cleanup


@pytest.mark.skipif(not os.getenv("MANARA_DATABASE_URL"), reason="requires PostGIS")
def test_snapshot_indexes_do_not_multiply():
    from uuid import uuid4

    import psycopg
    from psycopg import sql

    with psycopg.connect(os.environ["MANARA_DATABASE_URL"]) as conn:
        with conn.transaction(force_rollback=True):
            schema = sql.Identifier("snapshot_" + uuid4().hex)
            conn.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
            conn.execute(sql.SQL("SET LOCAL search_path TO {}").format(schema))
            conn.execute("CREATE TABLE gaps (id int PRIMARY KEY, region_code text, grid_x int)")
            conn.execute("CREATE INDEX gaps_staging_region_code_idx2 ON gaps (region_code)")
            conn.execute("CREATE INDEX custom_grid ON gaps (grid_x)")
            for _ in range(2):
                conn.execute("CREATE INDEX IF NOT EXISTS idx_gaps_region ON gaps (region_code)")
                conn.execute(NORMALIZE_INDEXES)
                conn.execute("CREATE TABLE gaps_staging (LIKE gaps INCLUDING ALL)")
                conn.execute("DROP TABLE gaps")
                conn.execute("ALTER TABLE gaps_staging RENAME TO gaps")
                conn.execute(NORMALIZE_INDEXES)
                indexes = conn.execute(
                    "SELECT indexname FROM pg_indexes WHERE schemaname=current_schema()"
                    " AND tablename='gaps'"
                ).fetchall()
                assert len(indexes) == 3
                assert ("idx_gaps_region",) in indexes


def test_run_migrations_applies_unapplied(tmp_path):
    # Setup dummy migrations
    mig1 = tmp_path / "001_test.sql"
    mig1.write_text("CREATE TABLE test_table (id INT);", encoding="utf-8")
    mig2 = tmp_path / "002_test.sql"
    mig2.write_text("ALTER TABLE test_table ADD COLUMN name TEXT;", encoding="utf-8")

    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value.__enter__.return_value = mock_cur
    mock_cur.fetchall.return_value = []  # None applied yet

    applied = run_migrations(mock_conn, migrations_dir=str(tmp_path))

    assert applied == ["001_test.sql", "002_test.sql"]
    executed_statements = [c[0][0] for c in mock_cur.execute.call_args_list]
    assert any("CREATE TABLE test_table" in s for s in executed_statements)
    assert any("ALTER TABLE test_table" in s for s in executed_statements)


def test_run_migrations_skips_already_applied(tmp_path):
    mig1 = tmp_path / "001_test.sql"
    mig1.write_text("CREATE TABLE test_table (id INT);", encoding="utf-8")
    mig2 = tmp_path / "002_test.sql"
    mig2.write_text("ALTER TABLE test_table ADD COLUMN name TEXT;", encoding="utf-8")

    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value.__enter__.return_value = mock_cur
    mock_cur.fetchall.return_value = [{"id": "001_test.sql"}]

    applied = run_migrations(mock_conn, migrations_dir=str(tmp_path))

    assert applied == ["002_test.sql"]


def test_run_retention_cleanup():
    mock_conn = MagicMock()
    mock_cur = MagicMock()
    mock_conn.cursor.return_value.__enter__.return_value = mock_cur
    mock_cur.rowcount = 3

    run_retention_cleanup(mock_conn, retention_days=180)

    executed = [c[0][0] for c in mock_cur.execute.call_args_list]
    assert any("DELETE FROM sessions" in s for s in executed)
    assert any("DELETE FROM review_events" in s for s in executed)
    assert any("DELETE FROM tile_events" in s for s in executed)


@pytest.mark.parametrize("row,expected", [({"can_migrate": False}, False), ((True,), True)])
def test_startup_respects_schema_permissions(monkeypatch, row, expected):
    from app import schema

    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value.fetchone.return_value = row
    init, migrate = MagicMock(), MagicMock()
    monkeypatch.setattr(schema, "init_app_tables", init)
    monkeypatch.setattr(schema, "run_migrations", migrate)
    assert schema.migrate_on_startup(conn) is expected
    assert init.called == migrate.called == expected
