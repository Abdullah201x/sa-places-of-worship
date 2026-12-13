"""Small in-process TTL cache for read endpoints whose data changes only when
the dataset refreshes or the updater runs.

A hit never touches the database pool. On a miss only one thread recomputes
a given key; concurrent callers for that key wait for its result instead of
all querying PostGIS at once.
"""
import threading
import time
from collections.abc import Callable, Hashable
from typing import Any

_entries: dict[Hashable, tuple[float, Any]] = {}
_locks: dict[Hashable, threading.Lock] = {}
_locks_guard = threading.Lock()


def cached(key: Hashable, ttl_seconds: float, compute: Callable[[], Any]) -> Any:
    entry = _entries.get(key)
    if entry is not None and entry[0] > time.monotonic():
        return entry[1]

    with _locks_guard:
        lock = _locks.setdefault(key, threading.Lock())
    with lock:
        entry = _entries.get(key)
        if entry is not None and entry[0] > time.monotonic():
            return entry[1]
        value = compute()
        _entries[key] = (time.monotonic() + ttl_seconds, value)
        return value


def clear() -> None:
    _entries.clear()


# Shared freshness for the cached public endpoints: the server cache and the
# Cache-Control max-age use the same window.
PUBLIC_TTL_SECONDS = 60


def mark_public(response, max_age: int = PUBLIC_TTL_SECONDS) -> None:
    response.headers["Cache-Control"] = f"public, max-age={max_age}"
