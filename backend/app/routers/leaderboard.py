from __future__ import annotations
import time
from concurrent.futures import ThreadPoolExecutor
from fastapi import APIRouter, Depends, Query
from app.database import get_db
from app.auth import get_current_player
from app.corridor import corridor_multiplier, CORRIDOR_RADIUS_M
from haversine import haversine, Unit

router = APIRouter()

# Shared thread pool for parallel DB queries (avoids per-request pool creation overhead).
_EXECUTOR = ThreadPoolExecutor(max_workers=2)

# Server-side cache keyed by "teams:{scope}:{city_id}" or "teams:global".
_LEADERBOARD_CACHE: dict[str, tuple[dict, float]] = {}
_LEADERBOARD_TTL = 60  # seconds

# Cache for own-team/own-player fallback lookups (avoids DB hit on every request).
_OWN_TEAM_CACHE: dict[str, tuple[dict | None, float]] = {}
_OWN_TEAM_TTL = 30  # seconds

CITY_RADIUS_M = 100_000  # 100 km — effectively captures all bases in any city


def invalidate_leaderboard_cache(city_id: str) -> None:
    """Drop all cached entries for a city (all scopes). Call after any capture or fortify."""
    keys_to_drop = [k for k in _LEADERBOARD_CACHE if city_id in k or k.endswith(":global")]
    for k in keys_to_drop:
        _LEADERBOARD_CACHE.pop(k, None)
    _OWN_TEAM_CACHE.clear()


# ── Corridor / pts-per-hour helpers ──────────────────────────────────────────

def _team_base_multipliers(team_id: str, all_bases: list[dict]) -> dict[str, float]:
    team_bases = [b for b in all_bases if b.get("team_id") == team_id]
    visited: set[str] = set()
    result: dict[str, float] = {}
    for base in team_bases:
        if base["id"] in visited:
            continue
        component = [base]
        visited.add(base["id"])
        queue = [base]
        while queue:
            cur = queue.pop(0)
            for other in team_bases:
                if other["id"] not in visited:
                    dist = haversine((cur["lat"], cur["lon"]), (other["lat"], other["lon"]), unit=Unit.METERS)
                    if dist <= CORRIDOR_RADIUS_M:
                        visited.add(other["id"])
                        component.append(other)
                        queue.append(other)
        mult = corridor_multiplier(len(component))
        if mult > 1.0:
            for b in component:
                result[b["id"]] = mult
    return result


def _pts_per_hour(player_id: str, team_id: str | None, all_bases: list[dict]) -> float:
    if team_id:
        mults = _team_base_multipliers(team_id, all_bases)
        player_bases = [b for b in all_bases if b.get("captured_by") == player_id]
        return round(sum(mults.get(b["id"], 1.0) * 2 + b.get("consecutive_days", 0) for b in player_bases), 1)
    owned = [b for b in all_bases if b.get("captured_by") == player_id]
    if not owned:
        return 0.0
    visited: set[str] = set()
    total = 0.0
    for base in owned:
        if base["id"] in visited:
            continue
        component = [base]
        visited.add(base["id"])
        queue = [base]
        while queue:
            cur = queue.pop(0)
            for other in owned:
                if other["id"] not in visited:
                    dist = haversine((cur["lat"], cur["lon"]), (other["lat"], other["lon"]), unit=Unit.METERS)
                    if dist <= CORRIDOR_RADIUS_M:
                        visited.add(other["id"])
                        component.append(other)
                        queue.append(other)
        mult = corridor_multiplier(len(component))
        total += sum(mult * 2 + b.get("consecutive_days", 0) for b in component)
    return round(total, 1)


# ── Trophy count helpers ──────────────────────────────────────────────────────

def _fetch_team_trophy_counts(db, team_ids: list[str]) -> dict[str, int]:
    if not team_ids:
        return {}
    rows = (
        db.table("trophies")
        .select("team_id")
        .eq("type", "district_champions")
        .in_("team_id", team_ids)
        .execute()
        .data or []
    )
    counts: dict[str, int] = {}
    for r in rows:
        tid = r["team_id"]
        counts[tid] = counts.get(tid, 0) + 1
    return counts


