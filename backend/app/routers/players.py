"""
Player bootstrap — handles anonymous play (FTUE) and account creation.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone as dt_tz, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials
import logging
import math
import re
import httpx
from pydantic import BaseModel, field_validator

from app.database import get_db
from app.auth import get_current_player, security, decode_supabase_token, invalidate_player_cache
from app.rate_limit import rate_limit

log = logging.getLogger("terra")
router = APIRouter()

# Max distance (km) before we auto-create a new city
_AUTO_CITY_THRESHOLD_KM = 50


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _reverse_geocode(lat: float, lon: float) -> dict | None:
    """Reverse-geocode coordinates using Nominatim. Returns {city, country, timezone} or None."""
    try:
        resp = httpx.get(
            "https://nominatim.openstreetmap.org/reverse",
            params={"lat": lat, "lon": lon, "format": "json", "zoom": 10, "accept-language": "en"},
            headers={"User-Agent": "Terra-Game/1.0"},
            timeout=5.0,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        addr = data.get("address", {})
        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("municipality") or addr.get("county")
        country = addr.get("country_code", "").upper() or "XX"
        if not city:
            return None
        return {"city": city, "country": country}
    except Exception:
        log.exception("Reverse geocode failed")
        return None


def _get_timezone(lat: float, lon: float) -> str:
    """Get timezone from coordinates using timeapi.io. Falls back to UTC."""
    try:
        resp = httpx.get(
            "https://timeapi.io/api/timezone/coordinate",
            params={"latitude": lat, "longitude": lon},
            timeout=5.0,
        )
        if resp.status_code == 200:
            return resp.json().get("timeZone", "UTC")
    except Exception:
        pass
    return "UTC"


def _slugify(city: str, country: str) -> str:
    """Turn 'Palo Alto' + 'US' into 'palo-alto-us'."""
    slug = re.sub(r'[^a-z0-9]+', '-', city.lower()).strip('-')
    return f"{slug}-{country.lower()}"


@router.get("/nearest-city")
def nearest_city(
    lat: float = Query(...),
    lon: float = Query(...),
    db=Depends(get_db),
):
    """Return the closest city. Auto-creates a new city if the player is >50km from any existing one."""
    cities = db.table("cities").select("id, name, lat, lon").execute().data or []
    georeferenced = [c for c in cities if c.get("lat") is not None]

    if georeferenced:
        nearest = min(georeferenced, key=lambda c: _haversine_km(lat, lon, c["lat"], c["lon"]))
        dist = _haversine_km(lat, lon, nearest["lat"], nearest["lon"])
        if dist <= _AUTO_CITY_THRESHOLD_KM:
            return {"city_id": nearest["id"], "name": nearest["name"]}

    # Player is far from any existing city (or no cities exist) — auto-create
    geo = _reverse_geocode(lat, lon)
    if not geo:
        # Geocoding failed — fall back to nearest existing city if any
        if georeferenced:
            nearest = min(georeferenced, key=lambda c: _haversine_km(lat, lon, c["lat"], c["lon"]))
            return {"city_id": nearest["id"], "name": nearest["name"]}
        if cities:
            return {"city_id": cities[0]["id"], "name": cities[0]["name"]}
        raise HTTPException(status_code=404, detail="No cities available and geocoding failed")

    city_id = _slugify(geo["city"], geo["country"])
    timezone_str = _get_timezone(lat, lon)

    # Upsert the city — safe against concurrent requests (PK conflict → no-op)
    db.table("cities").upsert({
        "id": city_id,
        "name": geo["city"],
        "country": geo["country"],
        "timezone": timezone_str,
        "lat": round(lat, 4),
        "lon": round(lon, 4),
    }).execute()

    # Ensure a season exists for this city (fixes retry after partial failure
    # and concurrent creation — ON CONFLICT DO NOTHING preserves existing started_at)
    db.table("seasons").upsert({
        "city_id": city_id,
        "season_num": 1,
        "started_at": datetime.now(dt_tz.utc).isoformat(),
    }, on_conflict="city_id,season_num", ignore_duplicates=True).execute()

    log.info("AUTO-CREATED city: %s (%s) at %.4f, %.4f tz=%s", city_id, geo["city"], lat, lon, timezone_str)
    return {"city_id": city_id, "name": geo["city"], "is_new": True}


class BootstrapRequest(BaseModel):
    city_id: str


class CreateAccountRequest(BaseModel):
    username: str

    @field_validator("username")
    @classmethod
    def validate_username(cls, v):
        v = v.strip()
        if not re.match(r'^[A-Za-z0-9_\-]{3,30}$', v):
            raise ValueError("username must be 3-30 alphanumeric characters, underscores, or hyphens")
        return v


class SetColorRequest(BaseModel):
    color: str  # hex e.g. "#E53935"

    @field_validator("color")
    @classmethod
    def validate_hex(cls, v):
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", v):
            raise ValueError("color must be a 6-digit hex code like #E53935")
        return v


class RegisterRequest(BaseModel):
    username: str
    city_id: str

    @field_validator("username")
    @classmethod
    def validate_username(cls, v):
        v = v.strip()
        if not re.match(r'^[A-Za-z0-9_\-]{3,30}$', v):
            raise ValueError("username must be 3-30 alphanumeric characters, underscores, or hyphens")
        return v


@router.post("/bootstrap")
async def bootstrap(
    body: BootstrapRequest,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db=Depends(get_db),
    _=Depends(rate_limit("auth", 5, 60)),
):
    """
    Called on first launch before account creation.
    Creates an anonymous player record linked to the Supabase auth user.
    """
    auth_id = decode_supabase_token(credentials.credentials)

    city = db.table("cities").select("id").eq("id", body.city_id).limit(1).execute()
    if not city.data:
        raise HTTPException(status_code=404, detail="City not found")

    existing = db.table("players").select("id").eq("auth_id", auth_id).limit(1).execute()
    if existing.data:
        return {"player_id": existing.data[0]["id"]}

    player = db.table("players").insert({
        "auth_id": auth_id,
        "city_id": body.city_id,
        "capture_tokens": 5,
    }).execute()

    return {"player_id": player.data[0]["id"]}


@router.post("/register")
async def register(
    body: RegisterRequest,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db=Depends(get_db),
    _=Depends(rate_limit("auth", 5, 60)),
):
    """
    Called after Supabase sign-up. Creates a named player record in one shot.
    Returns the full player object.
    """
    auth_id = decode_supabase_token(credentials.credentials)

    city = db.table("cities").select("id").eq("id", body.city_id).limit(1).execute()
    if not city.data:
        raise HTTPException(status_code=404, detail="City not found")

    existing = db.table("players").select("*").eq("auth_id", auth_id).limit(1).execute()
    if existing.data:
        return existing.data[0]

    taken = db.table("players").select("id").eq("username", body.username).limit(1).execute()
    if taken.data:
        raise HTTPException(status_code=409, detail="Username already taken")

    player = db.table("players").insert({
        "auth_id": auth_id,
        "username": body.username,
        "city_id": body.city_id,
        "capture_tokens": 5,
        "ftue_completed": False,
    }).execute()

    return player.data[0]


@router.post("/me/account")
def create_account(
    body: CreateAccountRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("auth", 5, 60)),
):
    """Elevate anonymous player to named account after FTUE completion."""
    if player.get("username"):
        raise HTTPException(status_code=400, detail="Account already created")

    existing = db.table("players").select("id").eq("username", body.username).limit(1).execute()
    if existing.data:
        raise HTTPException(status_code=409, detail="Username already taken")

    db.table("players").update({
        "username": body.username,
        "ftue_completed": True,
    }).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])
    return {"username": body.username, "player_id": player["id"]}


@router.get("/me")
def get_me(player: dict = Depends(get_current_player)):
    return player


class UpdateCityRequest(BaseModel):
    city_id: str


@router.post("/me/city")
def update_city(
    body: UpdateCityRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Update the player's city when they travel to a new location."""
    if body.city_id == player.get("city_id"):
        return {"city_id": body.city_id}
    # Verify city exists
    city = db.table("cities").select("id").eq("id", body.city_id).maybe_single().execute()
    if not city.data:
        raise HTTPException(status_code=404, detail="City not found")
    db.table("players").update({"city_id": body.city_id}).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])
    return {"city_id": body.city_id}


