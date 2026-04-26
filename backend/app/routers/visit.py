"""
Visit bonus — +25pts for spending 5+ minutes within 30m of a team-held base.
Max 1 bonus per base per day, 3 bases per player per day.
"""
from datetime import datetime, timezone, date
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from haversine import haversine, Unit

from app.config import settings
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


class CheckInRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


class ClaimRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


@router.post("/checkin")
def visit_checkin(
    body: CheckInRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """
    Client calls this when the player enters a base radius.
    Returns whether the base is eligible for a visit bonus today.
    """
    today = date.today().isoformat()

    # Check daily cap (3 per player per day)
    today_count = db.table("visit_bonuses") \
        .select("id", count="exact") \
        .eq("player_id", player["id"]) \
        .eq("visit_date", today) \
        .execute()
    if today_count.count >= settings.visit_max_per_day:
        return {"eligible": False, "reason": "daily_cap_reached"}

    # Already visited today?
    already = db.table("visit_bonuses") \
        .select("id") \
        .eq("player_id", player["id"]) \
        .eq("base_id", body.base_id) \
        .eq("visit_date", today) \
        .maybe_single() \
        .execute()
    if already.data:
        return {"eligible": False, "reason": "already_visited_today"}

    # Base must be held by someone (any team)
    ownership = db.table("base_ownership").select("team_id").eq("base_id", body.base_id).maybe_single().execute()
    if not ownership.data or not ownership.data.get("team_id"):
        return {"eligible": False, "reason": "base_not_held"}

    # Check proximity
    base = db.table("bases_with_owner").select("lat, lon").eq("id", body.base_id).maybe_single().execute()
    dist_m = haversine((base.data["lat"], base.data["lon"]), (body.lat, body.lon), unit=Unit.METERS)
    if dist_m > settings.capture_radius_m:
        return {"eligible": False, "reason": "out_of_range"}

    return {
        "eligible": True,
        "dwell_required_secs": settings.visit_dwell_secs,
        "points": settings.visit_bonus_pts,
    }


@router.post("/claim")
def claim_visit_bonus(
    body: ClaimRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """
    Called by client after player has dwelt for 5+ minutes.
    Server re-validates eligibility and awards points.
    """
    today = date.today().isoformat()

    # Re-validate all eligibility conditions
    today_count = db.table("visit_bonuses").select("id", count="exact").eq("player_id", player["id"]).eq("visit_date", today).execute()
    if today_count.count >= settings.visit_max_per_day:
        raise HTTPException(status_code=400, detail="Daily visit cap reached")

    already = db.table("visit_bonuses").select("id").eq("player_id", player["id"]).eq("base_id", body.base_id).eq("visit_date", today).maybe_single().execute()
    if already.data:
        raise HTTPException(status_code=409, detail="Already claimed visit bonus for this base today")

    ownership = db.table("base_ownership").select("team_id").eq("base_id", body.base_id).maybe_single().execute()
    if not ownership.data or not ownership.data.get("team_id"):
        raise HTTPException(status_code=400, detail="Base must be held to earn visit bonus")

    base = db.table("bases_with_owner").select("lat, lon").eq("id", body.base_id).maybe_single().execute()
    dist_m = haversine((base.data["lat"], base.data["lon"]), (body.lat, body.lon), unit=Unit.METERS)
    if dist_m > settings.capture_radius_m:
        raise HTTPException(status_code=400, detail="Must be within base radius to claim bonus")

    pts = settings.visit_bonus_pts

    # Record bonus
    db.table("visit_bonuses").insert({
        "player_id": player["id"],
        "base_id": body.base_id,
        "points": pts,
        "visit_date": today,
    }).execute()

    # Award points
    db.table("players").update({
        "total_points":  player["total_points"] + pts,
        "season_points": player["season_points"] + pts,
        "xp":            player["xp"] + pts,
        "last_active_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", player["id"]).execute()

    if player.get("team_id"):
        team = db.table("teams").select("total_points, season_points").eq("id", player["team_id"]).maybe_single().execute()
        db.table("teams").update({
            "total_points":  team.data["total_points"] + pts,
            "season_points": team.data["season_points"] + pts,
        }).eq("id", player["team_id"]).execute()

    return {"points_awarded": pts, "base_id": body.base_id}
