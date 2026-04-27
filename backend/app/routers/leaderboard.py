from __future__ import annotations
import time
from concurrent.futures import ThreadPoolExecutor
from fastapi import APIRouter, Depends, Query
from app.database import get_db
from app.auth import get_current_player
from app.corridor import corridor_multiplier, CORRIDOR_RADIUS_M
from haversine import haversine, Unit

router = APIRouter()

# Server-side cache: avoids repeated BFS + DB round-trips for every viewer.
# Key: "teams:{city_id}" or "players:{city_id}"
_LEADERBOARD_CACHE: dict[str, tuple[dict, float]] = {}
_LEADERBOARD_TTL = 60  # seconds


def _team_base_multipliers(team_id: str, all_bases: list[dict]) -> dict[str, float]:
    """BFS over team bases → {base_id: corridor_multiplier}.
    Isolated bases get 1.0 implicitly (not in the dict)."""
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
    """Individual earning rate: own bases × corridor multiplier.

    Team players score only bases they personally captured, but the multiplier
    for each base is determined by the team-wide corridor (BFS across all team bases).
    This keeps intra-team competition alive while still rewarding geographic coordination.

    Solo players run their own BFS as before.
    """
    if team_id:
        # Team: own captured bases × team corridor multiplier per base
        mults = _team_base_multipliers(team_id, all_bases)
        player_bases = [b for b in all_bases if b.get("captured_by") == player_id]
        return round(sum(mults.get(b["id"], 1.0) for b in player_bases), 1)

    # Solo: BFS on own bases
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
        total += len(component) * corridor_multiplier(len(component))
    return round(total, 1)


@router.get("/teams")
def team_leaderboard(
    city_id: str,
    lat: float = Query(...),
    lon: float = Query(...),
    radius_m: int = Query(5000),
    limit: int = Query(20),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Team leaderboard scoped to 5km district around player. Always includes own team."""
    cache_key = f"teams:{city_id}"
    cached = _LEADERBOARD_CACHE.get(cache_key)
    if cached and time.monotonic() < cached[1]:
        payload = cached[0]
    else:
        # Parallel fetch: rankings RPC + city bases
        with ThreadPoolExecutor(max_workers=2) as ex:
            rpc_future = ex.submit(
                lambda: db.rpc("team_leaderboard_near_point", {
                    "p_lat": lat, "p_lon": lon,
                    "p_radius_m": radius_m, "p_city_id": city_id, "p_limit": limit,
                }).execute()
            )
            bases_future = ex.submit(
                lambda: db.table("bases_with_owner").select(
                    "id, lat, lon, captured_by, team_id, city_id"
                ).eq("city_id", city_id).execute()
            )
            teams = rpc_future.result().data or []
            all_bases = bases_future.result().data or []

        for t in teams:
            mults = _team_base_multipliers(t["id"], all_bases)
            team_bases = [b for b in all_bases if b.get("team_id") == t["id"]]
            t["pts_per_hour"] = round(sum(mults.get(b["id"], 1.0) for b in team_bases), 1)

        payload = {"teams": teams, "district_radius_m": radius_m}
        _LEADERBOARD_CACHE[cache_key] = (payload, time.monotonic() + _LEADERBOARD_TTL)

    # Ensure own team is always present (player-specific, not cached)
    teams = list(payload["teams"])
    own_team_id = player.get("team_id")
    if own_team_id and not any(t["id"] == own_team_id for t in teams):
        own = db.table("team_leaderboard").select("*").eq("id", own_team_id).maybe_single().execute()
        if own.data:
            teams = teams + [{**own.data, "own_team": True}]

    return {"teams": teams, "district_radius_m": payload["district_radius_m"]}


@router.get("/players")
def player_leaderboard(
    city_id: str,
    lat: float = Query(...),
    lon: float = Query(...),
    radius_m: int = Query(5000),
    limit: int = Query(20),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Individual point leaderboard for the city."""
    cache_key = f"players:{city_id}"
    cached = _LEADERBOARD_CACHE.get(cache_key)
    if cached and time.monotonic() < cached[1]:
        payload = cached[0]
    else:
        # Parallel fetch: rankings RPC + city bases
        with ThreadPoolExecutor(max_workers=2) as ex:
            rpc_future = ex.submit(
                lambda: db.rpc("player_leaderboard_near_point", {
                    "p_lat": lat, "p_lon": lon,
                    "p_radius_m": radius_m, "p_city_id": city_id, "p_limit": limit,
                }).execute()
            )
            bases_future = ex.submit(
                lambda: db.table("bases_with_owner").select(
                    "id, lat, lon, captured_by, team_id, city_id"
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

        for p in players_list:
            tid = p.get("team_id")
            if tid:
                mults = team_mults_cache[tid]
                player_bases = [b for b in all_bases if b.get("captured_by") == p["id"]]
                p["pts_per_hour"] = round(sum(mults.get(b["id"], 1.0) for b in player_bases), 1)
            else:
                p["pts_per_hour"] = _pts_per_hour(p["id"], None, all_bases)

        payload = {"players": players_list, "district_radius_m": radius_m}
        _LEADERBOARD_CACHE[cache_key] = (payload, time.monotonic() + _LEADERBOARD_TTL)

    # Ensure own player is always present (player-specific, not cached)
    players_list = list(payload["players"])
    own_id = player["id"]
    if not any(p["id"] == own_id for p in players_list):
        players_list = players_list + [{
            "id": player["id"],
            "username": player.get("username"),
            "season_points": player["season_points"],
            "own_player": True,
        }]

    return {"players": players_list, "district_radius_m": payload["district_radius_m"]}