class ChangeUsernameRequest(BaseModel):
    username: str

    @field_validator("username")
    @classmethod
    def validate_username(cls, v):
        v = v.strip()
        if not re.match(r'^[A-Za-z0-9_\-]{3,30}$', v):
            raise ValueError("username must be 3-30 alphanumeric characters, underscores, or hyphens")
        return v


@router.post("/me/username")
def change_username(
    body: ChangeUsernameRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Change the player's username. Must be unique."""
    if body.username == player.get("username"):
        return {"username": body.username}

    taken = db.table("players").select("id").eq("username", body.username).limit(1).execute()
    if taken.data:
        raise HTTPException(status_code=409, detail="Username already taken")

    db.table("players").update({"username": body.username}).eq("id", player["id"]).execute()

    # Also update the Supabase auth email to match (username@terra.game)
    # This is best-effort — if it fails, the player can still sign in with old email
    try:
        new_email = f"{body.username.lower()}@terra.game"
        db.auth.admin.update_user_by_id(player["auth_id"], {"email": new_email})
    except Exception:
        log.warning("Failed to update auth email for player %s", player["id"])

    invalidate_player_cache(player["auth_id"])
    return {"username": body.username}


@router.get("/{player_id}/stats")
def get_stats(
    player_id: str,
    _requester: dict = Depends(get_current_player),  # require auth — was an open enumeration leak
    db=Depends(get_db),
):
    with ThreadPoolExecutor(max_workers=2) as ex:
        player_future = ex.submit(
            lambda: db.table("players").select(
                "id, username, xp, total_points, season_points, all_time_captures, title, title_earned_at"
            ).eq("id", player_id).limit(1).execute()
        )
        trophies_future = ex.submit(
            lambda: db.table("trophies").select(
                "id, type, awarded_at, seasons(season_num, city_id)"
            ).eq("player_id", player_id).execute()
        )
        player_result = player_future.result()
        trophies_result = trophies_future.result()

    if not player_result.data:
        raise HTTPException(status_code=404, detail="Player not found")
    return {**player_result.data[0], "trophies": trophies_result.data}


@router.post("/me/premium")
def activate_premium(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Activate premium for the current player.

    TODO: Gate behind App Store / Play Store receipt validation before launch.
    For now, restricted to admin-only via X-Admin-Key header.
    """
    from fastapi import Request
    raise HTTPException(
        status_code=403,
        detail="Premium activation is not yet available. Stay tuned!",
    )


@router.post("/me/color")
def set_color(
    body: SetColorRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    db.table("players").update({"color": body.color}).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])
    return {**player, "color": body.color}


class PushTokenRequest(BaseModel):
    token: str

    @field_validator("token")
    @classmethod
    def validate_token(cls, v):
        if len(v) > 500:
            raise ValueError("token too long (max 500)")
        return v


@router.post("/me/push-token")
def register_push_token(
    body: PushTokenRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    db.table("players").update({"push_token": body.token}).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])
    return {"status": "registered"}


@router.delete("/me")
def delete_account(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Delete the current player's account and all associated data.

    Required by Apple App Store guidelines (since June 2022).
    Nullifies PII fields, removes from team, clears push token.
    The player row is kept for referential integrity but anonymized.
    """
    import logging
    log = logging.getLogger("terra")

    player_id = player["id"]
    auth_id = player["auth_id"]
    team_id = player.get("team_id")

    # Remove from team (decrement member count + captain handoff)
    if team_id:
        db.table("players").update({"team_id": None}).eq("id", player_id).execute()
        new_count_result = db.rpc("decrement_team_member_count", {"p_team_id": team_id}).execute()
        new_count = new_count_result.data if isinstance(new_count_result.data, int) else 0

        if new_count == 0:
            # Last member — clean up team-dependent rows, then delete the team.
            # FK constraints on team_join_requests, team_chat_messages, and
            # base_ownership prevent direct team deletion without cleanup.
            db.table("team_join_requests").delete().eq("team_id", team_id).execute()
            db.table("team_chat_messages").delete().eq("team_id", team_id).execute()
            db.table("base_ownership").update({"team_id": None}).eq("team_id", team_id).execute()
            db.table("teams").delete().eq("id", team_id).execute()
        else:
            # If deleting player was captain, promote another member
            team_row = db.table("teams").select("captain_id").eq("id", team_id).maybe_single().execute()
            if team_row.data and team_row.data["captain_id"] == player_id:
                next_captain = (
                    db.table("players").select("id")
                    .eq("team_id", team_id).neq("id", player_id)
                    .limit(1).maybe_single().execute()
                )
                if next_captain.data:
                    db.table("teams").update({"captain_id": next_captain.data["id"]}).eq("id", team_id).execute()

    # Anonymize the player row — keep it for leaderboard/history integrity
    db.table("players").update({
        "username": None,
        "push_token": None,
        "color": None,
        "is_premium": False,
        "auth_id": f"deleted-{player_id}",  # break the auth link
        "last_lat": None,       # GDPR Article 17 — clear GPS data on deletion
        "last_lon": None,
        "last_location_at": None,
    }).eq("id", player_id).execute()

    # Clear notifications
    db.table("notifications").delete().eq("player_id", player_id).execute()

    # Clear pending join requests
    db.table("team_join_requests").delete().eq("player_id", player_id).execute()

    # Clear friend relationships
    db.table("friends").delete().or_(
        f"requester_id.eq.{player_id},addressee_id.eq.{player_id}"
    ).execute()

    invalidate_player_cache(auth_id)
    log.info("Account deleted: player_id=%s", player_id)
    return {"status": "deleted"}


@router.get("/me/export")
def export_personal_data(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("export", 1, 60)),
):
    """GDPR / SAR data export — returns ALL personal data for the authenticated player.

    Rate limited to 1 request per 60 seconds (heavy query across multiple tables).
    """
    player_id = player["id"]
    twelve_months_ago = (datetime.now(dt_tz.utc) - timedelta(days=365)).isoformat()

    with ThreadPoolExecutor(max_workers=8) as ex:
        captures_f = ex.submit(
            lambda: db.table("capture_events")
            .select("*")
            .eq("player_id", player_id)
            .gte("captured_at", twelve_months_ago)
            .order("captured_at", desc=True)
            .execute()
        )
        visits_f = ex.submit(
            lambda: db.table("visit_bonuses")
            .select("*")
            .eq("player_id", player_id)
            .gte("visited_at", twelve_months_ago)
            .order("visited_at", desc=True)
            .execute()
        )
        friends_f = ex.submit(
            lambda: db.table("friends")
            .select("*")
            .or_(f"requester_id.eq.{player_id},addressee_id.eq.{player_id}")
            .execute()
        )
        team_f = ex.submit(
            lambda: db.table("teams")
            .select("*")
            .eq("id", player.get("team_id", "00000000-0000-0000-0000-000000000000"))
            .maybe_single()
            .execute()
            if player.get("team_id")
            else None
        )
        trophies_f = ex.submit(
            lambda: db.table("trophies")
            .select("*")
            .eq("player_id", player_id)
            .execute()
        )
        stickers_f = ex.submit(
            lambda: db.table("player_stickers")
            .select("*")
            .eq("player_id", player_id)
            .execute()
        )
        notifications_f = ex.submit(
            lambda: db.table("notifications")
            .select("*")
            .eq("player_id", player_id)
            .order("created_at", desc=True)
            .limit(100)
            .execute()
        )
        bases_f = ex.submit(
            lambda: db.table("base_ownership")
            .select("*, bases(id, name, lat, lon)")
            .eq("player_id", player_id)
            .execute()
        )

        captures_result = captures_f.result()
        visits_result = visits_f.result()
        friends_result = friends_f.result()
        team_result = team_f.result()
        trophies_result = trophies_f.result()
        stickers_result = stickers_f.result()
        notifications_result = notifications_f.result()
        bases_result = bases_f.result()

    # Strip auth_id and push_token from the player record — internal identifiers
    player_export = {k: v for k, v in player.items() if k not in ("auth_id", "push_token")}

    return {
        "exported_at": datetime.now(dt_tz.utc).isoformat(),
        "player": player_export,
        "capture_events_last_12m": captures_result.data if captures_result else [],
        "visit_bonuses_last_12m": visits_result.data if visits_result else [],
        "friends": friends_result.data if friends_result else [],
        "team": team_result.data if team_result else None,
        "trophies": trophies_result.data if trophies_result else [],
        "stickers_earned": stickers_result.data if stickers_result else [],
        "notifications_last_100": notifications_result.data if notifications_result else [],
        "bases_held": bases_result.data if bases_result else [],
    }


@router.get("/search")
def search_by_username(
    username: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    # Escape LIKE wildcards so user input like "a%b" doesn't match everything.
    safe = username.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    players = db.table("players").select("id, username, city_id").ilike("username", f"%{safe}%").limit(10).execute()
    return {"players": players.data}
