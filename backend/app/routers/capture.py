"""
Capture — new points model.

POST /capture/start  — player taps Capture on an unfortified, non-teammate base.
POST /capture/fortify — player fortifies their own base (or a teammate's).

Capture rules:
- Only allowed between 08:00–20:00 local time (player's city timezone).
- Within 30m of the base.
- Player must have >= 1 capture token (premium = unlimited).
- Cannot capture your own base or a teammate's base.
- Cannot capture a fortified base.
- First capturer of the day earns capture_bonus_pts (50 + 10 per unclaimed day).
- Subsequent capturers same day get 0 bonus, just ownership transfer.

Fortify rules:
- Within 30m of the base.
- Must be owner or teammate of the owner.
- Sets fortified_until = today, blocking all captures until midnight.
- Freezes capture_bonus_pts (won't rise tonight).
- Fortifying a TEAMMATE's base (not your own captured_by) awards +10 pts.
"""

from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from haversine import haversine, Unit

import httpx

from app.config import settings
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache

# Speed above which we consider GPS spoofing (km/h → m/s)
MAX_SPEED_MS = 15_000 / 3600  # 15 km/h = 4.17 m/s

router = APIRouter()

FORTIFY_OWN_PTS      = 5
FORTIFY_TEAMMATE_PTS = 10


def _check_capture_window(city_id: str, db) -> None:
    """Raise 400 if current local time is outside 08:00–20:00."""
    city = (
        db.table("cities")
        .select("timezone")
        .eq("id", city_id)
        .maybe_single()
        .execute()
    )
    tz_name = city.data["timezone"] if city.data else "UTC"
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        tz = timezone.utc

    local_hour = datetime.now(tz).hour
    if not (settings.capture_window_start <= local_hour < settings.capture_window_end):
        raise HTTPException(
            status_code=400,
            detail=f"Captures only allowed between {settings.capture_window_start:02d}:00 and {settings.capture_window_end:02d}:00 local time",
        )


def _get_season_id(player: dict, db):
    season = (
        db.table("seasons")
        .select("id")
        .eq("city_id", player["city_id"])
        .is_("ended_at", "null")
        .order("season_num", desc=True)
        .limit(1)
        .maybe_single()
        .execute()
    )
    return season.data["id"] if season.data else None


def _award_pts(player: dict, pts: int, db, extra_player_fields: dict = None) -> None:
    """Add pts to player (and team if applicable).
    extra_player_fields: additional columns to write in the same player UPDATE (e.g. all_time_captures).
    """
    player_update = {
        "total_points":  player["total_points"] + pts,
        "season_points": player["season_points"] + pts,
        "xp":            player["xp"] + pts,
    }
    if extra_player_fields:
        player_update.update(extra_player_fields)

    db.table("players").update(player_update).eq("id", player["id"]).execute()

    if pts > 0 and player.get("team_id"):
        team = (
            db.table("teams")
            .select("total_points, season_points")
            .eq("id", player["team_id"])
            .limit(1)
            .execute()
        )
        if team.data:
            db.table("teams").update({
                "total_points":  team.data[0]["total_points"] + pts,
                "season_points": team.data[0]["season_points"] + pts,
            }).eq("id", player["team_id"]).execute()


# ─────────────────────────────────────────────────────────────────────────────
# POST /capture/start
# ─────────────────────────────────────────────────────────────────────────────

class StartCaptureRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


