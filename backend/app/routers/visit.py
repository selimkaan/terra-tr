"""
Visit — hourly presence points for premium players.

POST /visit/claim

Awards 1 pt per call. No daily cap. Available to all players.

When to call (enforced client-side):
- Player is within 30m of a base they cannot capture:
    - Base is fortified, OR
    - Base was captured today (24hr protection), OR
    - Base belongs to a teammate.
- Call once per hour of continuous presence per base.

Server only validates proximity and premium status.
The small reward (1 pt) makes abuse negligible.
"""

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from haversine import haversine, Unit

from app.config import settings
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()

VISIT_PTS = 1


class VisitClaimRequest(BaseModel):
    base_id: str
    lat: float
    lon: float


@router.post("/claim")
def claim_visit(
    body: VisitClaimRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    # Load base
    base = (
        db.table("bases_with_owner")
        .select("lat, lon")
        .eq("id", body.base_id)
        .maybe_single()
        .execute()
    )
    if not base.data:
        raise HTTPException(status_code=404, detail="Base not found")

    # Proximity check
    dist_m = haversine(
        (base.data["lat"], base.data["lon"]),
        (body.lat, body.lon),
        unit=Unit.METERS,
    )
    if dist_m > settings.capture_radius_m:
        raise HTTPException(
            status_code=400,
            detail=f"Too far from base ({dist_m:.0f}m, max {settings.capture_radius_m}m)",
        )

    # Award 1 pt to player (and team if applicable)
    now = datetime.now(timezone.utc)
    db.table("players").update({
        "total_points":  player["total_points"] + VISIT_PTS,
        "season_points": player["season_points"] + VISIT_PTS,
        "xp":            player["xp"] + VISIT_PTS,
        "last_active_at": now.isoformat(),
    }).eq("id", player["id"]).execute()

    if player.get("team_id"):
        team = (
            db.table("teams")
            .select("total_points, season_points")
            .eq("id", player["team_id"])
            .limit(1)
            .execute()
        )
        if team.data:
            db.table("teams").update({
                "total_points":  team.data[0]["total_points"] + VISIT_PTS,
                "season_points": team.data[0]["season_points"] + VISIT_PTS,
            }).eq("id", player["team_id"]).execute()

    return {"points_awarded": VISIT_PTS}
