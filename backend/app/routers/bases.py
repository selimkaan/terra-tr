import logging
from datetime import date
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, field_validator
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache
from app.cache import BoundedTTLCache
from app.validation import validate_lat_lon

log = logging.getLogger("terra")
router = APIRouter()

# 30-second server-side cache for bases_near_point results.
# Key: "{lat_grid}:{lon_grid}" where lat/lon are rounded to 3dp (~100m grid).
_BASES_CACHE = BoundedTTLCache(max_size=512, ttl=30)


def _grid_key(lat: float, lon: float) -> str:
    return f"{round(lat, 3)}:{round(lon, 3)}"


def invalidate_bases_cache(city_id: str) -> None:
    """Drop all cached base results. Called after any capture or fortify."""
    _BASES_CACHE.clear()


def _bases_near_point_global(lat: float, lon: float, radius_m: int, db) -> list:
    """Load bases near a GPS point using the global (city-independent) RPC."""
    key = _grid_key(lat, lon)
    cached = _BASES_CACHE.get(key)
    if cached is not None:
        return cached
    result = db.rpc("bases_near_point_global", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
    }).execute()
    data = result.data or []
    _BASES_CACHE.set(key, data)
    return data


def _bases_near_point_legacy(city_id: str, lat: float, lon: float, radius_m: int, db) -> list:
    """Legacy city-scoped base loading (backward compat)."""
    key = f"{city_id}:{_grid_key(lat, lon)}"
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


# ── Geohash utility (minimal, no external dep) ─────────────────────────────

_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def _geohash_encode(lat: float, lon: float, precision: int = 4) -> str:
    lat_range, lon_range = [-90.0, 90.0], [-180.0, 180.0]
    bits = [16, 8, 4, 2, 1]
    bit, ch, even, result = 0, 0, True, []
    while len(result) < precision:
        if even:
            mid = (lon_range[0] + lon_range[1]) / 2
            if lon > mid:
                ch |= bits[bit]; lon_range[0] = mid
            else:
                lon_range[1] = mid
        else:
            mid = (lat_range[0] + lat_range[1]) / 2
            if lat > mid:
                ch |= bits[bit]; lat_range[0] = mid
            else:
                lat_range[1] = mid
        even = not even
        if bit < 4:
            bit += 1
        else:
            result.append(_BASE32[ch]); bit = 0; ch = 0
    return "".join(result)


