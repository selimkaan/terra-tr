"""
Capture — new points model.

POST /capture/start  — player taps Capture on an unfortified, non-teammate base.
POST /capture/fortify — player fortifies their own base (or a teammate's).

Capture rules:
- Only allowed between 08:00–20:00 local time (player's city timezone).
- Within 100m of the base.
- Player must have >= 1 capture token (free = 5/day, premium = 20/day).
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
- Within 100m of the base.
- Must be owner or teammate of the owner.
- Sets fortified_until = today, blocking all captures until midnight.
- capture_bonus_pts still rises overnight (fortification does NOT freeze it).
- Fortifying your OWN base: +20 pts (FORTIFY_OWN_PTS).
- Fortifying a TEAMMATE's base (not your own captured_by): +30 pts (FORTIFY_TEAMMATE_PTS).
"""

import logging
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, model_validator
import httpx

log = logging.getLogger("terra")

from app.config import settings
from app.database import get_db
from app.auth import get_current_player
from app.cache import invalidate_all
from app.rate_limit import rate_limit
from app.city_tz import get_city_tz
from app.speed_gate import check_speed_gate
from app.validation import validate_lat_lon

router = APIRouter()

# Fortify is a defensive choice, not an income source (design-pillar fix):
# 0 pts for your own base, small +10 coordination reward for a teammate's.
FORTIFY_OWN_PTS      = 0
FORTIFY_TEAMMATE_PTS = 10


def _check_capture_window(city_id: str, db) -> None:
    """Raise 400 if current local time is outside 08:00–20:00."""
    tz = get_city_tz(city_id, db)
    local_hour = datetime.now(tz).hour
    if not (settings.capture_window_start <= local_hour < settings.capture_window_end):
        raise HTTPException(
            status_code=400,
            detail=f"Captures only allowed between {settings.capture_window_start:02d}:00 and {settings.capture_window_end:02d}:00 local time",
        )



# ─────────────────────────────────────────────────────────────────────────────
# POST /capture/start
# ─────────────────────────────────────────────────────────────────────────────

class StartCaptureRequest(BaseModel):
    base_id: str
    lat: float
    lon: float

    @model_validator(mode="before")
    @classmethod
    def check_coords(cls, values):
        validate_lat_lon(values.get("lat", 0), values.get("lon", 0))
        return values


def _send_base_captured_notification(
    base_name: str,
    attacker_username,
    prev_owner_id,
    prev_team_id,
    is_koth: bool = False,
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
                "is_koth":           is_koth,
            },
            headers={"Authorization": f"Bearer {settings.supabase_service_key}"},
            timeout=5.0,
        )
    except Exception:
        log.exception("Failed to send base-captured push notification")


def _check_stickers(db, player_id: str) -> None:
    """Background task: check and award sticker achievements."""
    try:
        db.rpc("check_and_award_stickers", {"p_player_id": player_id}).execute()
    except Exception:
        log.exception("Failed to check sticker achievements")


def _insert_team_capture_chat_message(db, team_id: str, username: str, base_name: str, points: int) -> None:
    """System chat message so teammates see captures as they happen."""
    try:
        db.table("team_chat_messages").insert({
            "team_id": team_id,
            "player_id": None,
            "type": "system",
            "body": f"{username} captured {base_name} (+{points} pts)!",
        }).execute()
    except Exception:
        log.exception("Failed to insert team capture chat message")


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
            "body":      f"{base_name} was captured by {attacker_username}. You have 2 hours to take it back!",
            "data":      {"base_name": base_name, "attacker_username": attacker_username},
            "read":      False,
        }).execute()
    except Exception:
        log.exception("Failed to insert base_lost notification")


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
        log.exception("Failed to insert base_captured notification")


def _insert_team_fortify_notification(db, team_id: str, fortifier_id: str, fortifier_name: str, base_name: str) -> None:
    """Notify teammates when someone fortifies a team base."""
    try:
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
        log.exception("Failed to insert team_fortify notification")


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
        log.exception("Failed to insert revenge notification")


