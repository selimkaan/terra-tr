from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, field_validator
from app.database import get_db
from app.auth import get_current_player
from app.cache import BoundedTTLCache
from app.validation import validate_lat_lon

router = APIRouter()

# 30-second server-side cache for bases_near_point results.
# Key: "{city_id}:{lat_grid}:{lon_grid}" where lat/lon are rounded to 3dp (~100m grid).
# Bounded to 512 entries (~100m grid cells) to prevent unbounded memory growth.
_BASES_CACHE = BoundedTTLCache(max_size=512, ttl=30)


def _grid_key(city_id: str, lat: float, lon: float) -> str:
    return f"{city_id}:{round(lat, 3)}:{round(lon, 3)}"


def invalidate_bases_cache(city_id: str) -> None:
    """Drop all cached base results for a city. Called after any capture or fortify."""
    _BASES_CACHE.invalidate_prefix(f"{city_id}:")


def _bases_near_point(city_id: str, lat: float, lon: float, radius_m: int, db) -> list:
    key = _grid_key(city_id, lat, lon)
    cached = _BASES_CACHE.get(key)
    if cached is not None:
        return cached
    result = db.rpc("bases_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
    }).execute()
    data = result.data or []
    _BASES_CACHE.set(key, data)
    return data


@router.get("")
def list_bases(
    city_id: str,
    lat: float = Query(..., description="Player latitude"),
    lon: float = Query(..., description="Player longitude"),
    radius_m: int = Query(5000, description="Search radius in meters (default 5km district)"),
    db=Depends(get_db),
):
    """Return all approved bases within radius of player, with ownership info."""
    try:
        validate_lat_lon(lat, lon)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    radius_m = min(radius_m, 50_000)  # cap at 50km to prevent full-table scans
    return {"bases": _bases_near_point(city_id, lat, lon, radius_m, db)}


@router.get("/rising")
def rising_targets(
    city_id: str,
    lat: float = Query(...),
    lon: float = Query(...),
    radius_m: int = Query(5000),
    limit: int = Query(10),
    db=Depends(get_db),
):
    """Uncaptured bases near player sorted by capture_bonus_pts descending."""
    all_bases = _bases_near_point(city_id, lat, lon, radius_m, db)
    neutral = [b for b in all_bases if not b.get("captured_by")]
    neutral.sort(key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)
    return {"bases": neutral[:limit]}


@router.get("/lucky")
def get_lucky_base(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Return today's lucky base for the player's city."""
    today = date.today().isoformat()
    result = db.table("lucky_bases").select("*, bases(*)").eq(
        "city_id", player["city_id"]
    ).eq("active_date", today).maybe_single().execute()
    if not result.data:
        return {"lucky_base": None}
    return {"lucky_base": result.data}


@router.get("/koth")
def get_koth_bases(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Return King of the Hill bases for the current season in the player's city."""
    result = db.table("koth_bases").select(
        "*, bases(*), seasons!inner(id, city_id, ended_at)"
    ).eq("seasons.city_id", player["city_id"]).is_("seasons.ended_at", "null").execute()
    return {"koth_bases": result.data or []}


@router.get("/{base_id}")
def get_base(base_id: str, db=Depends(get_db)):
    result = db.table("bases_with_owner").select("*").eq("id", base_id).maybe_single().execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Base not found")
    return result.data


@router.get("/{base_id}/history")
def get_base_history(base_id: str, db=Depends(get_db)):
    """Return the last 50 history events for a base, newest first, with player username."""
    result = db.table("base_history").select(
        "*, players(username)"
    ).eq("base_id", base_id).order("created_at", desc=True).limit(50).execute()
    return {"history": result.data or []}


class SetBaseNameRequest(BaseModel):
    custom_name: str

    @field_validator("custom_name")
    @classmethod
    def validate_length(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("custom_name cannot be empty")
        if len(v) > 30:
            raise ValueError("custom_name must be 30 characters or fewer")
        return v


@router.post("/{base_id}/name")
def set_base_name(
    base_id: str,
    body: SetBaseNameRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Set a custom name on a base. Requires ownership and consecutive_days >= 14."""
    ownership = db.table("base_ownership").select(
        "captured_by, consecutive_days"
    ).eq("base_id", base_id).maybe_single().execute()

    if not ownership.data:
        raise HTTPException(status_code=404, detail="Base has no owner")

    if ownership.data["captured_by"] != player["id"]:
        raise HTTPException(status_code=403, detail="You do not own this base")

    if (ownership.data.get("consecutive_days") or 0) < 14:
        raise HTTPException(
            status_code=400,
            detail="You must hold this base for at least 14 consecutive days to set a custom name",
        )

    db.table("base_ownership").update({
        "custom_name": body.custom_name,
        "custom_name_by": player["id"],
    }).eq("base_id", base_id).execute()

    return {"status": "ok", "custom_name": body.custom_name}