def _check_and_trigger_generation(lat: float, lon: float, db) -> None:
    """Check if the player's area needs base generation, trigger if needed."""
    gh = _geohash_encode(lat, lon, 4)
    needs = db.rpc("region_needs_generation", {"p_geohash": gh}).execute()
    if needs.data:
        try:
            import subprocess
            import sys
            import os
            # The tools/ dir is at the project root, 3 levels up from this file
            # (backend/app/routers/bases.py → ../../.. → project root)
            project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
            script = os.path.join(project_root, "tools", "generate_region.py")
            if not os.path.exists(script):
                # Fallback: try relative to cwd (for Render where cwd = backend/)
                script = os.path.join(os.getcwd(), "..", "tools", "generate_region.py")
            if os.path.exists(script):
                subprocess.Popen(
                    [sys.executable, script, "--lat", str(lat), "--lon", str(lon), "--neighbors"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                log.info("Triggered region generation for geohash %s (script: %s)", gh, script)
            else:
                log.warning("generate_region.py not found — tried %s", script)
        except Exception:
            log.exception("Failed to trigger region generation")


@router.get("")
def list_bases(
    lat: float = Query(..., description="Player latitude"),
    lon: float = Query(..., description="Player longitude"),
    city_id: str = Query(None, description="City ID (optional, for backward compat)"),
    radius_m: int = Query(5000, description="Search radius in meters"),
    db=Depends(get_db),
):
    """Return all approved bases within radius of player, with ownership info.

    Works globally without city_id. If city_id is provided, falls back to
    legacy city-scoped query for backward compatibility.
    """
    try:
        validate_lat_lon(lat, lon)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    radius_m = min(radius_m, 50_000)

    # Check if region needs generation (non-blocking)
    _check_and_trigger_generation(lat, lon, db)

    if city_id:
        bases = _bases_near_point_legacy(city_id, lat, lon, radius_m, db)
        # Fall back to global search if city-scoped returns nothing
        # (player may have traveled to a different city)
        if not bases:
            bases = _bases_near_point_global(lat, lon, radius_m, db)
    else:
        bases = _bases_near_point_global(lat, lon, radius_m, db)

    return {"bases": bases}


@router.get("/rising")
def rising_targets(
    lat: float = Query(...),
    lon: float = Query(...),
    city_id: str = Query(None),
    radius_m: int = Query(5000),
    limit: int = Query(10),
    db=Depends(get_db),
):
    """Highest-value capturable bases near player, sorted by capture_bonus_pts."""
    if city_id:
        all_bases = _bases_near_point_legacy(city_id, lat, lon, radius_m, db)
    else:
        all_bases = _bases_near_point_global(lat, lon, radius_m, db)
    # Show bases with highest capture value (both held and neutral)
    sorted_bases = sorted(all_bases, key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)
    return {"bases": sorted_bases[:limit]}


@router.get("/owned")
def owned_bases(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Return all bases owned by the player or their team, regardless of distance.

    Used to show 'your holdings' on the map when traveling far from home.
    """
    player_id = player["id"]
    team_id = player.get("team_id")

    if team_id:
        result = db.table("base_ownership").select(
            "base_id, team_id, captured_by, captured_at, consecutive_days, "
            "is_stronghold, capture_bonus_pts, fortified_until, custom_name, "
            "bases(id, name, type, city_id, geohash4)"
        ).or_(
            f"captured_by.eq.{player_id},team_id.eq.{team_id}"
        ).execute()
    else:
        result = db.table("base_ownership").select(
            "base_id, team_id, captured_by, captured_at, consecutive_days, "
            "is_stronghold, capture_bonus_pts, fortified_until, custom_name, "
            "bases(id, name, type, city_id, geohash4)"
        ).eq("captured_by", player_id).execute()

    return {"bases": result.data or []}


@router.get("/lucky")
def get_lucky_base(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Return today's lucky base for the player's city."""
    today = date.today().isoformat()
    city_id = player.get("city_id")
    if not city_id:
        return {"lucky_base": None}
    result = db.table("lucky_bases").select("*, bases(*)").eq(
        "city_id", city_id
    ).eq("active_date", today).maybe_single().execute()
    if not result.data:
        return {"lucky_base": None}
    return {"lucky_base": result.data}


@router.get("/koth")
def get_koth_bases(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Return King of the Hill bases for the current season."""
    city_id = player.get("city_id")
    if not city_id:
        return {"bases": []}
    result = db.table("koth_bases").select(
        "*, bases(*), seasons!inner(id, city_id, ended_at)"
    ).eq("seasons.city_id", city_id).is_("seasons.ended_at", "null").execute()
    return {"bases": result.data or []}


# ── Base flagging ───────────────────────────────────────────────────────────

class FlagBaseRequest(BaseModel):
    reason: str
    comment: str = ""

    @field_validator("reason")
    @classmethod
    def valid_reason(cls, v):
        allowed = ("inaccessible", "private", "unsafe", "duplicate", "wrong_location", "other")
        if v not in allowed:
            raise ValueError(f"reason must be one of: {', '.join(allowed)}")
        return v

    @field_validator("comment")
    @classmethod
    def cap_comment(cls, v):
        return v[:200] if v else ""


@router.post("/{base_id}/flag")
def flag_base(
    base_id: str,
    body: FlagBaseRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Flag a base as problematic. 3+ flags hides it from the map."""
    # Insert flag (unique per player+base)
    try:
        db.table("base_flags").insert({
            "base_id": base_id,
            "player_id": player["id"],
            "reason": body.reason,
            "comment": body.comment,
        }).execute()
    except Exception:
        raise HTTPException(status_code=409, detail="You already flagged this base")

    # Count flags and update base_ownership
    count_result = db.table("base_flags").select(
        "id", count="exact"
    ).eq("base_id", base_id).eq("reviewed", False).execute()
    flag_count = count_result.count or 0

    db.table("base_ownership").update(
        {"flag_count": flag_count}
    ).eq("base_id", base_id).execute()

    # Auto-reject at 5+ flags
    if flag_count >= 5:
        db.table("bases").update({"status": "rejected"}).eq("id", base_id).execute()
        log.info("Base %s auto-rejected with %d flags", base_id, flag_count)

    return {"status": "flagged", "flag_count": flag_count}


@router.get("/{base_id}")
def get_base(base_id: str, db=Depends(get_db)):
    result = db.table("bases_with_owner").select("*").eq("id", base_id).maybe_single().execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Base not found")
    return result.data


@router.get("/{base_id}/history")
def get_base_history(base_id: str, db=Depends(get_db)):
    """Return the last 50 history events for a base, newest first."""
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
