"""Answers from the review tab: private to the mapper who gave them, one per question."""
import os
import sys
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))

from app.auth import get_current_user  # noqa: E402
from app.database import get_db  # noqa: E402
from app.main import app  # noqa: E402

URL = "/api/v1/reviews/answers"
CSRF = {"X-Manara-CSRF": "1", "Origin": "https://manara.saudiosm.org"}


@pytest.fixture
def cur():
    return MagicMock()


@pytest.fixture
def client(cur):
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur

    def override_get_db():
        yield conn

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c
    app.dependency_overrides.clear()


def login():
    app.dependency_overrides[get_current_user] = lambda: {"osm_uid": 42}


def test_anonymous_gets_401(client):
    assert client.get(URL).status_code == 401
    body = {"kind": "gap", "ref": "11669,6178", "answer": "dismissed"}
    assert client.put(URL, json=body, headers=CSRF).status_code == 401


def test_returns_only_the_callers_answers(client, cur):
    login()
    cur.fetchall.return_value = [
        {"kind": "issue", "ref": "way/20@2/duplicate_poi", "answer": "fixed"},
        {"kind": "wiki", "ref": "Q55", "answer": "unsure"},
    ]
    r = client.get(URL)
    assert r.json() == {"answers": {"issue/way/20@2/duplicate_poi": "fixed", "wiki/Q55": "unsure"}}
    assert r.headers["cache-control"] == "private, no-store"
    sql, params = cur.execute.call_args.args
    assert "WHERE osm_uid = %s" in sql
    assert params == (42,)


@pytest.mark.parametrize("kind,ref", [
    ("issue", "way/20@2/duplicate_poi"), ("gap", "11669,6178"), ("wiki", "Q55"), ("change", "8"),
])
def test_an_answer_can_be_given_again(client, cur, kind, ref):
    login()
    r = client.put(URL, json={"kind": kind, "ref": ref, "answer": "confirmed"}, headers=CSRF)
    assert r.status_code == 200, r.text
    sql, params = cur.execute.call_args.args
    assert "ON CONFLICT (kind, ref, osm_uid)" in sql
    assert params == (kind, ref, 42, "confirmed")


def test_needs_csrf(client):
    login()
    assert client.put(URL, json={"kind": "wiki", "ref": "Q55", "answer": "unsure"}).status_code == 403


@pytest.mark.parametrize("body", [
    {"kind": "place", "ref": "Q55", "answer": "unsure"},
    {"kind": "wiki", "ref": "Q55", "answer": "maybe"},
    {"kind": "wiki", "ref": "55", "answer": "unsure"},
    {"kind": "wiki", "ref": "Q55\n", "answer": "unsure"},
    {"kind": "gap", "ref": "11669", "answer": "unsure"},
    {"kind": "issue", "ref": "way/20/duplicate_poi", "answer": "unsure"},
    {"kind": "issue", "ref": "area/20@2/duplicate_poi", "answer": "unsure"},
    {"kind": "change", "ref": "1;drop", "answer": "unsure"},
])
def test_rejects_refs_and_answers_it_does_not_know(client, cur, body):
    login()
    assert client.put(URL, json=body, headers=CSRF).status_code == 422
    cur.execute.assert_not_called()
