from datetime import datetime, timezone
import re
import secrets
import string

from fastapi import APIRouter, Depends, HTTPException
from haversine import haversine, Unit
from pydantic import BaseModel, field_validator

from postgrest.exceptions import APIError

from app.config import settings
from app.database import get_db
from app.auth import get_current_player, invalidate_player_cache
from app.validation import validate_lat_lon


def _generate_join_code(db) -> str:
    """Generate a unique 6-char uppercase alphanumeric join code."""
    chars = string.ascii_uppercase + string.digits
    for _ in range(20):  # retry up to 20 times on collision
        code = "".join(secrets.choice(chars) for _ in range(6))
        existing = db.table("teams").select("id").eq("join_code", code).maybe_single().execute()
        if not existing.data:
            return code
    raise HTTPException(status_code=500, detail="Could not generate unique join code — please retry")

router = APIRouter()


class CreateTeamRequest(BaseModel):
    name: str
    color: str       # hex color e.g. "#FF5733"
    city_id: str

    @field_validator("name")
    @classmethod
    def validate_name(cls, v):
        v = v.strip()
        if not v or len(v) > 30:
            raise ValueError("team name must be 1–30 characters")
        return v

    @field_validator("color")
    @classmethod
    def validate_color(cls, v):
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", v):
            raise ValueError("color must be a 6-digit hex code like #FF5733")
        return v


class JoinTeamRequest(BaseModel):
    team_id: str
    lat: float
    lon: float

    @field_validator("lat", "lon", mode="before")
    @classmethod
    def check_coords(cls, v):
        return v  # validation done in endpoint


