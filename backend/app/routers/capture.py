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
- First capturer of the day earns capture_bonus_pts + 25 daily bonus.
  capture_bonus_pts starts at 50 and rises +10/day while the base is held by an enemy
  and nobody recaptures it. Fortification does NOT freeze the rise — it only blocks
  captures for the day. Neutral bases stay at 50 — the rising mechanic only applies
  to held territory.
- Capturing a base auto-fortifies it for the day — it cannot be recaptured until midnight.
- Subsequent captures same day are blocked by the auto-fortify.

Fortify rules:
- Within 30m of the base.
- Must be owner or teammate of the owner.
- Sets fortified_until = today, blocking all captures until midnight.
- capture_bonus_pts still rises overnight (fortification does NOT freeze it).
- Fortifying your OWN base: +20 pts (FORTIFY_OWN_PTS).
- Fortifying a TEAMMATE's base (not your own captured_by): +30 pts (FORTIFY_TEAMMATE_PTS).
"""

from datetime import datetime, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from haversine import haversine, Unit

import httpx

from app.config import settings
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache
from app.routers.leaderboard import invalidate_leaderboard_cache
from app.routers.bases import invalidate_bases_cache
from app.city_tz import get_city_tz

# Speed above which we consider GPS spoofing (km/h → m/s)
MAX_SPEED_MS = 25_000 / 3600  # 25 km/h = 6.94 m/s

router = APIRouter()

FORTIFY_OWN_PTS      = 20
FORTIFY_TEAMMATE_PTS = 30


def _check_capture_window(city_id: str, db) -> None:
    """Raise 400 if current local time is outside 08:00–20:00."""
    tz = get_city_tz(city_id, db)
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


# ─────────────────────────────────────────────────────────────────────────────
# POST /capture/start
# ─────────────────────────────────────────────────────────────────────────────

class StartCaptureRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


def _send_base_captured_notification(
    base_name: str,
    attacker_username,
    prev_owner_id,
    prev_team_id,
) -> None:
    """Fire-and-forget push notification — runs in a background thread."""
    try:
        httpx.post(
            f"{settings.supabase_url}/functions/v1/base-captured",
            json={
                "base_name":         base_name,
                "attacker_username": attacker_username,
                "prev_owner_id":     prev_owner_id,
                "prev_team_id":      prev_team_id,
            },
            headers={"Authorization": f"Bearer {settings.supabase_service_key}"},
            timeout=5.0,
        )
    except Exception:
        pass


_ERROR_CODE_TO_HTTP = {
    "not_found":        404,
    "forbidden":        403,
    "no_tokens":        400,
    "own_base":         400,
    "teammate_base":    400,
    "captured_today":   400,
    "fortified":        400,
    "too_far":          400,
    "neutral":          400,
    "already_fortified": 400,
    "koth_no_fortify":  400,
    "koth_cooldown":    400,
}


def _insert_base_lost_notification(db, prev_owner_id: str, base_name: str, attacker_username: str) -> None:
    """Insert an in-app 'base_lost' notification for the previous owner."""
    try:
        db.table("notifications").insert({
            "player_id": prev_owner_id,
            "type":      "base_lost",
            "title":     "Base Lost!",
            "body":      f"{base_name} was captured by {attacker_username}. Take it back!",
            "data":      {"base_name": base_name, "attacker_username": attacker_username},
            "read":      False,
        }).execute()
    except Exception:
        pass


def _insert_capture_notification(db, player_id: str, base_name: str, points: int) -> None:
    """Insert a 'base_captured' notification for the attacker."""
    try:
        db.table("notifications").insert({
            "player_id": player_id,
            "type":      "base_captured",
            "title":     "Base Captured!",
            "body":      f"You captured {base_name} and earned +{points} pts.",
            "data":      {"base_name": base_name, "points": points},
            "read":      False,
        }).execute()
    except Exception:
        pass


def _insert_team_fortify_notification(db, team_id: str, fortifier_id: str, fortifier_name: str, base_name: str) -> None:
    """Notify teammates when someone fortifies a team base."""
    try:
        from app.database import get_db
        teammates = db.table("players").select("id").eq(
            "team_id", team_id
        ).neq("id", fortifier_id).execute()
        for t in (teammates.data or []):
            db.table("notifications").insert({
                "player_id": t["id"],
                "type":      "general",
                "title":     "Teammate Fortified!",
                "body":      f"{fortifier_name} fortified {base_name}.",
                "data":      {"base_name": base_name, "fortifier": fortifier_name},
                "read":      False,
            }).execute()
    except Exception:
        pass


def _maybe_insert_revenge_notification(db, attacker_id: str, base_id: str, base_name: str) -> None:
    """If the attacker previously lost this base, insert a 'revenge' notification for them."""
    try:
        check = db.table("base_history").select("id").eq(
            "base_id", base_id
        ).eq("player_id", attacker_id).eq("action", "lost").limit(1).execute()
        if check.data:
            db.table("notifications").insert({
                "player_id": attacker_id,
                "type":      "revenge",
                "title":     "Revenge!",
                "body":      f"You recaptured {base_name}. Sweet justice.",
                "data":      {"base_name": base_name},
                "read":      False,
            }).execute()
    except Exception:
        pass


@router.post("/start")
def start_capture(
    body: StartCaptureRequest,
    background_tasks: BackgroundTasks,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    now = datetime.now(timezone.utc)
    # 1. Capture window check (cached after first call — 0 DB round trips)
    _check_capture_window(player["city_id"], db)
    # Use city local date so "today" matches the player's midnight, not UTC midnight.
    today = datetime.now(get_city_tz(player["city_id"], db)).date().isoformat()

    # 2. GPS speed gate (in-memory check — 0 DB round trips unless spoofing flagged)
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
                background_tasks.add_task(
                    lambda: db.table("spoofing_flags").insert({
                        "player_id": player["id"],
                        "reason":    f"speed_gate: {dist_from_last / elapsed_s * 3.6:.1f} km/h",
                        "severity":  "medium",
                    }).execute()
                )
                raise HTTPException(
                    status_code=400,
                    detail="GPS inconsistency detected — location changed too quickly",
                )
        except HTTPException:
            raise
        except Exception:
            pass

    # 3. Execute entire capture flow in ONE DB round trip via do_capture RPC
    result = db.rpc("do_capture", {
        "p_player_id":        player["id"],
        "p_team_id":          player.get("team_id"),
        "p_base_id":          body.base_id,
        "p_lat":              body.lat,
        "p_lon":              body.lon,
        "p_today":            today,
        "p_is_premium":       bool(player.get("is_premium")),
        "p_capture_tokens":   player.get("capture_tokens", 0),
        "p_capture_radius_m": settings.capture_radius_m,
    }).execute()

    data = result.data
    if data.get("error"):
        status = _ERROR_CODE_TO_HTTP.get(data.get("code", ""), 400)
        raise HTTPException(status_code=status, detail=data["error"])

    invalidate_player_cache(player["auth_id"])
    invalidate_leaderboard_cache(player["city_id"])
    invalidate_bases_cache(player["city_id"])

    prev_owner_id = data.get("prev_owner_id")
    base_name = data.get("base_name", "A base")

    # Push notification — background, never blocks response
    if prev_owner_id or data.get("prev_team_id"):
        background_tasks.add_task(
            _send_base_captured_notification,
            base_name=base_name,
            attacker_username=player.get("username"),
            prev_owner_id=prev_owner_id,
            prev_team_id=data.get("prev_team_id"),
        )

    # In-app notifications — background, never blocks response
    if prev_owner_id:
        background_tasks.add_task(
            _insert_base_lost_notification,
            db=db,
            prev_owner_id=prev_owner_id,
            base_name=base_name,
            attacker_username=player.get("username", "Someone"),
        )

    background_tasks.add_task(
        _maybe_insert_revenge_notification,
        db=db,
        attacker_id=player["id"],
        base_id=body.base_id,
        base_name=base_name,
    )

    # Notification for the attacker — confirm the capture
    background_tasks.add_task(
        _insert_capture_notification,
        db=db,
        player_id=player["id"],
        base_name=base_name,
        points=data.get("points_awarded", 0),
    )

    return {
        "outcome":               data["outcome"],
        "points_awarded":        data["points_awarded"],
        "bonus_already_claimed": data["bonus_already_claimed"],
        "daily_bonus":           data.get("daily_bonus", 0),
        "base_id":               body.base_id,
        "is_lucky":              data.get("is_lucky", False),
        "is_koth":               data.get("is_koth", False),
        "bounty_bonus":          data.get("bounty_bonus", 0),
        "is_ghost":              data.get("is_ghost", False),
        "multiplier":            data.get("multiplier", 1.0),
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
    background_tasks: BackgroundTasks,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    today = datetime.now(get_city_tz(player["city_id"], db)).date().isoformat()

    # Execute entire fortify flow in ONE DB round trip via do_fortify RPC
    result = db.rpc("do_fortify", {
        "p_player_id":            player["id"],
        "p_team_id":              player.get("team_id"),
        "p_base_id":              body.base_id,
        "p_lat":                  body.lat,
        "p_lon":                  body.lon,
        "p_today":                today,
        "p_capture_radius_m":     settings.capture_radius_m,
        "p_fortify_own_pts":      FORTIFY_OWN_PTS,
        "p_fortify_teammate_pts": FORTIFY_TEAMMATE_PTS,
    }).execute()

    data = result.data
    if data.get("error"):
        status = _ERROR_CODE_TO_HTTP.get(data.get("code", ""), 400)
        raise HTTPException(status_code=status, detail=data["error"])

    invalidate_player_cache(player["auth_id"])
    invalidate_leaderboard_cache(player["city_id"])
    invalidate_bases_cache(player["city_id"])

    # Notify teammates when someone fortifies a team base
    if player.get("team_id"):
        background_tasks.add_task(
            _insert_team_fortify_notification,
            db=db,
            team_id=player["team_id"],
            fortifier_id=player["id"],
            fortifier_name=player.get("username", "A teammate"),
            base_name=data.get("base_id", body.base_id),
        )

    return data
