#!/usr/bin/env python3
"""
Manara Live Replicator (Coolify service `manara-live`).

Continuously streams minutely replication diffs from OpenStreetMap,
identifies changes affecting places of worship across Saudi Arabia,
evaluates change flags, and writes to `change_events` (source = 'live')
and `replication_state` in PostgreSQL.

Maintains a tiny memory footprint (<192 MiB) and respects OSMF policies:
- Sets polite User-Agent
- Follows redirects to OSMF mirrors
- Backs off exponentially on HTTP 429/503
- Drops `user` and `uid`, keeping only `changeset`
"""

import gzip
import io
import os
import sys
import time
import xml.etree.ElementTree as ET
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from change_rules import compute_tag_diff, evaluate_change_flags
from common import configure_utf8_output, normalize_arabic
from tag_stats import SNAPSHOT_TAG_KEYS, props_to_tags
from worship_tags import is_worship_tagged

configure_utf8_output()

DEFAULT_REPLICATION_URL = "https://planet.openstreetmap.org/replication/minute"
USER_AGENT = "Manara/1.0 (+https://manara.saudiosm.org)"
CATCH_UP_DELAY_SECONDS = 1  # pause between diffs while behind, to stay polite to the server
KNOWN_RELOAD_CHECK_SECONDS = 600  # how often to check for a daily dataset swap
BULK_CREATE_WARN = 50  # worship creates in one changeset worth a log line

# Saudi Arabia approximate bounding box for fast pre-filtering
SA_BBOX = (34.5, 16.0, 55.7, 32.2)  # min_lon, min_lat, max_lon, max_lat


def parse_state_txt(content: str) -> dict[str, Any]:
    """
    Parses OpenStreetMap replication state.txt file.
    Example:
      sequenceNumber=6543210
      timestamp=2026-10-30T00\\:01\\:00Z
    """
    data = {}
    for line in content.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().replace(r"\:", ":")
            if k == "sequenceNumber":
                data["sequence"] = int(v)
            elif k == "timestamp":
                data["timestamp"] = v
    return data


def format_sequence_path(seq: int) -> str:
    """
    Formats a sequence number into the standard 9-digit 3-tier path:
    e.g. 6123456 -> '006/123/456'
    """
    s = f"{seq:09d}"
    return f"{s[0:3]}/{s[3:6]}/{s[6:9]}"


def build_diff_url(base_url: str, seq: int) -> str:
    """Builds the full URL for a sequence .osc.gz diff."""
    base = base_url.rstrip("/")
    path = format_sequence_path(seq)
    return f"{base}/{path}.osc.gz"


def is_in_sa_bbox(lat: float, lon: float) -> bool:
    """Fast bounding box test for Saudi Arabia."""
    min_lon, min_lat, max_lon, max_lat = SA_BBOX
    return min_lon <= lon <= max_lon and min_lat <= lat <= max_lat


def load_known_places(conn) -> dict[tuple[str, int], dict[str, Any]]:
    """
    Loads the known-places cache: (osm_type, osm_id) -> {"lat", "lon", "region_code", "tags"} for the
    ~14k places in the daily dataset plus live-created ones. Enables tag diffing,
    worship-tag removal detection, and deletion recognition.
    """
    import psycopg

    known: dict[tuple[str, int], dict[str, Any]] = {}
    with conn.cursor() as cur:
        for table in ("places", "live_places"):
            # Tombstones are not active places.
            where = "geom IS NOT NULL" + (" AND NOT COALESCE(deleted, FALSE)" if table == "live_places" else "")
            try:
                cur.execute(
                    f"SELECT osm_type, osm_id, ST_Y(geom) AS lat, ST_X(geom) AS lon, region_code, tags FROM {table} WHERE {where};"
                )
                for row in cur.fetchall():
                    if isinstance(row, dict):
                        osm_type = row["osm_type"]
                        osm_id = int(row["osm_id"])
                        lat = row["lat"]
                        lon = row["lon"]
                        region_code = row.get("region_code")
                        tags_val = row.get("tags")
                    else:
                        osm_type = row[0]
                        osm_id = int(row[1])
                        lat = row[2]
                        lon = row[3]
                        region_code = row[4] if len(row) > 4 else None
                        tags_val = row[5] if len(row) > 5 else {}

                    if isinstance(tags_val, str):
                        try:
                            import json
                            tags_val = json.loads(tags_val)
                        except Exception:
                            tags_val = {}
                    place_info = {"lat": lat, "lon": lon}
                    if region_code:
                        place_info["region_code"] = region_code
                    if tags_val:
                        if table == "places":
                            # GeoJSON properties, not raw tags: see _comparable_tags
                            place_info["snapshot"] = True
                            if tags_val.get("poi_node_keys"):
                                place_info["poi_node_keys"] = tags_val["poi_node_keys"]
                            tags_val = props_to_tags(tags_val)
                        place_info["tags"] = tags_val
                    known[(osm_type, osm_id)] = place_info
            except psycopg.OperationalError:
                raise  # a lost connection must not look like an empty table
            except Exception as e:
                print(f"[WARN] Could not load known places from {table}: {e}")
    return known