def _fetch_player_trophy_counts(db, player_ids: list[str]) -> dict[str, int]:
    if not player_ids:
        return {}
    rows = (
        db.table("trophies")
        .select("player_id")
        .eq("type", "most_efficient")
        .in_("player_id", player_ids)
        .execute()
        .data or []
    )
    counts: dict[str, int] = {}
    for r in rows:
        pid = r["player_id"]
        counts[pid] = counts.get(pid, 0) + 1
    return counts


# ── Seasonal leaderboard endpoints ───────────────────────────────────────────

@router.get("/teams")
def team_leaderboard(
    city_id: str,
    scope: str = Query("district"),   # district | city | global
    lat: float = Query(None),
    lon: float = Query(None),
    radius_m: int = Query(5000),
    limit: int = Query(20),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Team leaderboard. scope=district uses GPS radius; city=city-wide; global=all cities."""
    cache_key = f"teams:{scope}:{city_id}" if scope != "global" else "teams:global"
    cached = _LEADERBOARD_CACHE.get(cache_key)
    if cached and time.monotonic() < cached[1]:
        payload = cached[0]
    else:
        if scope == "global":
            teams = db.rpc("team_leaderboard_global", {"p_limit": limit}).execute().data or []
            all_bases = db.table("bases_with_owner").select(
                "id, lat, lon, captured_by, team_id, city_id, consecutive_days"
            ).execute().data or []
        else:
            effective_radius = CITY_RADIUS_M if scope == "city" else radius_m
            effective_lat = lat or 0.0
            effective_lon = lon or 0.0
            rpc_future = _EXECUTOR.submit(
                lambda: db.rpc("team_leaderboard_near_point", {
                    "p_lat": effective_lat, "p_lon": effective_lon,
                    "p_radius_m": effective_radius, "p_city_id": city_id, "p_limit": limit,
                }).execute()
            )
            bases_future = _EXECUTOR.submit(
                lambda: db.table("bases_with_owner").select(
                    "id, lat, lon, captured_by, team_id, city_id, consecutive_days"
                ).eq("city_id", city_id).execute()
            )
            teams = rpc_future.result().data or []
            all_bases = bases_future.result().data or []

        trophy_counts = _fetch_team_trophy_counts(db, [t["id"] for t in teams])
        for t in teams:
            mults = _team_base_multipliers(t["id"], all_bases)
            team_bases = [b for b in all_bases if b.get("team_id") == t["id"]]
            t["pts_per_hour"] = round(sum(mults.get(b["id"], 1.0) * 2 + b.get("consecutive_days", 0) for b in team_bases), 1)
            t["trophy_count"] = trophy_counts.get(t["id"], 0)

        payload = {"teams": teams, "scope": scope}
        _LEADERBOARD_CACHE[cache_key] = (payload, time.monotonic() + _LEADERBOARD_TTL)

    # Always include own team (cached 30s to avoid per-request DB hit)
    teams = list(payload["teams"])
    own_team_id = player.get("team_id")
    if own_team_id and not any(t["id"] == own_team_id for t in teams):
        own_cache_key = f"own_team:{own_team_id}"
        own_cached = _OWN_TEAM_CACHE.get(own_cache_key)
        if own_cached and time.monotonic() < own_cached[1]:
            own_data = own_cached[0]
        else:
            own = db.table("team_leaderboard").select("*").eq("id", own_team_id).maybe_single().execute()
            own_data = own.data
            _OWN_TEAM_CACHE[own_cache_key] = (own_data, time.monotonic() + _OWN_TEAM_TTL)
        if own_data:
            teams = teams + [{**own_data, "own_team": True, "trophy_count": 0, "pts_per_hour": 0}]

    return {"teams": teams, "scope": payload["scope"]}


@router.get("/players")
def player_leaderboard(
    city_id: str,
    scope: str = Query("district"),   # district | city | global
    lat: float = Query(None),
    lon: float = Query(None),
    radius_m: int = Query(5000),
    limit: int = Query(20),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Player leaderboard. scope=district uses GPS radius; city=city-wide; global=all cities."""
    cache_key = f"players:{scope}:{city_id}" if scope != "global" else "players:global"
    cached = _LEADERBOARD_CACHE.get(cache_key)
    if cached and time.monotonic() < cached[1]:
        payload = cached[0]
    else:
        if scope == "global":
            players_list = db.rpc("player_leaderboard_global", {"p_limit": limit}).execute().data or []
            all_bases = db.table("bases_with_owner").select(
                "id, lat, lon, captured_by, team_id, city_id, consecutive_days"
            ).execute().data or []
        else:
            effective_radius = CITY_RADIUS_M if scope == "city" else radius_m
            effective_lat = lat or 0.0
            effective_lon = lon or 0.0
            rpc_future = _EXECUTOR.submit(
                lambda: db.rpc("player_leaderboard_near_point", {
                    "p_lat": effective_lat, "p_lon": effective_lon,
                    "p_radius_m": effective_radius, "p_city_id": city_id, "p_limit": limit,
                }).execute()
            )
            bases_future = _EXECUTOR.submit(
                lambda: db.table("bases_with_owner").select(
                    "id, lat, lon, captured_by, team_id, city_id, consecutive_days"
                ).eq("city_id", city_id).execute()
            )
            players_list = rpc_future.result().data or []
            all_bases = bases_future.result().data or []

        # Pre-compute corridor multipliers once per unique team
        team_mults_cache: dict[str, dict[str, float]] = {}
        for p in players_list:
            tid = p.get("team_id")
            if tid and tid not in team_mults_cache:
                team_mults_cache[tid] = _team_base_multipliers(tid, all_bases)

        trophy_counts = _fetch_player_trophy_counts(db, [p["id"] for p in players_list])
        for p in players_list:
            tid = p.get("team_id")
            if tid:
                mults = team_mults_cache[tid]
                player_bases = [b for b in all_bases if b.get("captured_by") == p["id"]]
                p["pts_per_hour"] = round(sum(mults.get(b["id"], 1.0) * 2 + b.get("consecutive_days", 0) for b in player_bases), 1)
            else:
                p["pts_per_hour"] = _pts_per_hour(p["id"], None, all_bases)
            p["trophy_count"] = trophy_counts.get(p["id"], 0)

        payload = {"players": players_list, "scope": scope}
        _LEADERBOARD_CACHE[cache_key] = (payload, time.monotonic() + _LEADERBOARD_TTL)

    # Always include own player (player-specific, not cached)
    players_list = list(payload["players"])
    own_id = player["id"]
    if not any(p["id"] == own_id for p in players_list):
        players_list = players_list + [{
            "id": player["id"],
            "username": player.get("username"),
            "season_points": player["season_points"],
            "trophy_count": 0,
            "own_player": True,
        }]

    return {"players": players_list, "scope": payload["scope"]}


# ── Legacy leaderboard endpoints ──────────────────────────────────────────────

@router.get("/legacy/teams")
def legacy_team_leaderboard(
    scope: str = Query("global"),     # city | global
    city_id: str = Query(None),
    limit: int = Query(50),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Team legacy standings.
    global scope → ranked by global_champions trophy count.
    city scope   → ranked by district_champions trophy count, filtered to city.
    """
    trophy_col = "district_trophy_count" if scope == "city" else "global_trophy_count"
    q = db.table("legacy_team_standings").select("*").order(trophy_col, desc=True).limit(limit)
    if scope == "city" and city_id:
        q = q.eq("city_id", city_id)
    rows = q.execute().data or []
    # Normalise to a single trophy_count field for the frontend
    normalized = [
        {**r, "trophy_count": r.get(trophy_col, 0)}
        for r in rows
    ]
    return {"teams": normalized, "scope": scope}


@router.get("/legacy/players")
def legacy_player_leaderboard(
    scope: str = Query("global"),     # city | global
    city_id: str = Query(None),
    limit: int = Query(50),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Global/city player legacy standings ranked by most_efficient trophy count."""
    q = db.table("legacy_player_standings").select("*").order("trophy_count", desc=True).limit(limit)
    if scope == "city" and city_id:
        q = q.eq("city_id", city_id)
    rows = q.execute().data or []

    ranked = [r for r in rows if r["trophy_count"] > 0]
    own_id = player["id"]
    if not any(r["id"] == own_id for r in ranked):
        own_row = next((r for r in rows if r["id"] == own_id), None)
        if own_row:
            ranked = ranked + [{**own_row, "own_player": True}]

    return {"players": ranked, "scope": scope}