@router.post("/start")
def start_capture(
    body: StartCaptureRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    now = datetime.now(timezone.utc)
    # All date comparisons use UTC. captured_at and fortified_until are also stored in UTC.
    # This means a player crossing UTC midnight may briefly see stale protection state
    # until the next bases refresh — acceptable trade-off vs. per-request timezone lookup.
    today = now.date().isoformat()

    # 1. Capture window check (08:00–20:00 local time)
    _check_capture_window(player["city_id"], db)

    # 2. Token check
    if not player.get("is_premium") and player["capture_tokens"] <= 0:
        raise HTTPException(status_code=400, detail="No capture tokens remaining today")

    # 3. Load base
    base = (
        db.table("bases_with_owner")
        .select("*")
        .eq("id", body.base_id)
        .maybe_single()
        .execute()
    )
    if not base.data:
        raise HTTPException(status_code=404, detail="Base not found")
    b = base.data

    # 4. Cannot capture your own base
    if b.get("captured_by") == player["id"]:
        raise HTTPException(status_code=400, detail="You already own this base")

    # 5. Cannot capture a teammate's base
    if player.get("team_id") and b.get("team_id") == player["team_id"]:
        raise HTTPException(status_code=400, detail="Cannot capture your teammate's base")

    # 6. Cannot capture a base on the same day it was captured (auto-protected until midnight)
    if b.get("captured_at"):
        captured_date = b["captured_at"][:10]  # "YYYY-MM-DD"
        if captured_date == today:
            raise HTTPException(
                status_code=400,
                detail="This base was captured today — it's protected until midnight",
            )

    # 7. Cannot capture a fortified base
    if b.get("fortified_until") == today:
        raise HTTPException(
            status_code=400,
            detail="This base is fortified — come back tomorrow",
        )

    # 8. Proximity check
    dist_m = haversine(
        (b["lat"], b["lon"]),
        (body.lat, body.lon),
        unit=Unit.METERS,
    )
    if dist_m > settings.capture_radius_m:
        raise HTTPException(
            status_code=400,
            detail=f"Too far from base ({dist_m:.0f}m, max {settings.capture_radius_m}m)",
        )

    # 9. GPS speed gate — flag if player moved faster than 15 km/h since last capture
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
            speed_ms = dist_from_last / elapsed_s
            if speed_ms > MAX_SPEED_MS:
                db.table("spoofing_flags").insert({
                    "player_id": player["id"],
                    "reason":    f"speed_gate: {speed_ms * 3.6:.1f} km/h between captures",
                    "severity":  "medium",
                }).execute()
                raise HTTPException(
                    status_code=400,
                    detail="GPS inconsistency detected — location changed too quickly",
                )
        except HTTPException:
            raise
        except Exception:
            pass  # malformed timestamp — don't block legitimate captures

    # 10. Determine bonus (first capturer of the day)
    bonus_already_claimed = b.get("bonus_claimed_date") == today
    bonus_pts = 0 if bonus_already_claimed else (b.get("capture_bonus_pts") or 50)

    # 10. Deduct token
    if not player.get("is_premium"):
        db.table("players").update({
            "capture_tokens": player["capture_tokens"] - 1,
        }).eq("id", player["id"]).execute()
        player = {**player, "capture_tokens": player["capture_tokens"] - 1}

    # 11. Build ownership update (applied after points succeed)
    season_id = _get_season_id(player, db)
    ownership_update = {
        "team_id":           player.get("team_id"),
        "captured_by":       player["id"],
        "captured_at":       now.isoformat(),
        "lock_expires_at":   None,
        "consecutive_days":  0,
        "is_stronghold":     False,
        "season_id":         season_id,
        "fortified_until":   None,
    }
    if not bonus_already_claimed:
        ownership_update["bonus_claimed_date"] = today

    # 12. Award points first — if this fails, ownership hasn't transferred yet
    _award_pts(player, bonus_pts, db, extra_player_fields={
        "all_time_captures":  player["all_time_captures"] + 1,
        "last_active_at":     now.isoformat(),
        "last_lat":           body.lat,
        "last_lon":           body.lon,
        "last_location_at":   now.isoformat(),
    })

    # 12. Transfer ownership (after points succeed)
    db.table("base_ownership").update(ownership_update).eq("base_id", body.base_id).execute()

    # 13. Log event
    db.table("capture_events").insert({
        "base_id":        body.base_id,
        "attacker_id":    player["id"],
        "attacker_team":  player.get("team_id"),
        "defender_team":  b.get("team_id"),
        "outcome":        "success",
        "points_awarded": bonus_pts,
        "was_stronghold": b.get("is_stronghold", False),
        "started_at":     now.isoformat(),
        "season_id":      season_id,
    }).execute()

    invalidate_player_cache(player["auth_id"])

    # 14. Fire base-captured push notification (best-effort, non-blocking)
    if b.get("captured_by") or b.get("team_id"):
        try:
            httpx.post(
                f"{settings.supabase_url}/functions/v1/base-captured",
                json={
                    "base_name":        b.get("name", "A base"),
                    "attacker_username": player.get("username"),
                    "prev_owner_id":    str(b["captured_by"]) if b.get("captured_by") else None,
                    "prev_team_id":     str(b["team_id"]) if b.get("team_id") else None,
                },
                headers={"Authorization": f"Bearer {settings.supabase_service_key}"},
                timeout=3.0,
            )
        except Exception:
            pass  # push is best-effort — never block the capture response

    return {
        "outcome":              "success",
        "points_awarded":       bonus_pts,
        "bonus_already_claimed": bonus_already_claimed,
        "base_id":              body.base_id,
    }


# ─────────────────────────────────────────────────────────────────────────────
# POST /capture/fortify
# ─────────────────────────────────────────────────────────────────────────────

class FortifyRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


@router.post("/fortify")
def fortify_base(
    body: FortifyRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    # All date comparisons use UTC (same as start_capture and stored timestamps).
    today = datetime.now(timezone.utc).date().isoformat()

    # 1. Load base
    base = (
        db.table("bases_with_owner")
        .select("*")
        .eq("id", body.base_id)
        .maybe_single()
        .execute()
    )
    if not base.data:
        raise HTTPException(status_code=404, detail="Base not found")
    b = base.data

    # 2. Must be owner or teammate
    is_owner = b.get("captured_by") == player["id"]
    is_teammate_owner = (
        player.get("team_id") is not None
        and b.get("team_id") == player["team_id"]
    )
    if not is_owner and not is_teammate_owner:
        raise HTTPException(status_code=403, detail="You can only fortify your own base or a teammate's base")

    # 3. Cannot fortify a neutral base
    if not b.get("captured_by") and not b.get("team_id"):
        raise HTTPException(status_code=400, detail="Neutral bases cannot be fortified")

    # 4. Already fortified today
    if b.get("fortified_until") == today:
        raise HTTPException(status_code=400, detail="Base is already fortified today")

    # 5. Proximity check
    dist_m = haversine(
        (b["lat"], b["lon"]),
        (body.lat, body.lon),
        unit=Unit.METERS,
    )
    if dist_m > settings.capture_radius_m:
        raise HTTPException(
            status_code=400,
            detail=f"Too far from base ({dist_m:.0f}m, max {settings.capture_radius_m}m)",
        )

    # 6. Fortify — freeze bonus by NOT updating capture_bonus_pts
    db.table("base_ownership").update({
        "fortified_until": today,
    }).eq("base_id", body.base_id).execute()

    # 7. Award points: +20 for teammate's base, +5 for own base
    pts = FORTIFY_TEAMMATE_PTS if (is_teammate_owner and not is_owner) else FORTIFY_OWN_PTS
    _award_pts(player, pts, db)
    db.table("players").update({
        "last_active_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])

    return {
        "outcome":        "fortified",
        "base_id":        body.base_id,
        "fortified_until": today,
        "points_awarded": pts,
    }
