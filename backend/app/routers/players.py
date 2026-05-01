"""
Player bootstrap — handles anonymous play (FTUE) and account creation.
"""
from concurrent.futures import ThreadPoolExecutor
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.security import HTTPAuthorizationCredentials
import math
import re
from pydantic import BaseModel, validator

from app.database import get_db
from app.auth import get_current_player, security, decode_supabase_token, invalidate_player_cache

router = APIRouter()


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


@router.get("/nearest-city")
def nearest_city(
    lat: float = Query(...),
    lon: float = Query(...),
    db=Depends(get_db),
):
    """Return the closest city (by straight-line distance) that has lat/lon set.
    Falls back to the first city if none have coordinates."""
    cities = db.table("cities").select("id, name, lat, lon").execute().data or []
    if not cities:
        raise HTTPException(status_code=404, detail="No cities available")
    georeferenced = [c for c in cities if c.get("lat") is not None]
    if georeferenced:
        nearest = min(georeferenced, key=lambda c: _haversine_km(lat, lon, c["lat"], c["lon"]))
        return {"city_id": nearest["id"], "name": nearest["name"]}
    return {"city_id": cities[0]["id"], "name": cities[0]["name"]}


class BootstrapRequest(BaseModel):
    city_id: str


class CreateAccountRequest(BaseModel):
    username: str


class SetColorRequest(BaseModel):
    color: str  # hex e.g. "#E53935"

    @validator("color")
    def validate_hex(cls, v):
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", v):
            raise ValueError("color must be a 6-digit hex code like #E53935")
        return v


class RegisterRequest(BaseModel):
    username: str
    city_id: str


@router.post("/bootstrap")
async def bootstrap(
    body: BootstrapRequest,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db=Depends(get_db),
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


@router.get("/{player_id}/stats")
def get_stats(player_id: str, db=Depends(get_db)):
    with ThreadPoolExecutor(max_workers=2) as ex:
        player_future = ex.submit(
            lambda: db.table("players").select(
                "id, username, xp, total_points, season_points, all_time_captures, distance_walked_m, title, title_earned_at"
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
    """Activate premium for the current player. No payment required for now."""
    db.table("players").update({"is_premium": True}).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])
    return {**player, "is_premium": True}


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


@router.post("/me/push-token")
def register_push_token(
    body: PushTokenRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    db.table("players").update({"push_token": body.token}).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])
    return {"status": "registered"}


@router.get("/search")
def search_by_username(username: str, db=Depends(get_db)):
    players = db.table("players").select("id, username, city_id").ilike("username", f"%{username}%").limit(10).execute()
    return {"players": players.data}