def _comparable_tags(cached: dict[str, Any], tags: dict[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    """
    (old tags, new tags) limited to what can be compared. The daily dataset keeps only
    some keys, and a building's may come from the POI node merged into it: differences
    in the others are not edits. Places already seen live have their full tags.
    """
    old_tags = cached.get("tags") or {}
    if not cached.get("snapshot"):
        return old_tags, tags
    keys = SNAPSHOT_TAG_KEYS - set(cached.get("poi_node_keys") or ())
    if "female" not in tags:
        keys -= {"female"}  # the dataset also fills it from female:prayer_room and similar keys
    return ({k: v for k, v in old_tags.items() if k in keys},
            {k: v for k, v in tags.items() if k in keys})


def _resolve_centroid(elem, diff_nodes: dict[int, tuple[float, float]]) -> tuple[float, float] | None:
    """Mean of the member nodes that appear in this diff, or None if none do."""
    if elem.tag.lower() == "way":
        refs = [int(nd.attrib["ref"]) for nd in elem.findall("nd") if nd.attrib.get("ref")]
    else:
        refs = [
            int(m.attrib["ref"]) for m in elem.findall("member")
            if m.attrib.get("type") == "node" and m.attrib.get("ref")
        ]
    coords = [diff_nodes[r] for r in refs if r in diff_nodes]
    if not coords:
        return None
    return (sum(c[0] for c in coords) / len(coords), sum(c[1] for c in coords) / len(coords))


def parse_osc_stream(
    xml_bytes: bytes,
    known_places: dict[tuple[str, int], dict[str, Any]] | None = None,
    pending: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """
    Parses OSM changeset diff XML (.osc) from uncompressed bytes.
    Extracts created, modified, and deleted worship places inside Saudi Arabia.
    Strictly drops `user` and `uid`.

    The minutely feed is planet-wide, so an object is only kept when it can be
    tied to Saudi Arabia:
    - objects in `known_places` (the dataset cache) are always kept, located by
      their cached position (needed for deletions, which carry no tags);
    - other worship-tagged nodes must be inside the SA bbox;
    - other worship-tagged ways/relations are located from nodes in the same
      diff; if that fails they are appended to `pending` (when given) for the
      daily run to confirm, and otherwise dropped.

    Raises on malformed XML, so the caller retries the diff instead of skipping it.
    """
    known_places = known_places or {}
    events = []
    # Places already changed by this diff, which can hold several versions of one object (None: deleted)
    changed: dict[tuple[str, int], dict[str, Any] | None] = {}
    root = ET.fromstring(xml_bytes)

    # Node positions in this diff, used to place ways and relations
    diff_nodes: dict[int, tuple[float, float]] = {}
    for action_node in root:
        if action_node.tag.lower() not in ("create", "modify"):
            continue
        for elem in action_node:
            if elem.tag.lower() == "node" and elem.attrib.get("lat") is not None and elem.attrib.get("lon") is not None:
                diff_nodes[int(elem.attrib.get("id", 0))] = (float(elem.attrib["lat"]), float(elem.attrib["lon"]))

    # root contains children: <create>, <modify>, <delete>
    for action_node in root:
        action_tag = action_node.tag.lower()
        if action_tag not in ("create", "modify", "delete"):
            continue

        kind = "created" if action_tag == "create" else ("modified" if action_tag == "modify" else "deleted")

        for elem in action_node:
            osm_type = elem.tag.lower()  # node, way, relation
            if osm_type not in ("node", "way", "relation"):
                continue

            osm_id = int(elem.attrib.get("id", 0))
            version = int(elem.attrib.get("version", 1))
            changeset_id = int(elem.attrib.get("changeset", 0)) or None
            key = (osm_type, osm_id)
            cached = changed[key] if key in changed else known_places.get(key)

            # Collect tags
            tags = {}
            for tag_elem in elem.findall("tag"):
                k = tag_elem.attrib.get("k")
                v = tag_elem.attrib.get("v")
                if k and v:
                    tags[k] = v

            # Deletions have no tags, so only known places can be recognised.
            # Other objects must be worship-tagged, unless they are known
            # places (a known place losing its tags is still a change).
            if kind == "deleted":
                if not cached:
                    continue
            elif not is_worship_tagged(tags) and not cached:
                continue

            # Locate the object
            lat_str = elem.attrib.get("lat")
            lon_str = elem.attrib.get("lon")
            lat = float(lat_str) if lat_str is not None else None
            lon = float(lon_str) if lon_str is not None else None
            if lat is None or lon is None:
                if osm_type != "node":
                    centroid = _resolve_centroid(elem, diff_nodes) if kind != "deleted" else None
                    if centroid is not None:
                        lat, lon = centroid
                if (lat is None or lon is None) and cached:
                    lat, lon = cached["lat"], cached["lon"]

            if not cached:
                if lat is None or lon is None:
                    # A worship-tagged way/relation we can't place yet
                    if pending is not None and osm_type != "node":
                        pending.append({
                            "osm_type": osm_type,
                            "osm_id": osm_id,
                            "version": version,
                            "tags": tags,
                            "node_refs": [
                                int(nd.attrib["ref"]) for nd in elem.findall("nd") if nd.attrib.get("ref")
                            ],
                        })
                    continue
                if not is_in_sa_bbox(lat, lon):
                    continue

            name = tags.get("name") or tags.get("name:ar") or tags.get("name:en") or ""
            name_norm = normalize_arabic(name) if name else ""

            old_tags = cached.get("tags") or {} if cached else {}
            new_tags = tags if kind != "deleted" else {}
            if kind == "modified":
                if cached:
                    old_tags, new_tags = _comparable_tags(cached, tags)
                tag_diff = compute_tag_diff(old_tags, new_tags)
            elif kind == "deleted":
                tag_diff = compute_tag_diff(old_tags, {})
            else:
                tag_diff = compute_tag_diff({}, tags)

            # Evaluate change flags
            flags = evaluate_change_flags(
                old_tags=old_tags,
                new_tags=new_tags,
                is_deleted=(kind == "deleted"),
                normalized_name=name_norm,
                normalized_name_ar=normalize_arabic(tags.get("name:ar", "")),
            )

            region_code = cached.get("region_code") if cached else None

            events.append({
                "source": "live",
                "kind": kind,
                "osm_type": osm_type,
                "osm_id": osm_id,
                "version_after": version if kind != "deleted" else None,
                "version_before": version - 1 if (version > 1 and kind == "modified") else None,
                "changeset_id": changeset_id,
                "name": name,
                "lat": lat,
                "lon": lon,
                "region_code": region_code,
                "tags": tags,
                "tag_diff": tag_diff,
                "flags": flags,
                "version": version,
                "timestamp": elem.attrib.get("timestamp"),
            })
            changed[key] = None if kind == "deleted" else {
                "lat": lat, "lon": lon, "region_code": region_code, "tags": tags,
            }

    return events


def record_live_events(conn, seq: int, osm_timestamp: str | datetime, events: list[dict[str, Any]], sync_live_places: bool = False):
    """
    Atomically records live change events, optionally updates live_places, and updates replication_state.
    `osm_timestamp` is the sequence's timestamp; an event uses its element's own edit time when it has one.
    """
    with conn.transaction():
        with conn.cursor() as cur:
            for ev in events:
                lat = ev.get("lat")
                lon = ev.get("lon")
                geom_sql = "ST_SetSRID(ST_Point(%s, %s), 4326)" if (lat is not None and lon is not None) else "NULL"
                params = [
                    ev["source"],
                    False,  # confirmed later by daily run
                    ev.get("timestamp") or osm_timestamp,
                    ev.get("changeset_id"),
                    seq,
                    ev["osm_type"],
                    ev["osm_id"],
                    ev["kind"],
                    import_json(ev.get("flags") or []),
                    import_json(ev.get("tag_diff") or {}),
                    ev.get("name", ""),
                    ev.get("version_before"),
                    ev.get("version_after"),
                    ev.get("region_code"),
                ]
                if lat is not None and lon is not None:
                    params.extend([lon, lat])

                insert_sql = f"""
                INSERT INTO change_events (
                    source, confirmed, osm_timestamp, observed_at, changeset_id,
                    replication_seq, osm_type, osm_id, kind, flags,
                    tag_diff, name, version_before, version_after, region_code, geom
                ) VALUES (
                    %s, %s, %s, NOW(), %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s, {geom_sql}
                )
                ON CONFLICT DO NOTHING;
                """
                cur.execute(insert_sql, params)

                # Maintain live_places (the single write path is the SQL function)
                if sync_live_places:
                    sync_live_place(cur, ev, osm_timestamp)

            # Update replication_state
            cur.execute("""
            INSERT INTO replication_state (id, sequence, osm_timestamp, processed_at)
            VALUES (1, %s, %s, NOW())
            ON CONFLICT (id) DO UPDATE SET
                sequence = EXCLUDED.sequence,
                osm_timestamp = EXCLUDED.osm_timestamp,
                processed_at = NOW();
            """, (seq, osm_timestamp))


def sync_live_place(cur, ev: dict[str, Any], osm_timestamp: str | datetime) -> None:
    """Write one event through manara_upsert_live_place.

    A worship-tagged, located create/modify is an upsert. A delete, or a modify that
    stripped the worship tags, is a tombstone (the SQL function ignores objects it
    does not know). The function also applies the region check and version guard.
    """
    tags = ev.get("tags") or {}
    deleted = ev["kind"] == "deleted" or not is_worship_tagged(tags)
    if deleted and ev["kind"] == "created":
        return
    lat, lon = (None, None) if deleted else (ev.get("lat"), ev.get("lon"))
    if not deleted and (lat is None or lon is None):
        return
    cur.execute(
        "SELECT manara_upsert_live_place(%s, %s::bigint, %s::int, %s::double precision, "
        "%s::double precision, %s::jsonb, %s::boolean, %s::timestamptz, 'replication', %s::bigint);",
        (ev["osm_type"], ev["osm_id"], ev.get("version"), lon, lat,
         import_json({} if deleted else tags), deleted,
         ev.get("timestamp") or osm_timestamp, ev.get("changeset_id")),
    )


def record_live_pending(conn, pending: list[dict[str, Any]]) -> None:
    """Park worship-tagged ways/relations that could not be placed from the diff.
    Locating them needs node positions we only get from the daily build."""
    with conn.cursor() as cur:
        for p in pending:
            cur.execute("""
            INSERT INTO live_pending (osm_type, osm_id, version, tags, node_refs, seen_at)
            VALUES (%s, %s, %s, %s::jsonb, %s::bigint[], NOW())
            ON CONFLICT (osm_type, osm_id) DO UPDATE SET
                version = EXCLUDED.version, tags = EXCLUDED.tags,
                node_refs = EXCLUDED.node_refs, seen_at = NOW();
            """, (p["osm_type"], p["osm_id"], p["version"], import_json(p["tags"]), p["node_refs"]))


def warn_bulk_creates(events: list[dict[str, Any]]) -> None:
    """Log changesets that create many worship places (possible vandalism)."""
    counts: dict[Any, int] = {}
    for ev in events:
        if ev["kind"] == "created" and ev.get("changeset_id"):
            counts[ev["changeset_id"]] = counts.get(ev["changeset_id"], 0) + 1
    for cs, n in counts.items():
        if n > BULK_CREATE_WARN:
            print(f"[WARN] Changeset {cs} created {n} worship places in one diff.")


def latest_dataset_version(conn):
    with conn.cursor() as cur:
        cur.execute("SELECT version FROM dataset_versions ORDER BY published_at DESC LIMIT 1;")
        row = cur.fetchone()
    if not row:
        return None
    return row["version"] if isinstance(row, dict) else row[0]


def fetch_replication_state(base_url: str = DEFAULT_REPLICATION_URL, seq: int | None = None) -> dict[str, Any]:
    """Fetches and parses the feed's current state.txt, or the state file of sequence `seq`."""
    import urllib.request
    req = urllib.request.Request(
        f"{base_url.rstrip('/')}/{'' if seq is None else format_sequence_path(seq) + '.'}state.txt",
        headers={"User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(req, timeout=15) as res:
        content = res.read().decode("utf-8")
    return parse_state_txt(content)


def fetch_sequence_timestamp(base_url: str, seq: int, remote_state: dict[str, Any]) -> str | None:
    """
    The timestamp of sequence `seq` itself, or None when its state file is missing or
    unreadable. Temporary failures (429, 5xx, timeouts) raise, so the sequence is retried.
    """
    import urllib.error
    try:
        # The feed's state.txt already describes the newest sequence.
        state = remote_state if remote_state.get("sequence") == seq else fetch_replication_state(base_url, seq)
        if state.get("sequence") != seq:
            raise ValueError(f"it describes sequence {state.get('sequence')}")
        timestamp = state.get("timestamp") or ""
        datetime.fromisoformat(timestamp)
        return timestamp
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        reason: Exception = e
    except ValueError as e:
        reason = e
    print(f"[WARN] No usable state file for sequence {seq}: {reason}")
    return None


def fetch_diff_bytes(base_url: str, seq: int) -> bytes:
    """Downloads and uncompresses a minutely .osc.gz replication diff."""
    import urllib.request
    url = build_diff_url(base_url, seq)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as res:
        compressed = res.read()
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as gz:
        return gz.read()


def run_replication_step(conn, known_places: dict, base_url: str = DEFAULT_REPLICATION_URL) -> int:
    """
    Processes the next sequence, if there is one. Returns how many sequences are
    still waiting after it (0 = caught up).
    """
    with conn.cursor() as cur:
        cur.execute("SELECT sequence, osm_timestamp FROM replication_state WHERE id = 1;")
        row = cur.fetchone()

    remote_state = fetch_replication_state(base_url)
    remote_seq = remote_state.get("sequence")
    if remote_seq is None:
        raise ValueError("The replication feed's state.txt has no sequence number")

    if not row or not row.get("sequence"):
        # Initialize at current remote sequence - 1 to start monitoring live
        current_seq = remote_seq - 1
        # osm_timestamp is NOT NULL: an unknown time is stored as the epoch, never as fresh
        current_ts = (fetch_sequence_timestamp(base_url, current_seq, remote_state)
                      or datetime.fromtimestamp(0, timezone.utc))
        with conn.cursor() as cur:
            cur.execute("""
            INSERT INTO replication_state (id, sequence, osm_timestamp, processed_at)
            VALUES (1, %s, %s, NOW())
            ON CONFLICT (id) DO UPDATE SET sequence = EXCLUDED.sequence, osm_timestamp = EXCLUDED.osm_timestamp;
            """, (current_seq, current_ts))
        print(f"  [INIT] Replication state initialized at sequence {current_seq} ({current_ts}).")
    else:
        current_seq = row["sequence"]
        current_ts = row["osm_timestamp"]

    if current_seq >= remote_seq:
        return 0

    target_seq = current_seq + 1
    xml_bytes = fetch_diff_bytes(base_url, target_seq)
    sync = os.environ.get("MANARA_LIVE_PLACES_SYNC") == "1"
    pending: list[dict[str, Any]] | None = [] if sync else None
    events = parse_osc_stream(xml_bytes, known_places=known_places, pending=pending)
    # Without its own timestamp, keep the previous one: lag is then overstated, never hidden
    target_ts = fetch_sequence_timestamp(base_url, target_seq, remote_state) or current_ts
    with conn.transaction():
        record_live_events(conn, target_seq, target_ts, events, sync_live_places=sync)
        if pending:
            record_live_pending(conn, pending)
    warn_bulk_creates(events)

    # Update cache with newly processed events
    for ev in events:
        key = (ev["osm_type"], ev["osm_id"])
        if ev["kind"] == "deleted":
            known_places.pop(key, None)
        else:
            known_places[key] = {
                "lat": ev.get("lat"),
                "lon": ev.get("lon"),
                "region_code": ev.get("region_code"),
                "tags": ev.get("tags") or {},
            }

    print(f"  [OK] Processed sequence {target_seq}: {len(events)} worship change events.")
    return remote_seq - target_seq


def run_replicator(connect: Callable[[], Any], interval: int, once: bool = False) -> None:
    """
    Processes sequences forever, or with `once` until caught up. Sleeps `interval` only
    when caught up. Errors back off and retry (with `once` they propagate).

    A lost database connection is reopened here rather than by exiting: the supervisor
    (run.py) cannot restart this process while a daily pipeline run is in progress.
    """
    import psycopg

    conn = None
    known: dict[tuple[str, int], dict[str, Any]] | None = None  # None until loaded over `conn`
    dataset_version = None
    last_version_check = 0.0
    consecutive_errors = 0
    try:
        while True:
            try:
                if conn is None:
                    conn = connect()
                    print("Loading known places cache into memory...")
                    dataset_version = latest_dataset_version(conn)
                    known = load_known_places(conn)
                    last_version_check = time.monotonic()
                    print(f"Known places loaded: {len(known)} entries (~{len(known)*300//1024} KB).")

                behind = run_replication_step(conn, known)
                if time.monotonic() - last_version_check >= KNOWN_RELOAD_CHECK_SECONDS:
                    last_version_check = time.monotonic()
                    current_version = latest_dataset_version(conn)
                    if current_version != dataset_version:
                        # A daily swap replaced `places`
                        known = load_known_places(conn)
                        dataset_version = current_version
                        print(f"[RELOAD] Dataset {current_version}: known places reloaded ({len(known)} entries).")
                consecutive_errors = 0
                if once and behind == 0:
                    return
                delay = CATCH_UP_DELAY_SECONDS if behind else interval
            except Exception as e:
                if once:
                    raise
                consecutive_errors += 1
                delay = min(300, interval * (2 ** min(consecutive_errors, 5)))
                print(f"[ERROR] Live replication error: {e}. Backing off {delay}s.")
                if conn is not None and (known is None or conn.closed or isinstance(e, psycopg.OperationalError)):
                    conn.close()
                    conn = known = None  # reconnect and reload on the next attempt
            time.sleep(delay)
    finally:
        if conn is not None:
            conn.close()


def main():
    DATABASE_URL = os.environ.get("MANARA_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not DATABASE_URL:
        sys.exit("[SKIP] No DATABASE_URL or MANARA_DATABASE_URL set.")

    import argparse
    parser = argparse.ArgumentParser(description="Manara Live Minutely Replicator")
    parser.add_argument("--once", action="store_true", help="Process all available sequences and exit")
    parser.add_argument("--interval", type=int, default=60, help="Poll interval in seconds (default 60)")
    args = parser.parse_args()

    import psycopg
    from psycopg.rows import dict_row

    def connect():
        return psycopg.connect(DATABASE_URL, row_factory=dict_row, autocommit=True, connect_timeout=15)

    if not args.once:
        print(f"Starting live replication daemon (polling every {args.interval}s)...")
    try:
        run_replicator(connect, args.interval, once=args.once)
    except KeyboardInterrupt:
        print("\nShutting down live replicator.")


def import_json(val: Any) -> str:
    import json
    return json.dumps(val)


if __name__ == "__main__":
    main()
