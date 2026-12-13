from fastapi import APIRouter, Query, Response
from app.cache import PUBLIC_TTL_SECONDS, cached, mark_public
from app.database import get_db_context

router = APIRouter(prefix="/api/v1", tags=["community_data"])


@router.get("/leaderboard")
def get_leaderboard(
    response: Response,
    limit: int = Query(50, ge=1, le=100),
):
    """
    Returns public rankings of mappers who opted in (leaderboard_opt_in = TRUE).
    Ranked by verified review fixes and verified changesets.
    """
    mark_public(response)
    return cached(("leaderboard", limit), PUBLIC_TTL_SECONDS, lambda: _leaderboard(limit))


def _leaderboard(limit: int):
    with get_db_context() as conn, conn.cursor() as cur:
        cur.execute("""
            WITH edit_counts AS (
                SELECT osm_uid,
                       COUNT(changeset_id) AS verified_edits_count,
                       MAX(verified_at) AS last_edit_at
                FROM edits
                GROUP BY osm_uid
            ),
            mark_counts AS (
                SELECT osm_uid,
                       COUNT(*) AS verified_fixes_count,
                       MAX(created_at) AS last_mark_at
                FROM review_marks
                WHERE status = 'fixed' AND verified_changeset IS NOT NULL
                GROUP BY osm_uid
            )
            SELECT
                u.osm_uid,
                u.display_name,
                u.avatar_url,
                u.osm_changesets,
                COALESCE(ec.verified_edits_count, 0) AS verified_edits_count,
                COALESCE(mc.verified_fixes_count, 0) AS verified_fixes_count,
                CASE
                    WHEN ec.last_edit_at IS NOT NULL AND mc.last_mark_at IS NOT NULL
                        THEN GREATEST(ec.last_edit_at, mc.last_mark_at)
                    ELSE COALESCE(ec.last_edit_at, mc.last_mark_at)
                END AS last_active_at
            FROM users u
            LEFT JOIN edit_counts ec ON ec.osm_uid = u.osm_uid
            LEFT JOIN mark_counts mc ON mc.osm_uid = u.osm_uid
            WHERE u.leaderboard_opt_in = TRUE
            ORDER BY verified_fixes_count DESC, verified_edits_count DESC, u.osm_uid ASC
            LIMIT %s;
        """, (limit,))
        rows = cur.fetchall()

    leaderboard = []
    for r in rows:
        d = dict(r)
        if d.get("last_active_at"):
            d["last_active_at"] = d["last_active_at"].isoformat()
        leaderboard.append(d)

    return {
        "count": len(leaderboard),
        "leaderboard": leaderboard,
    }


@router.get("/edits/recent")
def get_recent_edits(
    response: Response,
    limit: int = Query(20, ge=1, le=50),
):
    """
    Returns the feed of recent verified OpenStreetMap edits uploaded with #sa-worship-map.
    """
    mark_public(response)
    return cached(("edits/recent", limit), PUBLIC_TTL_SECONDS, lambda: _recent_edits(limit))


def _recent_edits(limit: int):
    with get_db_context() as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT
                e.changeset_id,
                e.comment,
                e.verified_at,
                jsonb_array_length(e.objects) AS objects_count,
                u.osm_uid,
                u.display_name,
                u.avatar_url
            FROM edits e
            JOIN users u ON u.osm_uid = e.osm_uid
            ORDER BY e.verified_at DESC
            LIMIT %s;
        """, (limit,))
        rows = cur.fetchall()

    items = []
    for r in rows:
        d = dict(r)
        if d.get("verified_at"):
            d["verified_at"] = d["verified_at"].isoformat()
        items.append(d)

    return {
        "count": len(items),
        "edits": items,
    }

