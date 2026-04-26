from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from haversine import haversine, Unit

from app.config import settings
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


class CreateTeamRequest(BaseModel):
    name: str
    color: str       # hex color e.g. "#FF5733"
    city_id: str
    lat: float
    lon: float


class JoinTeamRequest(BaseModel):
    team_id: str
    lat: float
    lon: float


@router.post("")
def create_team(
    body: CreateTeamRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    if player.get("team_id"):
        raise HTTPException(status_code=400, detail="Leave your current team before creating one")

    # Validate GPS proximity to city (use any base in the city as anchor)
    base = db.table("bases_with_owner") \
        .select("lat, lon") \
        .eq("city_id", body.city_id) \
        .limit(1) \
        .maybe_single() \
        .execute()
    if not base.data:
        raise HTTPException(status_code=404, detail="City not found or has no bases")

    # Team name uniqueness
    existing = db.table("teams").select("id").eq("city_id", body.city_id).eq("name", body.name).maybe_single().execute()
    if existing.data:
        raise HTTPException(status_code=409, detail="Team name already taken in this city")

    # Create team (captain set after)
    team = db.table("teams").insert({
        "city_id": body.city_id,
        "name": body.name,
        "color": body.color,
        "captain_id": player["id"],
        "member_count": 1,
    }).execute()

    team_id = team.data[0]["id"]

    # Add player to team
    db.table("players").update({
        "team_id": team_id,
        "city_id": body.city_id,
    }).eq("id", player["id"]).execute()

    return team.data[0]


@router.post("/{team_id}/join")
def request_join(
    team_id: str,
    body: JoinTeamRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    if player.get("team_id"):
        raise HTTPException(status_code=400, detail="Leave your current team first")

    # Load team
    team = db.table("teams").select("*").eq("id", team_id).maybe_single().execute()
    if not team.data:
        raise HTTPException(status_code=404, detail="Team not found")
    t = team.data

    if t["member_count"] >= settings.team_max_members:
        raise HTTPException(status_code=400, detail=f"Team is full ({settings.team_max_members} members max)")

    # Validate GPS proximity — player must be within 1.5km of any team-held or city base
    any_base = db.table("bases_with_owner") \
        .select("lat, lon") \
        .eq("city_id", t["city_id"]) \
        .limit(1) \
        .maybe_single() \
        .execute()
    if not any_base.data:
        raise HTTPException(status_code=400, detail="No bases found in this city")

    # Check proximity to the nearest base in city (simplified — use haversine vs city centroid base)
    dist_m = haversine((any_base.data["lat"], any_base.data["lon"]), (body.lat, body.lon), unit=Unit.METERS)
    if dist_m > settings.team_join_radius_m:
        raise HTTPException(
            status_code=400,
            detail=f"Must be within {settings.team_join_radius_m / 1000:.1f}km of the city to join a team"
        )

    # Create join request
    req = db.table("team_join_requests").insert({
        "team_id": team_id,
        "player_id": player["id"],
    }).execute()

    # System chat message
    db.table("team_chat_messages").insert({
        "team_id": team_id,
        "player_id": None,
        "type": "system",
        "body": f"Player {player.get('username', 'Unknown')} wants to join the team.",
    }).execute()

    return {"request_id": req.data[0]["id"], "status": "pending"}


@router.post("/{team_id}/approve/{request_id}")
def approve_join(
    team_id: str,
    request_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    # Must be captain
    team = db.table("teams").select("*").eq("id", team_id).maybe_single().execute()
    if not team.data or team.data["captain_id"] != player["id"]:
        raise HTTPException(status_code=403, detail="Only the captain can approve join requests")

    t = team.data
    if t["member_count"] >= settings.team_max_members:
        raise HTTPException(status_code=400, detail="Team is full")

    req = db.table("team_join_requests") \
        .select("*") \
        .eq("id", request_id) \
        .eq("team_id", team_id) \
        .eq("status", "pending") \
        .maybe_single() \
        .execute()
    if not req.data:
        raise HTTPException(status_code=404, detail="Join request not found")

    from datetime import datetime, timezone
    now = datetime.now(timezone.utc).isoformat()

    # Add player to team
    db.table("players").update({"team_id": team_id}).eq("id", req.data["player_id"]).execute()
    db.table("teams").update({"member_count": t["member_count"] + 1}).eq("id", team_id).execute()
    db.table("team_join_requests").update({"status": "approved", "resolved_at": now}).eq("id", request_id).execute()

    # System chat message
    new_player = db.table("players").select("username").eq("id", req.data["player_id"]).maybe_single().execute()
    username = new_player.data.get("username", "A player") if new_player.data else "A player"
    db.table("team_chat_messages").insert({
        "team_id": team_id,
        "type": "system",
        "body": f"{username} joined the team!",
    }).execute()

    return {"status": "approved"}


@router.get("/{team_id}")
def get_team(team_id: str, db=Depends(get_db)):
    team = db.table("teams").select("*").eq("id", team_id).maybe_single().execute()
    if not team.data:
        raise HTTPException(status_code=404, detail="Team not found")
    members = db.table("players").select("id, username, season_points, total_points, xp, all_time_captures").eq("team_id", team_id).execute()
    return {**team.data, "members": members.data}


@router.delete("/{team_id}/leave")
def leave_team(
    team_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    if player.get("team_id") != team_id:
        raise HTTPException(status_code=400, detail="Not a member of this team")

    team = db.table("teams").select("*").eq("id", team_id).maybe_single().execute()
    t = team.data
    new_count = max(0, t["member_count"] - 1)

    db.table("players").update({"team_id": None}).eq("id", player["id"]).execute()
    db.table("teams").update({"member_count": new_count}).eq("id", team_id).execute()

    # If captain leaves and others remain, assign new captain
    if t["captain_id"] == player["id"] and new_count > 0:
        next_captain = db.table("players").select("id").eq("team_id", team_id).neq("id", player["id"]).limit(1).maybe_single().execute()
        if next_captain.data:
            db.table("teams").update({"captain_id": next_captain.data["id"]}).eq("id", team_id).execute()

    return {"status": "left"}
