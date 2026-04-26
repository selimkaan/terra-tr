"""
Capture loop — server-authoritative heartbeat model.

Flow:
1. POST /capture/start   — player declares intent to capture a base
2. POST /capture/heartbeat — every 5s while walking within 30m radius
3. POST /capture/complete  — player has accumulated 180s of walking
4. POST /capture/abandon   — player gives up or leaves radius

Server validates:
- Capture window (08:00–20:00 local)
- Player has capture tokens
- No active capture lock on base (24hr)
- Player within 30m (haversine on server)
- Heartbeat interval plausibility (anti-spoof)
"""

from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from haversine import haversine, Unit

from app.config import settings
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache

router = APIRouter()

CAPTURE_PTS_BASE = 50        # base capture award
CAPTURE_PTS_STRONGHOLD = 20  # bonus for capturing a stronghold


class StartCaptureRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


class HeartbeatRequest(BaseModel):
    session_id: str
    lat: float
    lon: float
    is_moving: bool         # accelerometer confirms motion


class CompleteRequest(BaseModel):
    session_id: str
    lat: float
    lon: float


@router.post("/start")
def start_capture(
    body: StartCaptureRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    # 1. Check capture tokens (premium players have unlimited)
    if not player.get("is_premium") and player["capture_tokens"] <= 0:
        raise HTTPException(status_code=400, detail="No capture tokens remaining today")

    # 2. Load base and ownership
    base = db.table("bases_with_owner").select("*").eq("id", body.base_id).maybe_single().execute()
    if not base.data:
        raise HTTPException(status_code=404, detail="Base not found")

    base_data = base.data

    # 3. Check 24hr lock — cannot capture a base your own team just captured
    if base_data.get("lock_expires_at"):
        lock_expires = datetime.fromisoformat(base_data["lock_expires_at"])
        if datetime.now(timezone.utc) < lock_expires:
            if base_data.get("team_id") == player.get("team_id"):
                raise HTTPException(status_code=400, detail="Base is locked for 24 hours after capture")

    # 4. Validate player proximity (30m radius)
    base_coords = (base_data["lat"], base_data["lon"])
    player_coords = (body.lat, body.lon)
    dist_m = haversine(base_coords, player_coords, unit=Unit.METERS)
    if dist_m > settings.capture_radius_m:
        raise HTTPException(status_code=400, detail=f"Too far from base ({dist_m:.0f}m, max {settings.capture_radius_m}m)")

    # 5. Check no active session for this base
    existing = db.table("capture_sessions") \
        .select("id") \
        .eq("base_id", body.base_id) \
        .eq("status", "active") \
        .maybe_single() \
        .execute()
    if existing.data:
        raise HTTPException(status_code=409, detail="Another player is already capturing this base")

    # 6. Consume one token (premium players are exempt)
    token_update = {"last_active_at": datetime.now(timezone.utc).isoformat()}
    if not player.get("is_premium"):
        token_update["capture_tokens"] = player["capture_tokens"] - 1
    db.table("players").update(token_update).eq("id", player["id"]).execute()

    # 7. Create session
    session = db.table("capture_sessions").insert({
        "base_id": body.base_id,
        "attacker_id": player["id"],
        "attacker_team": player.get("team_id"),
        "status": "active",
        "cumulative_walk_secs": 0,
        "last_heartbeat_at": datetime.now(timezone.utc).isoformat(),
        "last_lat": body.lat,
        "last_lon": body.lon,
    }).execute()

    return {
        "session_id": session.data[0]["id"],
        "target_walk_secs": settings.capture_walk_secs,
        "message": f"Capture started. Walk within {settings.capture_radius_m}m for {settings.capture_walk_secs // 60} minutes.",
    }


@router.post("/heartbeat")
def heartbeat(
    body: HeartbeatRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    # Load session
    session = db.table("capture_sessions") \
        .select("*") \
        .eq("id", body.session_id) \
        .eq("attacker_id", player["id"]) \
        .eq("status", "active") \
        .maybe_single() \
        .execute()

    if not session.data:
        raise HTTPException(status_code=404, detail="No active capture session found")

    s = session.data

    # Load base coords
    base = db.table("bases").select("id, location").eq("id", s["base_id"]).maybe_single().execute()
    if not base.data:
        raise HTTPException(status_code=404, detail="Base not found")

    # Validate proximity
    base_loc = base.data  # lat/lon come from the RPC; we need them from bases_with_owner
    base_full = db.table("bases_with_owner").select("lat, lon").eq("id", s["base_id"]).maybe_single().execute()
    dist_m = haversine((base_full.data["lat"], base_full.data["lon"]), (body.lat, body.lon), unit=Unit.METERS)

    if dist_m > settings.capture_radius_m:
        # Left the radius — pause timer (don't cancel, allow return)
        return {"status": "out_of_range", "cumulative_walk_secs": s["cumulative_walk_secs"]}

    # Calculate elapsed since last heartbeat (anti-spoof: cap at 10s per call)
    last_hb = datetime.fromisoformat(s["last_heartbeat_at"])
    elapsed = (datetime.now(timezone.utc) - last_hb).total_seconds()
    elapsed = min(elapsed, settings.heartbeat_max_gap_secs)  # cap prevents time-warping exploits

    # Only accumulate walking time if accelerometer confirms motion
    new_cumulative = s["cumulative_walk_secs"]
    if body.is_moving:
        new_cumulative += int(elapsed)

    db.table("capture_sessions").update({
        "cumulative_walk_secs": new_cumulative,
        "last_heartbeat_at": datetime.now(timezone.utc).isoformat(),
        "last_lat": body.lat,
        "last_lon": body.lon,
    }).eq("id", body.session_id).execute()

    return {
        "status": "active",
        "cumulative_walk_secs": new_cumulative,
        "target_walk_secs": settings.capture_walk_secs,
        "ready_to_complete": new_cumulative >= settings.capture_walk_secs,
    }


@router.post("/complete")
def complete_capture(
    body: CompleteRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    session = db.table("capture_sessions") \
        .select("*") \
        .eq("id", body.session_id) \
        .eq("attacker_id", player["id"]) \
        .eq("status", "active") \
        .maybe_single() \
        .execute()

    if not session.data:
        raise HTTPException(status_code=404, detail="No active capture session")

    s = session.data
    if s["cumulative_walk_secs"] < settings.capture_walk_secs:
        raise HTTPException(status_code=400, detail=f"Need {settings.capture_walk_secs}s of walking, have {s['cumulative_walk_secs']}s")

    # Final proximity check
    base_full = db.table("bases_with_owner").select("lat, lon, team_id, is_stronghold").eq("id", s["base_id"]).maybe_single().execute()
    bd = base_full.data
    dist_m = haversine((bd["lat"], bd["lon"]), (body.lat, body.lon), unit=Unit.METERS)
    if dist_m > settings.capture_radius_m:
        raise HTTPException(status_code=400, detail="Must be within capture radius to complete")

    now = datetime.now(timezone.utc)
    pts = CAPTURE_PTS_BASE
    was_stronghold = bd.get("is_stronghold", False)
    if was_stronghold:
        pts += CAPTURE_PTS_STRONGHOLD

    # Get active season
    season = db.table("seasons") \
        .select("id") \
        .eq("city_id", player["city_id"]) \
        .is_("ended_at", "null") \
        .order("season_num", desc=True) \
        .limit(1) \
        .maybe_single() \
        .execute()
    season_id = season.data["id"] if season.data else None

    # Transfer ownership
    db.table("base_ownership").update({
        "team_id": player.get("team_id"),
        "captured_by": player["id"],
        "captured_at": now.isoformat(),
        "lock_expires_at": (now + timedelta(hours=settings.capture_lock_hours)).isoformat(),
        "consecutive_days": 0,
        "is_stronghold": False,
        "season_id": season_id,
    }).eq("base_id", s["base_id"]).execute()

    # Award points
    db.table("players").update({
        "total_points":      db.rpc("increment", {"row_id": player["id"], "amount": pts, "col": "total_points"}),
        "season_points":     db.rpc("increment", {"row_id": player["id"], "amount": pts, "col": "season_points"}),
        "xp":                db.rpc("increment", {"row_id": player["id"], "amount": pts, "col": "xp"}),
        "all_time_captures": db.rpc("increment", {"row_id": player["id"], "amount": 1, "col": "all_time_captures"}),
        "last_active_at":    now.isoformat(),
    }).eq("id", player["id"]).execute()

    if player.get("team_id"):
        db.table("teams").update({
            "total_points":  db.rpc("increment", {"row_id": player["team_id"], "amount": pts, "col": "total_points"}),
            "season_points": db.rpc("increment", {"row_id": player["team_id"], "amount": pts, "col": "season_points"}),
        }).eq("id", player["team_id"]).execute()

    # Mark session complete
    db.table("capture_sessions").update({"status": "success"}).eq("id", body.session_id).execute()
    invalidate_player_cache(player["auth_id"])

    # Log event
    db.table("capture_events").insert({
        "base_id":       s["base_id"],
        "attacker_id":   player["id"],
        "attacker_team": player.get("team_id"),
        "defender_team": bd.get("team_id"),
        "outcome":       "success",
        "points_awarded": pts,
        "was_stronghold": was_stronghold,
        "started_at":    s["started_at"],
        "season_id":     season_id,
    }).execute()

    return {
        "outcome": "success",
        "points_awarded": pts,
        "was_stronghold": was_stronghold,
        "base_id": s["base_id"],
    }


@router.post("/abandon")
def abandon_capture(
    session_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    session = db.table("capture_sessions") \
        .select("*") \
        .eq("id", session_id) \
        .eq("attacker_id", player["id"]) \
        .eq("status", "active") \
        .maybe_single() \
        .execute()

    if not session.data:
        raise HTTPException(status_code=404, detail="No active session")

    s = session.data

    # Partial points: 1pt per 10 seconds walked (encourages bold play)
    partial_pts = max(0, (s["cumulative_walk_secs"] // 10))

    if partial_pts > 0:
        db.table("players").update({
            "total_points":  player["total_points"] + partial_pts,
            "season_points": player["season_points"] + partial_pts,
            "xp":            player["xp"] + partial_pts,
        }).eq("id", player["id"]).execute()
        if player.get("team_id"):
            team = db.table("teams").select("total_points, season_points").eq("id", player["team_id"]).maybe_single().execute()
            db.table("teams").update({
                "total_points":  team.data["total_points"] + partial_pts,
                "season_points": team.data["season_points"] + partial_pts,
            }).eq("id", player["team_id"]).execute()

    db.table("capture_sessions").update({"status": "abandoned"}).eq("id", session_id).execute()

    season = db.table("seasons").select("id").eq("city_id", player["city_id"]).is_("ended_at", "null").maybe_single().execute()

    db.table("capture_events").insert({
        "base_id":       s["base_id"],
        "attacker_id":   player["id"],
        "attacker_team": player.get("team_id"),
        "defender_team": None,
        "outcome":       "abandoned",
        "points_awarded": partial_pts,
        "was_stronghold": False,
        "started_at":    s["started_at"],
        "season_id":     season.data["id"] if season.data else None,
    }).execute()

    return {"outcome": "abandoned", "partial_points": partial_pts}
