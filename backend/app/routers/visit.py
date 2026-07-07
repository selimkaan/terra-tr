"""
Visit — hourly presence points.

POST /visit/claim

Awards +10 pts on first visit per base per day, then +3 pts/hr for each subsequent claim.

Server enforces:
  1. Proximity — player must be within 100m of the base.
  2. Rate limit — minimum 55 min between awards for the same (player, base) pair.
     (55 min rather than 60 to tolerate minor clock drift on the client.)
  3. Daily base cap — max 3 unique bases per player per day.

State is stored in visit_bonuses:
  UNIQUE (player_id, base_id, visit_date) — one row per player/base/day.
  last_claimed_at — timestamp of most recent award.
  claim_count     — total awards today for this pair.
"""

import logging
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException

log = logging.getLogger("terra")
from pydantic import BaseModel, model_validator
from haversine import haversine, Unit

from app.config import settings
from app.database import get_db
from app.auth import get_current_player
from app.cache import invalidate_all
from app.city_tz import get_city_tz
from app.speed_gate import check_speed_gate
from app.validation import validate_lat_lon
from app.rate_limit import rate_limit

router = APIRouter()

VISIT_FIRST_PTS   = 10   # flat bonus on first visit per base per day
VISIT_PTS         = 3    # subsequent hourly ticks


class VisitClaimRequest(BaseModel):
    base_id: str
    lat: float
    lon: float

    @model_validator(mode="before")
    @classmethod
    def check_coords(cls, values):
        validate_lat_lon(values.get("lat", 0), values.get("lon", 0))
        return values


@router.post("/claim")
def claim_visit(
    body: VisitClaimRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("visit", 12, 60)),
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

    # 4. Proximity check — required on EVERY claim (first and subsequent).
    #    Prevents teleport-away abuse where a player registers at a base
    #    then moves away and keeps claiming passively.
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

    # GPS speed gate — checked on EVERY claim to prevent teleport-away abuse
    check_speed_gate(player, body.lat, body.lon, now)

    if existing.data:
        # 3a. Rate limit — reject if claimed less than 55 min ago
        last = datetime.fromisoformat(
            existing.data["last_claimed_at"].replace("Z", "+00:00")
        )
        elapsed = (now - last).total_seconds()
        if elapsed < settings.visit_min_interval_secs:
            wait_min = int((settings.visit_min_interval_secs - elapsed) / 60) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Visit already claimed — come back in ~{wait_min} min",
            )
        # Proximity check — must still be within range on subsequent claims
        if dist_m > settings.capture_radius_m:
            raise HTTPException(
                status_code=400,
                detail=f"Too far from base ({dist_m:.0f}m, max {settings.capture_radius_m}m)",
            )
    else:
        # First visit: must be within 100m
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
        if (daily_count.count or 0) >= settings.visit_max_bases_per_day:
            raise HTTPException(
                status_code=400,
                detail=f"Daily visit limit reached ({settings.visit_max_bases_per_day} bases per day)",
            )

    # 6. Claim the visit ATOMICALLY, then award only if this request won the claim.
    #    Without this, a burst of concurrent requests all pass the check-then-write
    #    above and each call increment_player_pts, awarding ~12×+3 for one tick while
    #    claim_count only advances by 1. The guards below make the DB row the single
    #    source of truth: exactly one concurrent request mutates it.
    if existing.data:
        new_count = existing.data["claim_count"] + 1
        # Guarded UPDATE: only claim if last_claimed_at is still older than the
        # interval. The row lock serializes concurrent ticks — the first wins and
        # bumps last_claimed_at to now; the rest match zero rows and award nothing.
        cutoff = (now - timedelta(seconds=settings.visit_min_interval_secs)).isoformat()
        claimed = (
            db.table("visit_bonuses")
            .update({
                "last_claimed_at": now.isoformat(),
                "claim_count":     new_count,
                "points":          VISIT_FIRST_PTS + (new_count - 1) * VISIT_PTS,
            })
            .eq("id", existing.data["id"])
            .lte("last_claimed_at", cutoff)
            .execute()
        )
        if not claimed.data:
            raise HTTPException(status_code=429, detail="Visit already claimed — come back later")
        pts = VISIT_PTS
    else:
        # First visit: UNIQUE(player_id, base_id, visit_date) makes concurrent
        # first-visits fail-safe — the loser's insert raises and awards nothing.
        try:
            db.table("visit_bonuses").insert({
                "player_id":       player["id"],
                "base_id":         body.base_id,
                "visit_date":      today,
                "last_claimed_at": now.isoformat(),
                "claim_count":     1,
                "points":          VISIT_FIRST_PTS,
            }).execute()
        except Exception:
            raise HTTPException(status_code=409, detail="Visit already registered")
        pts = VISIT_FIRST_PTS

    # 7. Award points to player (and team) — only reached when the claim above won.

    # Atomic increment via RPC — avoids read-then-write race when two
    # visit claims arrive concurrently for the same player.
    db.rpc("increment_player_pts", {
        "p_player_id": player["id"],
        "p_pts":       pts,
    }).execute()

    if player.get("team_id"):
        # Scale team credit by team size, consistent with capture/fortify/passive
        # (team_scale_factor: 1→1.0, 2→0.7, 3→0.57, 4→0.5, 5+→0.44). Without this,
        # visits were the one point channel that bypassed team diminishing returns.
        team = db.table("teams").select("member_count").eq(
            "id", player["team_id"]
        ).maybe_single().execute()
        members = (team.data or {}).get("member_count", 1) or 1
        scale = {1: 1.0, 2: 0.7, 3: 0.57, 4: 0.5}.get(members, 0.44)
        team_pts = round(pts * scale)
        if team_pts > 0:
            db.rpc("increment_team_pts", {
                "p_team_id": player["team_id"],
                "p_pts":     team_pts,
            }).execute()

    # Daily active bonus — +25 for first action of the day
    daily_bonus = 0
    try:
        daily_result = db.rpc("award_daily_active_bonus", {
            "p_player_id": player["id"],
            "p_team_id": player.get("team_id"),
            "p_today": today,
        }).execute()
        daily_bonus = daily_result.data or 0
    except Exception:
        log.exception("Failed to award daily active bonus in visit")

    invalidate_all(player["city_id"], player.get("auth_id"))
    return {"points_awarded": pts, "daily_bonus": daily_bonus}
