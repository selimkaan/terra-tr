"""
Sticker achievement system — tracks and awards visual reward stickers.
"""
import logging
from fastapi import APIRouter, Depends
from app.database import get_db
from app.auth import get_current_player

log = logging.getLogger("terra")
router = APIRouter()

# ── Sticker definitions (matches design/asset-spec-stickers.md) ──────────────

STICKER_CATALOG = [
    # Capture milestones
    {"id": "s01", "name": "First Blood",      "tier": "bronze",  "category": "capture",   "required": 1,   "stat": "captures"},
    {"id": "s02", "name": "Five-a-Day",       "tier": "bronze",  "category": "capture",   "required": 5,   "stat": "captures"},
    {"id": "s03", "name": "Double Digits",     "tier": "silver",  "category": "capture",   "required": 10,  "stat": "captures"},
    {"id": "s04", "name": "Quarter Century",   "tier": "silver",  "category": "capture",   "required": 25,  "stat": "captures"},
    {"id": "s05", "name": "Half Century",      "tier": "gold",    "category": "capture",   "required": 50,  "stat": "captures"},
    {"id": "s06", "name": "Centurion",         "tier": "gold",    "category": "capture",   "required": 100, "stat": "captures"},
    {"id": "s07", "name": "Five Hundred Club", "tier": "emerald", "category": "capture",   "required": 500, "stat": "captures"},
    # Walking milestones
    {"id": "s08", "name": "First Steps",       "tier": "bronze",  "category": "walking",   "required": 1,   "stat": "distance_km"},
    {"id": "s09", "name": "5K Runner",         "tier": "bronze",  "category": "walking",   "required": 5,   "stat": "distance_km"},
    {"id": "s10", "name": "Ten Klicks",        "tier": "silver",  "category": "walking",   "required": 10,  "stat": "distance_km"},
    {"id": "s11", "name": "Marathon",           "tier": "gold",    "category": "walking",   "required": 42,  "stat": "distance_km"},
    {"id": "s12", "name": "Century Walk",      "tier": "emerald", "category": "walking",   "required": 100, "stat": "distance_km"},
    # Defense
    {"id": "s13", "name": "Fortifier",         "tier": "bronze",  "category": "defense",   "required": 1,   "stat": "fortifications"},
    {"id": "s14", "name": "Iron Curtain",      "tier": "silver",  "category": "defense",   "required": 10,  "stat": "fortifications"},
    {"id": "s15", "name": "Stronghold Builder","tier": "gold",    "category": "defense",   "required": 7,   "stat": "max_streak"},
    {"id": "s16", "name": "The Wall",          "tier": "emerald", "category": "defense",   "required": 30,  "stat": "max_streak"},
    # Social
    {"id": "s17", "name": "Team Player",       "tier": "bronze",  "category": "social",    "required": 1,   "stat": "in_team"},
    {"id": "s19", "name": "Full Squad",        "tier": "gold",    "category": "social",    "required": 5,   "stat": "team_size"},
    {"id": "s20", "name": "Social Butterfly",  "tier": "silver",  "category": "social",    "required": 5,   "stat": "friends"},
    # Territory
    {"id": "s24", "name": "Revenge",           "tier": "silver",  "category": "territory", "required": 1,   "stat": "revenges"},
    {"id": "s27", "name": "King of the Hill",  "tier": "emerald", "category": "territory", "required": 1,   "stat": "koth_captures"},
    # Competition
    {"id": "s29", "name": "District Champion", "tier": "gold",    "category": "season",    "required": 1,   "stat": "trophies"},
    {"id": "s31", "name": "Battle Victor",     "tier": "gold",    "category": "season",    "required": 1,   "stat": "battle_wins"},
    {"id": "s32", "name": "Undefeated",        "tier": "prismatic","category": "season",   "required": 10,  "stat": "battle_wins_no_loss"},
    # Visits
    {"id": "s33", "name": "Tourist",           "tier": "bronze",  "category": "explore",   "required": 1,   "stat": "visits"},
    {"id": "s34", "name": "Regular",           "tier": "silver",  "category": "explore",   "required": 10,  "stat": "visits"},
    # Premium
    {"id": "s37", "name": "Premium Explorer",  "tier": "gold",    "category": "premium",   "required": 1,   "stat": "is_premium"},
]

STICKER_MAP = {s["id"]: s for s in STICKER_CATALOG}


@router.get("")
def list_stickers(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """List all stickers with earned status and progress for the current player."""
    earned_result = db.table("player_stickers").select(
        "sticker_id, earned_at"
    ).eq("player_id", player["id"]).execute()

    earned_map = {
        row["sticker_id"]: row["earned_at"]
        for row in (earned_result.data or [])
    }

    stickers = []
    for s in STICKER_CATALOG:
        stickers.append({
            "id": s["id"],
            "name": s["name"],
            "tier": s["tier"],
            "category": s["category"],
            "required": s["required"],
            "earned": s["id"] in earned_map,
            "earned_at": earned_map.get(s["id"]),
        })

    return {"stickers": stickers, "earned_count": len(earned_map)}


@router.post("/check")
def check_stickers(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Evaluate and award any newly earned stickers. Returns list of new sticker IDs."""
    result = db.rpc("check_and_award_stickers", {
        "p_player_id": player["id"],
    }).execute()

    new_ids = result.data or []
    new_stickers = [STICKER_MAP[sid] for sid in new_ids if sid in STICKER_MAP]

    if new_stickers:
        log.info(
            "Player %s earned %d new sticker(s): %s",
            player["id"],
            len(new_stickers),
            ", ".join(s["name"] for s in new_stickers),
        )

    return {"new_stickers": new_stickers}
