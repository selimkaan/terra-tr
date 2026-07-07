import logging
import re
from datetime import date
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, field_validator
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache
from app.cache import BoundedTTLCache
from app.validation import validate_lat_lon
from app.region_gen import geohash_encode, generate_area

log = logging.getLogger("terra")
router = APIRouter()

# 30-second server-side cache for bases_near_point results.
# Key: "{lat_grid}:{lon_grid}:{radius}" where lat/lon are rounded to 3dp (~100m grid).
# Empty results are never cached — during region generation a cached [] would
# hide freshly generated bases for the TTL window.
_BASES_CACHE = BoundedTTLCache(max_size=512, ttl=30)


def _grid_key(lat: float, lon: float, radius_m: int) -> str:
    return f"{round(lat, 3)}:{round(lon, 3)}:{radius_m}"


def invalidate_bases_cache(city_id: str = "") -> None:
    """Drop all cached base results. Called after any capture, fortify, or generation."""
    _BASES_CACHE.clear()


def _mask_owner_usernames(rows: list) -> list:
    """Privacy (locked design: enemies anonymous outside active captures).

    The map list is an enumeration vector — exposing every holder's username
    lets anyone map who owns what and when they're away. Clients show team
    name/color, 'you' (matched by captured_by id), or 'a rival player'.
    """
    for r in rows:
        if isinstance(r, dict) and r.get("captured_by_username") is not None:
            r["captured_by_username"] = None
    return rows


def _bases_near_point_global(lat: float, lon: float, radius_m: int, db) -> list:
    """Load bases near a GPS point using the global (city-independent) RPC."""
    key = _grid_key(lat, lon, radius_m)
    cached = _BASES_CACHE.get(key)
    if cached is not None:
        return cached
    result = db.rpc("bases_near_point_global", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
    }).execute()
    data = _mask_owner_usernames(result.data or [])
    if data:
        _BASES_CACHE.set(key, data)
    return data


def _bases_near_point_legacy(city_id: str, lat: float, lon: float, radius_m: int, db) -> list:
    """Legacy city-scoped base loading (backward compat)."""
    key = f"{city_id}:{_grid_key(lat, lon, radius_m)}"
    cached = _BASES_CACHE.get(key)
    if cached is not None:
        return cached
    result = db.rpc("bases_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
    }).execute()
    data = _mask_owner_usernames(result.data or [])
    if data:
        _BASES_CACHE.set(key, data)
    return data


def _check_and_trigger_generation(lat: float, lon: float, db, background: BackgroundTasks) -> bool:
    """Trigger in-process base generation for the player's cell if needed.

    Returns True when generation is running (whether this request started it or
    a previous one did), so the client can show a "discovering bases" state and
    keep polling. Exactly one worker runs per cell thanks to the SQL claim.
    """
    gh = geohash_encode(lat, lon, 4)
    try:
        needs = db.rpc("region_needs_generation", {"p_geohash": gh}).execute()
        if needs.data:
            background.add_task(generate_area, db, lat, lon, invalidate_bases_cache)
            log.info("Scheduled region generation for geohash %s", gh)
            return True
        # Not "needed" can still mean "in flight" — surface that to the client.
        pending = db.rpc("region_is_generating", {"p_geohash": gh}).execute()
        return bool(pending.data)
    except Exception:
        # Migration 066 not applied yet or transient DB error — never block base listing.
        log.exception("Region generation check failed for %s", gh)
        return False


@router.get("")
def list_bases(
    background: BackgroundTasks,
    lat: float = Query(..., description="Player latitude"),
    lon: float = Query(..., description="Player longitude"),
    city_id: str = Query(None, description="City ID (optional, for backward compat)"),
    radius_m: int = Query(5000, description="Search radius in meters"),
    _player: dict = Depends(get_current_player),  # require auth — was open to anon scraping + region-gen abuse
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

    # Check if region needs generation (runs in background after the response)
    generating = _check_and_trigger_generation(lat, lon, db, background)

    if city_id:
        bases = _bases_near_point_legacy(city_id, lat, lon, radius_m, db)
        if not bases:
            bases = _bases_near_point_global(lat, lon, radius_m, db)
    else:
        bases = _bases_near_point_global(lat, lon, radius_m, db)

    return {"bases": bases, "generating": generating}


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

    # Count flags and update base_ownership. Only count flags from ESTABLISHED
    # accounts (username set) so a griefer can't spin up anonymous accounts to
    # auto-reject a base. Anonymous flags are still recorded for admin review
    # but don't count toward the auto-hide/reject thresholds.
    flagger_ids = [
        r["player_id"] for r in (
            db.table("base_flags").select("player_id")
            .eq("base_id", base_id).eq("reviewed", False).execute().data or []
        )
    ]
    established = 0
    if flagger_ids:
        established = (
            db.table("players").select("id", count="exact")
            .in_("id", flagger_ids).not_.is_("username", "null").execute().count or 0
        )
    flag_count = established

    db.table("base_ownership").update(
        {"flag_count": flag_count}
    ).eq("base_id", base_id).execute()

    # Auto-reject only at 8+ distinct established-account flags (was 5, and used
    # to count anonymous accounts). Real bad bases still get many genuine reports;
    # a lone griefer can't reach the threshold.
    if flag_count >= 8:
        db.table("bases").update({"status": "rejected"}).eq("id", base_id).execute()
        log.info("Base %s auto-rejected with %d established flags", base_id, flag_count)

    return {"status": "flagged", "flag_count": flag_count}


@router.get("/{base_id}")
def get_base(
    base_id: str,
    _player: dict = Depends(get_current_player),  # require auth
    db=Depends(get_db),
):
    result = db.table("bases_with_owner").select("*").eq("id", base_id).maybe_single().execute()
    if not result.data:
        raise HTTPException(status_code=404, detail="Base not found")
    return _mask_owner_usernames([result.data])[0]


@router.get("/{base_id}/history")
def get_base_history(
    base_id: str,
    player: dict = Depends(get_current_player),  # require auth (was open)
    db=Depends(get_db),
):
    """Return the last 50 history events for a base, newest first.

    Enemy usernames are masked (privacy model: enemies anonymous) — the client
    shows the team context instead. The requesting player still sees their own
    name and their teammates' via the team_id the client already has.
    """
    result = db.table("base_history").select(
        "*, players(username), teams(name, color)"
    ).eq("base_id", base_id).order("created_at", desc=True).limit(50).execute()
    rows = result.data or []
    my_id = player["id"]
    my_team = player.get("team_id")
    for r in rows:
        # Reveal only self and teammates; everyone else is anonymized.
        is_self_or_teammate = r.get("player_id") == my_id or (
            my_team is not None and r.get("team_id") == my_team
        )
        if not is_self_or_teammate:
            r["players"] = None
    return {"history": rows}


class SetBaseNameRequest(BaseModel):
    custom_name: str

    @field_validator("custom_name")
    @classmethod
    def validate_length(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("custom_name cannot be empty")
        # Same allowlist as usernames — this name is shown to all nearby players,
        # so no markup, control chars, or unicode/emoji flooding.
        if not re.fullmatch(r"[A-Za-z0-9 _\-]{1,30}", v):
            raise ValueError("custom_name may only contain letters, numbers, spaces, underscore, dash (max 30)")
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
