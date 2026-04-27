from fastapi import APIRouter, Depends, Query
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


@router.get("")
def list_bases(
    city_id: str,
    lat: float = Query(..., description="Player latitude"),
    lon: float = Query(..., description="Player longitude"),
    radius_m: int = Query(5000, description="Search radius in meters (default 5km district)"),
    db=Depends(get_db),
):
    """Return all approved bases within radius of player, with ownership info."""
    result = db.rpc("bases_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
    }).execute()
    return {"bases": result.data}


@router.get("/rising")
def rising_targets(
    city_id: str,
    lat: float = Query(...),
    lon: float = Query(...),
    radius_m: int = Query(5000),
    limit: int = Query(10),
    db=Depends(get_db),
):
    """Uncaptured bases near player sorted by capture_bonus_pts descending.
    These are the highest-value targets available right now."""
    result = db.rpc("bases_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
    }).execute()
    neutral = [b for b in (result.data or []) if not b.get("captured_by")]
    neutral.sort(key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)
    return {"bases": neutral[:limit]}


@router.get("/{base_id}")
def get_base(base_id: str, db=Depends(get_db)):
    result = db.table("bases_with_owner").select("*").eq("id", base_id).maybe_single().execute()
    if not result.data:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Base not found")
    return result.data
