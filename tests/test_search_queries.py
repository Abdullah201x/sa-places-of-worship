import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.routers.search import search_places


@pytest.mark.parametrize("query", ["   ", "%%", "ــ", "َِ", " a "])
def test_empty_or_short_search_does_not_query_all_places(query):
    conn = MagicMock()
    assert search_places(query, 20, conn) == {"query": query.strip(), "count": 0, "results": []}
    conn.cursor.assert_not_called()


def test_normalized_search_still_matches_arabic_and_escapes_wildcards():
    conn = MagicMock()
    cursor = conn.cursor.return_value.__enter__.return_value
    cursor.fetchall.return_value = []
    search_places("  جَامِع%  ", 20, conn)
    _, params = cursor.execute.call_args.args
    assert params[-3:] == ("%مسجد%", "%جَامِع\\%%", 20)
