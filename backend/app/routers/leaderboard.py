from fastapi import APIRouter, Depends, Query
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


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
    result = db.rpc("team_leaderboard_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
        "p_limit": limit,
    }).execute()

    teams = result.data or []

    # Ensure own team is always included
    own_team_id = player.get("team_id")
    if own_team_id and not any(t["id"] == own_team_id for t in teams):
        own = db.table("team_leaderboard").select("*").eq("id", own_team_id).maybe_single().execute()
        if own.data:
            teams.append({**own.data, "own_team": True})

    return {"teams": teams, "district_radius_m": radius_m}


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
    """Individual point leaderboard for the 5km district."""
    result = db.rpc("player_leaderboard_near_point", {
        "p_lat": lat,
        "p_lon": lon,
        "p_radius_m": radius_m,
        "p_city_id": city_id,
        "p_limit": limit,
    }).execute()

    players = result.data or []

    own_id = player["id"]
    if not any(p["id"] == own_id for p in players):
        players.append({
            "id": player["id"],
            "username": player.get("username"),
            "season_points": player["season_points"],
            "own_player": True,
        })

    return {"players": players, "district_radius_m": radius_m}
