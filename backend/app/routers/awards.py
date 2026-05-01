from fastapi import APIRouter, Depends, Query
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


@router.get("")
def get_season_awards(
    season_id: str = Query(None, description="Season ID (default: current season)"),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Get awards for a season. Defaults to the current active season."""
    if not season_id:
        season = db.table("seasons").select("id").eq(
            "city_id", player["city_id"]
        ).is_("ended_at", "null").order("season_num", desc=True).limit(1).maybe_single().execute()
        if not season.data:
            return {"awards": [], "season_id": None}
        season_id = season.data["id"]

    result = db.table("season_awards").select(
        "*, players(username, color), teams(name, color)"
    ).eq("season_id", season_id).execute()

    return {"awards": result.data or [], "season_id": season_id}


@router.get("/history")
def get_awards_history(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Get all awards won by this player across all seasons."""
    result = db.table("season_awards").select(
        "*, seasons(season_num, started_at, ended_at)"
    ).eq("player_id", player["id"]).order("created_at", desc=True).execute()
    return {"awards": result.data or []}
