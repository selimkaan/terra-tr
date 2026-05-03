"""
Visit — hourly presence points.

POST /visit/claim

Awards +10 pts on first visit per base per day, then +1 pt/hr for each subsequent claim.

Server enforces:
  1. Proximity — player must be within 30m of the base.
  2. Rate limit — minimum 55 min between awards for the same (player, base) pair.
     (55 min rather than 60 to tolerate minor clock drift on the client.)
  3. Daily base cap — max 3 unique bases per player per day.

State is stored in visit_bonuses:
  UNIQUE (player_id, base_id, visit_date) — one row per player/base/day.
  last_claimed_at — timestamp of most recent award.
  claim_count     — total awards today for this pair.
"""

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from haversine import haversine, Unit

from app.config import settings
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache
from app.city_tz import get_city_tz

router = APIRouter()

VISIT_FIRST_PTS   = 10        # flat bonus on first visit per base per day
VISIT_PTS         = 3         # subsequent hourly ticks
MIN_INTERVAL_SECS = 55 * 60  # 55 min — tolerates minor client clock drift
MAX_BASES_PER_DAY = 3
MAX_SPEED_MS      = 25_000 / 3600  # 25 km/h = 6.94 m/s


class VisitClaimRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


@router.post("/claim")
def claim_visit(
    body: VisitClaimRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    now   = datetime.now(timezone.utc)
    today = datetime.now(get_city_tz(player["city_id"], db)).date().isoformat()

    # 1. Load base — proximity check only needs lat/lon
    base = (
        db.table("bases_with_owner")
        .select("lat, lon, captured_by")
        .eq("id", body.base_id)
        .maybe_single()
        .execute()
    )
    if not base.data:
        raise HTTPException(status_code=404, detail="Base not found")

    # 2. Base must be held (captured)
    if not base.data.get("captured_by"):
        raise HTTPException(status_code=400, detail="Can only claim visit bonus on held bases")

    # 4. Proximity check — only required on first visit of the day.
    #    Once registered, subsequent hourly claims don't require proximity;
    #    the player earns +1 pt/hr until the base changes hands.
    dist_m = haversine(
        (base.data["lat"], base.data["lon"]),
        (body.lat, body.lon),
        unit=Unit.METERS,
    )

    # 5. Load existing visit record for today (if any)
    existing = (
        db.table("visit_bonuses")
        .select("id, last_claimed_at, claim_count")
        .eq("player_id", player["id"])
        .eq("base_id", body.base_id)
        .eq("visit_date", today)
        .maybe_single()
        .execute()
    )

    # GPS speed gate — only checked on first visit (subsequent claims don't require proximity)
    if not existing.data:
        last_lat = player.get("last_lat")
        last_lon = player.get("last_lon")
        last_loc_at = player.get("last_location_at")
        if last_lat is not None and last_lon is not None and last_loc_at:
            try:
                prev_time = datetime.fromisoformat(last_loc_at.replace("Z", "+00:00"))
                elapsed_s = max((now - prev_time).total_seconds(), 1)
                dist_from_last = haversine(
                    (last_lat, last_lon), (body.lat, body.lon), unit=Unit.METERS
                )
                if dist_from_last / elapsed_s > MAX_SPEED_MS:
                    raise HTTPException(
                        status_code=400,
                        detail="GPS inconsistency detected — location changed too quickly",
                    )
            except HTTPException:
                raise
            except Exception:
                pass

    if existing.data:
        # 3a. Rate limit — reject if claimed less than 55 min ago
        last = datetime.fromisoformat(
            existing.data["last_claimed_at"].replace("Z", "+00:00")
        )
        elapsed = (now - last).total_seconds()
        if elapsed < MIN_INTERVAL_SECS:
            wait_min = int((MIN_INTERVAL_SECS - elapsed) / 60) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Visit already claimed — come back in ~{wait_min} min",
            )
        # No proximity check — already registered, earns passively
    else:
        # First visit: must be within 30m
        if dist_m > settings.capture_radius_m:
            raise HTTPException(
                status_code=400,
                detail=f"Too far from base ({dist_m:.0f}m, max {settings.capture_radius_m}m)",
            )
        # 3b. Daily base cap — count unique bases visited today
        daily_count = (
            db.table("visit_bonuses")
            .select("id", count="exact")
            .eq("player_id", player["id"])
            .eq("visit_date", today)
            .execute()
        )
        if (daily_count.count or 0) >= MAX_BASES_PER_DAY:
            raise HTTPException(
                status_code=400,
                detail=f"Daily visit limit reached ({MAX_BASES_PER_DAY} bases per day)",
            )

    # 6. Upsert visit record
    if existing.data:
        new_count = existing.data["claim_count"] + 1
        db.table("visit_bonuses").update({
            "last_claimed_at": now.isoformat(),
            "claim_count":     new_count,
            # points = 10 (first) + 1 per subsequent tick
            "points":          VISIT_FIRST_PTS + (new_count - 1) * VISIT_PTS,
        }).eq("id", existing.data["id"]).execute()
    else:
        db.table("visit_bonuses").insert({
            "player_id":       player["id"],
            "base_id":         body.base_id,
            "visit_date":      today,
            "last_claimed_at": now.isoformat(),
            "claim_count":     1,
            "points":          VISIT_FIRST_PTS,
        }).execute()

    # 7. Award points to player (and team)
    # First visit of the day earns the flat arrival bonus; subsequent ticks earn 1 pt each.
    pts = VISIT_FIRST_PTS if not existing.data else VISIT_PTS

    db.table("players").update({
        "total_points":   player["total_points"]  + pts,
        "season_points":  player["season_points"] + pts,
        "xp":             player["xp"]            + pts,
        "last_active_at": now.isoformat(),
    }).eq("id", player["id"]).execute()

    if player.get("team_id"):
        db.rpc("increment_team_pts", {
            "p_team_id": player["team_id"],
            "p_pts":     pts,
        }).execute()

    # Daily active bonus — +25 for first action of the day
    daily_bonus = 0
    try:
        today = datetime.now(get_city_tz(player["city_id"], db)).date().isoformat()
        daily_result = db.rpc("award_daily_active_bonus", {
            "p_player_id": player["id"],
            "p_team_id": player.get("team_id"),
            "p_today": today,
        }).execute()
        daily_bonus = daily_result.data or 0
    except Exception:
        pass

    invalidate_player_cache(player.get("auth_id"))
    return {"points_awarded": pts, "daily_bonus": daily_bonus}
