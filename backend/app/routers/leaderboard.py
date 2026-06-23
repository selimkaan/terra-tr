from __future__ import annotations
from concurrent.futures import ThreadPoolExecutor
from fastapi import APIRouter, Depends, HTTPException, Query
from app.database import get_db
from app.auth import get_current_player
from app.cache import BoundedTTLCache

router = APIRouter()

# Shared thread pool for parallel DB queries (avoids per-request pool creation overhead).
_EXECUTOR = ThreadPoolExecutor(max_workers=4)
_FUTURE_TIMEOUT = 15  # seconds — prevents permanent thread starvation if Supabase hangs

# Server-side cache keyed by "teams:{scope}:{city_id}" or "teams:global".
# Bounded to 128 entries (covers many city+scope combos).
_LEADERBOARD_CACHE = BoundedTTLCache(max_size=128, ttl=60)

# Cache for own-team/own-player fallback lookups (avoids DB hit on every request).
_OWN_TEAM_CACHE = BoundedTTLCache(max_size=256, ttl=30)

# Separate cache for pts_per_hour (corridor BFS results).  Corridor topology
# only changes on capture/fortify, which is far less frequent than leaderboard
# views — so a 300s TTL avoids redundant O(n²) BFS recomputations.
_PPH_CACHE = BoundedTTLCache(max_size=128, ttl=300)

CITY_RADIUS_M = 100_000  # 100 km — effectively captures all bases in any city


def invalidate_leaderboard_cache(city_id: str) -> None:
    """Drop all cached entries for a city (all scopes). Call after any capture or fortify."""
    _LEADERBOARD_CACHE.invalidate_prefix(f"teams:district:{city_id}")
    _LEADERBOARD_CACHE.invalidate_prefix(f"teams:city:{city_id}")
    _LEADERBOARD_CACHE.invalidate_prefix(f"players:district:{city_id}")
    _LEADERBOARD_CACHE.invalidate_prefix(f"players:city:{city_id}")
    _LEADERBOARD_CACHE.invalidate("teams:global")
    _LEADERBOARD_CACHE.invalidate("players:global")
    _OWN_TEAM_CACHE.clear()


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


# ── pts_per_hour via DB-side corridor BFS ─────────────────────────────────────

def _fetch_team_pts_per_hour(db, city_id: str | None) -> dict[str, float]:
    """Call the DB-side corridor BFS to get pts_per_hour per team.
    Results are cached in _PPH_CACHE (300s) to avoid redundant BFS on every
    leaderboard request.  If city_id is None, uses the global variant."""
    cache_key = f"team_pph:{city_id or 'global'}"
    cached = _PPH_CACHE.get(cache_key)
    if cached is not None:
        return cached
    if city_id:
        rows = db.rpc("compute_team_pts_per_hour", {"p_city_id": city_id}).execute().data or []
    else:
        rows = db.rpc("compute_team_pts_per_hour_global", {}).execute().data or []
    result = {r["r_team_id"]: float(r["r_pts_per_hour"]) for r in rows}
    _PPH_CACHE.set(cache_key, result)
    return result


