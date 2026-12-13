import sys

import pytest


@pytest.fixture(autouse=True)
def _clear_response_cache():
    """Cached API responses must not leak between tests that mock different rows."""
    cache = sys.modules.get("app.cache")
    if cache is not None:
        cache.clear()
    yield
    cache = sys.modules.get("app.cache")
    if cache is not None:
        cache.clear()