@router.post("/start")
def start_capture(
    body: StartCaptureRequest,
    background_tasks: BackgroundTasks,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("capture", 10, 60)),
):
    now = datetime.now(timezone.utc)
    # 1. Capture window check (cached after first call — 0 DB round trips)
    _check_capture_window(player["city_id"], db)
    # Use city local date so "today" matches the player's midnight, not UTC midnight.
    today = datetime.now(get_city_tz(player["city_id"], db)).date().isoformat()

    # 2. GPS speed gate (in-memory check — 0 DB round trips unless spoofing flagged)
    try:
        check_speed_gate(player, body.lat, body.lon, now)
    except HTTPException:
        # Log spoofing flag in background, then re-raise
        background_tasks.add_task(
            lambda: db.table("spoofing_flags").insert({
                "player_id": player["id"],
                "reason":    "speed_gate: capture attempt",
                "severity":  "medium",
            }).execute()
        )
        raise

    # 3. Idempotency — reject duplicate capture within 10s (network retransmit).
    # capture_events columns are attacker_id/completed_at (NOT player_id/created_at —
    # using the wrong names makes PostgREST error and 500s every capture).
    recent_capture = (
        db.table("capture_events")
        .select("id, points_awarded")
        .eq("attacker_id", player["id"])
        .eq("base_id", body.base_id)
        .gte("completed_at", (now - timedelta(seconds=10)).isoformat())
        .limit(1)
        .maybe_single()
        .execute()
    )
    if recent_capture.data:
        return {
            "outcome":               "already_processed",
            "points_awarded":        recent_capture.data.get("points_awarded", 0),
            "bonus_already_claimed": True,
            "daily_bonus":           0,
            "base_id":               body.base_id,
            "is_lucky":              False,
            "is_koth":               False,
            "bounty_bonus":          0,
            "is_ghost":              False,
            "multiplier":            1.0,
        }

    # 4. Execute entire capture flow in ONE DB round trip via do_capture RPC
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

    invalidate_all(player.get("city_id"), player["auth_id"])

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
            is_koth=data.get("is_koth", False),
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

    # Check for newly earned sticker achievements (background)
    background_tasks.add_task(
        _check_stickers, db=db, player_id=player["id"],
    )

    # Let teammates see the capture in team chat (background)
    if player.get("team_id"):
        background_tasks.add_task(
            _insert_team_capture_chat_message,
            db=db,
            team_id=player["team_id"],
            username=player.get("username") or "A teammate",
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

    @model_validator(mode="before")
    @classmethod
    def check_coords(cls, values):
        validate_lat_lon(values.get("lat", 0), values.get("lon", 0))
        return values


@router.post("/fortify")
def fortify_base(
    body: FortifyRequest,
    background_tasks: BackgroundTasks,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("capture", 10, 60)),
):
    now = datetime.now(timezone.utc)
    today = datetime.now(get_city_tz(player["city_id"], db)).date().isoformat()

    # Speed gate — same anti-spoofing check as capture, and log the flag so
    # fortify-only spoofers show up in admin telemetry (capture does the same).
    try:
        check_speed_gate(player, body.lat, body.lon, now)
    except HTTPException:
        background_tasks.add_task(
            lambda: db.table("spoofing_flags").insert({
                "player_id": player["id"],
                "reason":    "speed_gate: fortify attempt",
                "severity":  "medium",
            }).execute()
        )
        raise

    # Idempotency — reject duplicate fortify within 10s (network retransmit)
    recent_fortify = (
        db.table("base_history")
        .select("id")
        .eq("player_id", player["id"])
        .eq("base_id", body.base_id)
        .eq("action", "fortified")  # base_history stores 'fortified', not 'fortify'
        .gte("created_at", (now - timedelta(seconds=10)).isoformat())
        .limit(1)
        .maybe_single()
        .execute()
    )
    if recent_fortify.data:
        return {
            "outcome":         "already_processed",
            "base_id":         body.base_id,
            "fortified_until": today,
            "points_awarded":  0,
        }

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

    invalidate_all(player.get("city_id"), player["auth_id"])

    # Notify teammates when someone fortifies a team base
    if player.get("team_id"):
        background_tasks.add_task(
            _insert_team_fortify_notification,
            db=db,
            team_id=player["team_id"],
            fortifier_id=player["id"],
            fortifier_name=player.get("username", "A teammate"),
            base_name=data.get("base_name", body.base_id),
        )

    return {
        "outcome":        data.get("outcome"),
        "base_id":        body.base_id,
        "fortified_until": data.get("fortified_until"),
        "points_awarded": data.get("points_awarded", 0),
    }