@router.post("")
def create_team(
    body: CreateTeamRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    if player.get("team_id"):
        raise HTTPException(status_code=400, detail="Leave your current team before creating one")

    # Validate city exists
    city_check = db.table("cities").select("id").eq("id", body.city_id).maybe_single().execute()
    if not city_check.data:
        raise HTTPException(status_code=404, detail="City not found")

    # Team name uniqueness (pre-check + constraint catch for concurrent requests)
    existing = db.table("teams").select("id").eq("city_id", body.city_id).eq("name", body.name).maybe_single().execute()
    if existing.data:
        raise HTTPException(status_code=409, detail="Team name already taken in this city")

    # Create team
    join_code = _generate_join_code(db)
    try:
        team = db.table("teams").insert({
            "city_id": body.city_id,
            "name": body.name,
            "color": body.color,
            "captain_id": player["id"],
            "member_count": 1,
            "join_code": join_code,
        }).execute()
    except APIError:
        # UNIQUE (city_id, name) constraint violation from concurrent request
        raise HTTPException(status_code=409, detail="Team name already taken in this city")

    team_id = team.data[0]["id"]

    # Add player to team
    db.table("players").update({
        "team_id": team_id,
        "city_id": body.city_id,
    }).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])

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

    # 1.5km GPS proximity check — requester must be near an existing team member
    try:
        validate_lat_lon(body.lat, body.lon)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    members = db.table("players").select("last_lat, last_lon").eq("team_id", team_id).execute()
    located = [
        m for m in (members.data or [])
        if m.get("last_lat") is not None and m.get("last_lon") is not None
    ]
    # last_lat/lon is only recorded on capture. A brand-new team whose members
    # haven't captured yet has no locations to check against — don't hard-block
    # joining (teams must be playable from day one); the captain approval is
    # still the human gate.
    if located:
        near_any = any(
            haversine((body.lat, body.lon), (m["last_lat"], m["last_lon"]), unit=Unit.METERS)
            <= settings.team_join_radius_m
            for m in located
        )
        if not near_any:
            raise HTTPException(
                status_code=400,
                detail=f"You must be within {settings.team_join_radius_m / 1000:.1f}km of a team member to join",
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

    now = datetime.now(timezone.utc).isoformat()

    # Atomically CLAIM the request (pending → approved) BEFORE touching the count.
    # This is the serialization point: a double-tap or two concurrent approvals
    # find the request no longer pending on their second pass and no-op, so
    # member_count is incremented exactly once. (Previously the pending check was
    # an unlocked SELECT separate from the increment, so a double-tap drifted the
    # count +1 permanently and could block future joins.)
    claim = (
        db.table("team_join_requests")
        .update({"status": "approved", "resolved_at": now})
        .eq("id", request_id).eq("team_id", team_id).eq("status", "pending")
        .execute()
    )
    if not claim.data:
        # Already resolved (double-tap / concurrent approval) or not found.
        raise HTTPException(status_code=409, detail="Join request already handled")
    req_player_id = claim.data[0]["player_id"]

    # Increment member_count with cap re-check in one SQL call.
    inc_result = db.rpc("increment_team_member_count", {
        "p_team_id":   team_id,
        "p_max_count": settings.team_max_members,
    }).execute()
    if not inc_result.data:
        # Team filled between the captain's view and now — roll the claim back.
        db.table("team_join_requests").update({"status": "pending", "resolved_at": None}).eq("id", request_id).execute()
        raise HTTPException(status_code=400, detail="Team is full")

    # Verify the requester is still teamless (prevents TOCTOU race where they
    # joined another team between requesting and captain approving)
    requester = db.table("players").select("team_id").eq("id", req_player_id).maybe_single().execute()
    if requester.data and requester.data.get("team_id"):
        db.table("team_join_requests").update({"status": "rejected", "resolved_at": now}).eq("id", request_id).execute()
        # Undo the member count increment
        db.rpc("decrement_team_member_count", {"p_team_id": team_id}).execute()
        raise HTTPException(status_code=400, detail="Player already joined another team")

    db.table("players").update({"team_id": team_id}).eq("id", req_player_id).execute()

    # System chat message
    new_player = db.table("players").select("username").eq("id", req_player_id).maybe_single().execute()
    username = new_player.data.get("username", "A player") if new_player.data else "A player"
    db.table("team_chat_messages").insert({
        "team_id": team_id,
        "type": "system",
        "body": f"{username} joined the team!",
    }).execute()

    return {"status": "approved"}


@router.post("/{team_id}/deny/{request_id}")
def deny_join(
    team_id: str,
    request_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    team = db.table("teams").select("captain_id").eq("id", team_id).maybe_single().execute()
    if not team.data or team.data["captain_id"] != player["id"]:
        raise HTTPException(status_code=403, detail="Only the captain can deny join requests")

    req = db.table("team_join_requests") \
        .select("id") \
        .eq("id", request_id) \
        .eq("team_id", team_id) \
        .eq("status", "pending") \
        .maybe_single() \
        .execute()
    if not req.data:
        raise HTTPException(status_code=404, detail="Join request not found")

    db.table("team_join_requests").update({
        "status": "rejected",
        "resolved_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", request_id).execute()

    return {"status": "rejected"}


@router.get("/{team_id}/join-requests")
def get_join_requests(
    team_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Returns pending join requests. Only the captain gets real data; others get an empty list."""
    team = db.table("teams").select("captain_id").eq("id", team_id).maybe_single().execute()
    if not team.data or team.data["captain_id"] != player["id"]:
        return {"requests": []}

    requests = (
        db.table("team_join_requests")
        .select("id, player_id, created_at")
        .eq("team_id", team_id)
        .eq("status", "pending")
        .order("created_at")
        .execute()
    )

    # Batch-fetch usernames in one query instead of N separate queries
    player_ids = [r["player_id"] for r in requests.data]
    if player_ids:
        players_data = db.table("players").select("id, username").in_("id", player_ids).execute()
        username_map = {p["id"]: p.get("username") for p in (players_data.data or [])}
    else:
        username_map = {}

    result = [{**r, "username": username_map.get(r["player_id"])} for r in requests.data]
    return {"requests": result}


@router.get("/code/{code}")
def get_team_by_code(code: str, db=Depends(get_db)):
    """Look up a team by its 6-char join code. Returns a lightweight preview."""
    team = db.table("teams").select("id, name, color, member_count, city_id").eq("join_code", code.upper()).maybe_single().execute()
    if not team.data:
        raise HTTPException(status_code=404, detail="No team found with that code")
    return team.data


@router.get("/{team_id}")
def get_team(
    team_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    team = db.table("teams").select("*").eq("id", team_id).maybe_single().execute()
    if not team.data:
        raise HTTPException(status_code=404, detail="Team not found")
    # The join code is for members to share — don't hand it to rivals browsing
    # the leaderboard.
    if player.get("team_id") != team_id:
        team.data.pop("join_code", None)
    members = db.table("players").select("id, username, season_points, total_points, xp, all_time_captures").eq("team_id", team_id).execute()
    # Fetch all bases_held counts in a single query, then merge (avoids N+1)
    member_ids = [m["id"] for m in (members.data or [])]
    bases_rows = db.table("base_ownership").select("captured_by").in_("captured_by", member_ids).execute() if member_ids else type("R", (), {"data": []})()
    bases_counts: dict = {}
    for row in (bases_rows.data or []):
        pid = row["captured_by"]
        bases_counts[pid] = bases_counts.get(pid, 0) + 1
    enriched = [{**m, "bases_held": bases_counts.get(m["id"], 0)} for m in (members.data or [])]
    return {**team.data, "members": enriched}


@router.delete("/{team_id}/leave")
def leave_team(
    team_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    if player.get("team_id") != team_id:
        raise HTTPException(status_code=400, detail="Not a member of this team")

    team = db.table("teams").select("captain_id").eq("id", team_id).maybe_single().execute()
    if not team.data:
        raise HTTPException(status_code=404, detail="Team not found")

    # Remove player from team first
    db.table("players").update({"team_id": None}).eq("id", player["id"]).execute()
    invalidate_player_cache(player["auth_id"])

    # Atomic decrement — avoids the read-then-write race when two players
    # leave simultaneously (both read count=3, both write count=2).
    new_count_result = db.rpc("decrement_team_member_count", {"p_team_id": team_id}).execute()
    new_count = new_count_result.data if isinstance(new_count_result.data, int) else 0

    if new_count == 0:
        # Last member — clean up FK-dependent rows, then delete the team
        db.table("team_join_requests").delete().eq("team_id", team_id).execute()
        db.table("team_chat_messages").delete().eq("team_id", team_id).execute()
        db.table("base_ownership").update({"team_id": None}).eq("team_id", team_id).execute()
        db.table("teams").delete().eq("id", team_id).execute()
    else:
        # If captain leaves and others remain, assign new captain
        if team.data["captain_id"] == player["id"]:
            next_captain = (
                db.table("players").select("id")
                .eq("team_id", team_id).neq("id", player["id"])
                .limit(1).maybe_single().execute()
            )
            if next_captain.data:
                db.table("teams").update({"captain_id": next_captain.data["id"]}).eq("id", team_id).execute()

    return {"status": "left"}
