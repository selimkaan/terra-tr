import time
from fastapi import APIRouter, Depends, Query
from app.database import get_db

router = APIRouter()

# 30-second server-side cache for bases_near_point results.
# Key: "{city_id}:{lat_grid}:{lon_grid}" where lat/lon are rounded to 3dp (~100m grid).
# Invalidated on any capture or fortify in that city.
_BASES_CACHE: dict[str, tuple[list, float]] = {}
_BASES_TTL = 30  # seconds


def _grid_key(city_id: str, lat: float, lon: float) -> str:
    return f"{city_id}:{round(lat, 3)}:{round(lon, 3)}"


def invalidate_bases_cache(city_id: str) -> None:
    """Drop all cached base results for a city. Called after any capture or fortify."""
    keys = [k for k in _BASES_CACHE if k.startswith(f"{city_id}:")]
    for k in keys:
        _BASES_CACHE.pop(k, None)


def _bases_near_point(city_id: str, lat: float, lon: float, radius_m: int, db) -> list:
    key = _grid_key(city_id, lat, lon)
    cached = _BASES_CACHE.get(key)
    if cached and time.monotonic() < cached[1]:
        return cached[0]
    result = db.rpc("bases_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
    }).execute()
    data = result.data or []
    _BASES_CACHE[key] = (data, time.monotonic() + _BASES_TTL)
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


@router.get("/{base_id}")
def get_base(base_id: str, db=Depends(get_db)):
    result = db.table("bases_with_owner").select("*").eq("id", base_id).maybe_single().execute()
    if not result.data:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Base not found")
    return result.data
