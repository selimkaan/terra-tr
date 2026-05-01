from fastapi import APIRouter, Depends, HTTPException
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache

router = APIRouter()

# Each entry: stat key -> minimum value required to earn the title.
# Stat keys must match the `stats` dict assembled in available_titles().
TITLE_THRESHOLDS = {
    "The Fortifier":    {"stat": "fortifications",    "min": 50},
    "The Raider":       {"stat": "all_time_captures", "min": 100},
    "Ghost":            {"stat": "longest_hold_days", "min": 30},
    "Iron Wall":        {"stat": "fortifications",    "min": 200},
    "Conqueror":        {"stat": "all_time_captures", "min": 500},
    "Marathon Runner":  {"stat": "distance_walked_m", "min": 100_000},
    "Ultramarathon":    {"stat": "distance_walked_m", "min": 500_000},
}


@router.get("/available")
def available_titles(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Return all titles and whether the player has earned them."""
    pid = player["id"]

    # Fortification count from base_history
    fort_result = db.table("base_history").select("id", count="exact").eq(
        "player_id", pid
    ).eq("action", "fortified").execute()
    fort_count = fort_result.count or 0

    # Longest consecutive hold in days via dedicated RPC
    hold_result = db.rpc("get_player_longest_hold", {"p_player_id": pid}).execute()
    longest_hold = hold_result.data or 0

    stats = {
        "all_time_captures": player.get("all_time_captures", 0),
        "distance_walked_m": player.get("distance_walked_m", 0),
        "fortifications":    fort_count,
        "longest_hold_days": longest_hold,
    }

    titles = []
    for title, req in TITLE_THRESHOLDS.items():
        current = stats.get(req["stat"], 0)
        titles.append({
            "title":    title,
            "earned":   current >= req["min"],
            "progress": min(current / req["min"], 1.0),
            "current":  current,
            "required": req["min"],
        })

    return {"titles": titles, "current_title": player.get("title")}


@router.post("/equip")
def equip_title(
    body: dict,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Equip an earned title. The title must exist in TITLE_THRESHOLDS."""
    title = body.get("title")
    if not title:
        raise HTTPException(status_code=400, detail="title is required")

    if title not in TITLE_THRESHOLDS:
        raise HTTPException(status_code=400, detail="Unknown title")

    db.table("players").update({
        "title":           title,
        "title_earned_at": "now()",
    }).eq("id", player["id"]).execute()

    invalidate_player_cache(player.get("auth_id"))
    return {"status": "ok", "title": title}
