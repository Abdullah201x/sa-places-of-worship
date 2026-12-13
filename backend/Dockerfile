# syntax=docker/dockerfile:1
FROM python:3.15-slim

ENV PYTHONUNBUFFERED=1
# Only trust X-Forwarded-* from private (Docker network) addresses. Rate limiting
# does not rely on this: it keys on the X-Real-IP header Caddy sets (app/limiter.py).
ENV FORWARDED_ALLOW_IPS=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16

WORKDIR /app

COPY backend/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app/ /app/app/
COPY backend/migrations/ /app/migrations/

# Create unprivileged manara user and group for container security
RUN groupadd -g 10001 manara \
    && useradd -u 10001 -g manara -d /home/manara -m manara \
    && chown -R manara:manara /app /home/manara

USER manara

EXPOSE 8010

# Marks the container unhealthy when the API stops answering (e.g. wedged
# under overload). Pair with Coolify's health-based restart or an autoheal
# sidecar, since plain Docker does not restart unhealthy containers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/api/healthz', timeout=4)"]

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8010", "--proxy-headers"]
