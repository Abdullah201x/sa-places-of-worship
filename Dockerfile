# syntax=docker/dockerfile:1

# Stage 1: Build the Vite frontend
FROM node:26-alpine AS builder

WORKDIR /app

COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
# vite.config.js reads the CSP from ../deploy/Caddyfile.container
COPY deploy/ ../deploy/
COPY content/ ../content/

ARG VITE_UMAMI_WEBSITE_ID=401cdcc1-cbfb-4962-8fc7-9d906f900bff
ENV VITE_UMAMI_WEBSITE_ID=$VITE_UMAMI_WEBSITE_ID

RUN npm run build

# Stage 2: Precompress once at build time, so the 2-vCPU VPS doesn't gzip
# ~20 MB of data for every new visitor; Caddy serves the .br/.gz copies.
FROM alpine:3.25 AS compress

RUN apk add --no-cache brotli gzip

COPY --from=builder /app/dist /srv/manara/dist

# Copy dataset files into the data directory (fallback when volume is unmounted)
COPY summary.json \
     places_of_worship_sa.geojson \
     worship_gaps_sa.json \
     sa_boundary.geojson \
     sa_regions.geojson \
     mosque_sizes.json \
     mosque_anomalies.json \
     suggested_mosques_sa.geojson \
     tag_stats_sa.json \
     tags.json \
     /srv/manara/data/

RUN find /srv/manara -type f \( -name '*.html' -o -name '*.js' -o -name '*.mjs' -o -name '*.css' -o -name '*.json' \
       -o -name '*.geojson' -o -name '*.svg' -o -name '*.txt' \) \
       -exec gzip -9 -k {} \; -exec brotli -q 11 -k {} \;

# Stage 3: Fast, secure Caddy edge container
FROM caddy:2.11-alpine

ARG RELEASE_REVISION=unknown
ENV RELEASE_REVISION=$RELEASE_REVISION

COPY deploy/Caddyfile.container /etc/caddy/Caddyfile
COPY --from=compress /srv/manara /srv/manara

USER 65534:65534
EXPOSE 80

# Traefik sends no visitors here until the first check passes, and Coolify removes
# the old container about 5 s after this one starts. Check every second at first,
# or each deploy leaves the site answering 503 until the 30 s interval is up.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
