"""Sheds load before it can pile up inside the API process.

Every sync endpoint and dependency runs on AnyIO's 40-thread pool, and the
database pool is much smaller. When more requests are admitted than can be
served, they queue in memory (the API was OOM-killed at its 256 MiB cap) and
compete for threads with the requests already holding connections. Capping
in-flight requests well below the thread pool keeps the queue bounded and
answers the overflow at once with 503 + Retry-After.
"""
import json
import logging
import os

logger = logging.getLogger(__name__)

DEFAULT_MAX_INFLIGHT = 24

# Health checks must keep answering while the API is merely busy, or the
# container would be restarted during a traffic spike.
EXEMPT_PREFIXES = ("/api/healthz",)


class ConcurrencyLimitMiddleware:
    def __init__(self, app, max_inflight: int | None = None):
        self.app = app
        if max_inflight is None:
            max_inflight = int(os.environ.get("MANARA_MAX_INFLIGHT", DEFAULT_MAX_INFLIGHT))
        self.max_inflight = max_inflight
        self.inflight = 0

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"].startswith(EXEMPT_PREFIXES):
            await self.app(scope, receive, send)
            return

        # The event loop is single-threaded and there is no await between the
        # check and the increment, so no lock is needed.
        if self.inflight >= self.max_inflight:
            logger.warning("Shedding request: %d requests in flight", self.inflight)
            await _send_busy(send)
            return

        self.inflight += 1
        try:
            await self.app(scope, receive, send)
        finally:
            self.inflight -= 1


async def _send_busy(send):
    body = json.dumps({"detail": "The server is busy. Please retry shortly."}).encode()
    await send({
        "type": "http.response.start",
        "status": 503,
        "headers": [
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode()),
            (b"retry-after", b"5"),
            (b"cache-control", b"no-store"),
        ],
    })
    await send({"type": "http.response.body", "body": body})