def _fetch_player_pts_per_hour(db, city_id: str | None) -> dict[str, float]:
    """Call the DB-side corridor BFS to get pts_per_hour per player.
    Results are cached in _PPH_CACHE (300s) to avoid redundant BFS on every
    leaderboard request.  If city_id is None, uses the global variant."""
    cache_key = f"player_pph:{city_id or 'global'}"
    cached = _PPH_CACHE.get(cache_key)
    if cached is not None:
        return cached
    if city_id:
        rows = db.rpc("compute_player_pts_per_hour", {"p_city_id": city_id}).execute().data or []
    else:
        rows = db.rpc("compute_player_pts_per_hour_global", {}).execute().data or []
    result = {r["r_player_id"]: float(r["r_pts_per_hour"]) for r in rows}
    _PPH_CACHE.set(cache_key, result)
    return result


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
    limit = min(limit, 100)
    cache_key = f"teams:{scope}:{city_id}" if scope != "global" else "teams:global"
    payload = _LEADERBOARD_CACHE.get(cache_key)
    if payload is None:
        if scope == "global":
            teams_future = _EXECUTOR.submit(
                lambda: db.rpc("team_leaderboard_global", {"p_limit": limit}).execute()
            )
            pph_future = _EXECUTOR.submit(
                lambda: _fetch_team_pts_per_hour(db, None)
            )
            teams = teams_future.result(timeout=_FUTURE_TIMEOUT).data or []
            pph_map = pph_future.result(timeout=_FUTURE_TIMEOUT)
        else:
            effective_radius = CITY_RADIUS_M if scope == "city" else radius_m
            if lat is None or lon is None:
                raise HTTPException(status_code=400, detail="lat and lon are required for district/city scope")
            effective_lat = lat
            effective_lon = lon
            teams_future = _EXECUTOR.submit(
                lambda: db.rpc("team_leaderboard_near_point", {
                    "p_lat": effective_lat, "p_lon": effective_lon,
                    "p_radius_m": effective_radius, "p_city_id": city_id, "p_limit": limit,
                }).execute()
            )
            pph_future = _EXECUTOR.submit(
                lambda: _fetch_team_pts_per_hour(db, city_id)
            )
            teams = teams_future.result(timeout=_FUTURE_TIMEOUT).data or []
            pph_map = pph_future.result(timeout=_FUTURE_TIMEOUT)

        trophy_counts = _fetch_team_trophy_counts(db, [t["id"] for t in teams])
        for t in teams:
            t["pts_per_hour"] = pph_map.get(t["id"], 0.0)
            t["trophy_count"] = trophy_counts.get(t["id"], 0)

        payload = {"teams": teams, "scope": scope}
        _LEADERBOARD_CACHE.set(cache_key, payload)

    # Always include own team (cached 30s to avoid per-request DB hit)
    teams = list(payload["teams"])
    own_team_id = player.get("team_id")
    if own_team_id and not any(t["id"] == own_team_id for t in teams):
        own_cache_key = f"own_team:{own_team_id}"
        own_data = _OWN_TEAM_CACHE.get(own_cache_key)
        if own_data is None:
            own = db.table("team_leaderboard").select("*").eq("id", own_team_id).maybe_single().execute()
            own_data = own.data
            if own_data is not None:
                _OWN_TEAM_CACHE.set(own_cache_key, own_data)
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
    limit = min(limit, 100)
    cache_key = f"players:{scope}:{city_id}" if scope != "global" else "players:global"
    payload = _LEADERBOARD_CACHE.get(cache_key)
    if payload is None:
        if scope == "global":
            players_future = _EXECUTOR.submit(
                lambda: db.rpc("player_leaderboard_global", {"p_limit": limit}).execute()
            )
            pph_future = _EXECUTOR.submit(
                lambda: _fetch_player_pts_per_hour(db, None)
            )
            players_list = players_future.result(timeout=_FUTURE_TIMEOUT).data or []
            pph_map = pph_future.result(timeout=_FUTURE_TIMEOUT)
        else:
            effective_radius = CITY_RADIUS_M if scope == "city" else radius_m
            if lat is None or lon is None:
                raise HTTPException(status_code=400, detail="lat and lon are required for district/city scope")
            effective_lat = lat
            effective_lon = lon
            players_future = _EXECUTOR.submit(
                lambda: db.rpc("player_leaderboard_near_point", {
                    "p_lat": effective_lat, "p_lon": effective_lon,
                    "p_radius_m": effective_radius, "p_city_id": city_id, "p_limit": limit,
                }).execute()
            )
            pph_future = _EXECUTOR.submit(
                lambda: _fetch_player_pts_per_hour(db, city_id)
            )
            players_list = players_future.result(timeout=_FUTURE_TIMEOUT).data or []
            pph_map = pph_future.result(timeout=_FUTURE_TIMEOUT)

        trophy_counts = _fetch_player_trophy_counts(db, [p["id"] for p in players_list])
        for p in players_list:
            p["pts_per_hour"] = pph_map.get(p["id"], 0.0)
            p["trophy_count"] = trophy_counts.get(p["id"], 0)

        payload = {"players": players_list, "scope": scope}
        _LEADERBOARD_CACHE.set(cache_key, payload)

    # Always include own player (player-specific, not cached)
    players_list = list(payload["players"])
    own_id = player["id"]
    if not any(p["id"] == own_id for p in players_list):
        # Fetch team info if the player is on a team
        team_name, team_color = None, None
        if player.get("team_id"):
            t = db.table("teams").select("name, color").eq("id", player["team_id"]).maybe_single().execute()
            if t.data:
                team_name, team_color = t.data["name"], t.data["color"]
        players_list = players_list + [{
            "id": player["id"],
            "username": player.get("username"),
            "season_points": player.get("season_points", 0),
            "total_points": player.get("total_points", 0),
            "xp": player.get("xp", 0),
            "team_id": player.get("team_id"),
            "team_name": team_name,
            "team_color": team_color,
            "bases_held": 0,
            "pts_per_hour": 0,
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
    limit = min(limit, 100)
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
    limit = min(limit, 100)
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
