from fastapi import APIRouter, HTTPException, Response
from app.cache import PUBLIC_TTL_SECONDS, cached, mark_public
from app.database import get_db_context

router = APIRouter(prefix="/api/v1", tags=["metadata"])


@router.get("/meta")
def get_metadata(response: Response):
    result = cached("meta", PUBLIC_TTL_SECONDS, _metadata)
    mark_public(response)
    return result


def _metadata():
    with get_db_context() as conn, conn.cursor() as cur:
        cur.execute("""
        SELECT version, pbf_date, pbf_timestamp, published_at, metadata
        FROM dataset_versions
        ORDER BY published_at DESC
        LIMIT 1;
        """)
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="No published dataset metadata found.")

        # Also get current live record counts
        cur.execute("SELECT COUNT(*) FROM places;")
        places_count = cur.fetchone()["count"]

        cur.execute("SELECT COUNT(*) FROM gaps;")
        gaps_count = cur.fetchone()["count"]

        cur.execute("SELECT COUNT(*) FROM suggestions;")
        suggestions_count = cur.fetchone()["count"]

        live_places = None
        try:
            cur.execute("""
            SELECT COUNT(*) AS count,
                   COUNT(*) FILTER (WHERE deleted) AS tombstones,
                   MIN(osm_timestamp) AS oldest
            FROM live_places;
            """)
            lp = cur.fetchone()
            live_places = {
                "count": lp["count"],
                "tombstones": lp["tombstones"],
                "oldest_osm_timestamp": lp["oldest"].isoformat() if lp["oldest"] else None,
            }
        except Exception:
            conn.rollback()

        pbf_ts = row.get("pbf_timestamp") if isinstance(row, dict) else None
        return {
            "version": row["version"],
            "pbf_date": str(row["pbf_date"]) if row["pbf_date"] else None,
            "pbf_timestamp": pbf_ts.isoformat() if pbf_ts else None,
            "published_at": row["published_at"].isoformat() if row["published_at"] else None,
            "counts": {
                "places": places_count,
                "gaps": gaps_count,
                "suggestions": suggestions_count,
            },
            "live_places": live_places,
            "summary": row["metadata"],
        }
