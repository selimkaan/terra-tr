from __future__ import annotations
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from app.database import get_db
from app.auth import get_current_player
from app.rate_limit import rate_limit
from app.validation import is_valid_uuid

router = APIRouter()

MAX_PARTICIPANTS = 4  # max teams or players per battle (2–4)


def _current_season() -> tuple[int, int]:
    now = datetime.now(timezone.utc)
    return now.year, now.month


# ── Request bodies ────────────────────────────────────────────────────────────

class CreateBattleBody(BaseModel):
    type: str                          # "personal" | "team"
    invited_player_ids: list[str] = [] # personal battles: friends to invite
    invited_team_ids:   list[str] = [] # team battles: opposing team ids


class RespondBody(BaseModel):
    accept: bool


# ── Helpers ───────────────────────────────────────────────────────────────────

def _enrich_participants_batch(db, all_parts: list[dict]) -> dict[str, list]:
    """
    Enrich all participant rows across all battles in a single pair of DB
    round-trips (one for players, one for teams).

    Returns dict[battle_id → list[enriched_participant]].
    Each enriched participant has: name, color, pts, and captain_id (team only).
    """
    player_ids = list({p["player_id"] for p in all_parts if p.get("player_id")})
    team_ids   = list({p["team_id"]   for p in all_parts if p.get("team_id")})

    player_map: dict[str, dict] = {}
    if player_ids:
        rows = (
            db.table("players")
            .select("id, username, season_points, color")
            .in_("id", player_ids)
            .execute().data or []
        )
        player_map = {r["id"]: r for r in rows}

    team_map: dict[str, dict] = {}
    if team_ids:
        rows = (
            db.table("teams")
            .select("id, name, color, season_points, captain_id")
            .in_("id", team_ids)
            .execute().data or []
        )
        team_map = {r["id"]: r for r in rows}

    by_battle: dict[str, list] = {}
    for p in all_parts:
        entry = {**p}
        if p.get("player_id"):
            pl = player_map.get(p["player_id"], {})
            entry.update(
                name=pl.get("username") or "Unknown",
                color=pl.get("color"),
                pts=pl.get("season_points", 0),
            )
        elif p.get("team_id"):
            t = team_map.get(p["team_id"], {})
            entry.update(
                name=t.get("name") or "Unknown",
                color=t.get("color"),
                pts=t.get("season_points", 0),
                captain_id=t.get("captain_id"),
            )
        else:
            entry.update(name="Unknown", color=None, pts=0)
        by_battle.setdefault(p["battle_id"], []).append(entry)

    return by_battle


def _serialize_battle(b: dict, participants: list[dict], my_player_id: str) -> dict:
    """
    Attach participants to the battle dict and compute convenience fields:
      needs_my_approval  — True when this player has a pending response
      my_participant_id  — id of this player's participant row (or None)
    """
    needs_my_approval = False
    my_participant_id: str | None = None

    if b["status"] == "pending":
        for p in participants:
            if p["status"] != "pending":
                continue
            if p.get("player_id") == my_player_id:
                needs_my_approval = True
                my_participant_id = p["id"]
                break
            if p.get("captain_id") == my_player_id:
                needs_my_approval = True
                my_participant_id = p["id"]
                break

    # Find participant id even when not needing approval
    if my_participant_id is None:
        for p in participants:
            if p.get("player_id") == my_player_id or p.get("captain_id") == my_player_id:
                my_participant_id = p["id"]
                break

    return {
        **b,
        "participants": participants,
        "needs_my_approval": needs_my_approval,
        "my_participant_id": my_participant_id,
    }


def _has_active_battle_between(
    db,
    year: int,
    month: int,
    battle_type: str,
    player_ids: list[str] | None = None,
    team_ids: list[str] | None = None,
) -> bool:
    """
    Returns True if a pending or active battle this season already involves
    ALL of the given player_ids (or team_ids).
    Uses the participants table so it catches multi-party battles too.
    """
    ids = player_ids if player_ids else team_ids
    col = "player_id" if player_ids else "team_id"
    if not ids:
        return False

    # Start with battles containing the first id
    rows = (
        db.table("season_battle_participants")
        .select("battle_id")
        .eq(col, ids[0])
        .execute().data or []
    )
    candidate_ids = {r["battle_id"] for r in rows}
    if not candidate_ids:
        return False

    # Intersect with each additional id
    for pid in ids[1:]:
        rows = (
            db.table("season_battle_participants")
            .select("battle_id")
            .eq(col, pid)
            .execute().data or []
        )
        candidate_ids &= {r["battle_id"] for r in rows}
        if not candidate_ids:
            return False

    # Check if any of those battles are active/pending this season
    active = (
        db.table("season_battles")
        .select("id")
        .in_("id", list(candidate_ids))
        .in_("status", ["pending", "active"])
        .eq("season_year", year)
        .eq("season_month", month)
        .eq("type", battle_type)
        .execute().data or []
    )
    return bool(active)


# ── Endpoints ─────────────────────────────────────────────────────────────────

@router.post("")
def create_battle(
    body: CreateBattleBody,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("battle", 5, 60)),
):
    """
    Create a battle and invite other players/teams.

    Personal battle: invited_player_ids must all be accepted friends of caller.
    Team battle:    invited_team_ids; caller must be captain of their team;
                    must be friends with each invited team's captain.
                    Supports 2–4 teams total (league format).
    """
    if body.type not in ("personal", "team"):
        raise HTTPException(400, "type must be 'personal' or 'team'")

    # Validate all user-supplied IDs are proper UUIDs before they are
    # interpolated into PostgREST filter strings (prevents filter injection).
    for pid in body.invited_player_ids:
        if not is_valid_uuid(pid):
            raise HTTPException(400, f"Invalid player ID: {pid}")
    for tid in body.invited_team_ids:
        if not is_valid_uuid(tid):
            raise HTTPException(400, f"Invalid team ID: {tid}")

    year, month = _current_season()

    # ── Personal ─────────────────────────────────────────────────────────────
    if body.type == "personal":
        invited_ids = list(dict.fromkeys(body.invited_player_ids))[: MAX_PARTICIPANTS - 1]
        if not invited_ids:
            raise HTTPException(400, "Invite at least one player")
        if player["id"] in invited_ids:
            raise HTTPException(400, "Cannot challenge yourself")

        for fid in invited_ids:
            fr = (
                db.table("friends").select("id")
                .or_(
                    f"and(requester_id.eq.{player['id']},addressee_id.eq.{fid}),"
                    f"and(requester_id.eq.{fid},addressee_id.eq.{player['id']})"
                )
                .eq("status", "accepted")
                .maybe_single().execute()
            )
            if not fr.data:
                raise HTTPException(400, f"Not friends with player {fid}")

        all_ids = [player["id"]] + invited_ids
        if _has_active_battle_between(db, year, month, "personal", player_ids=all_ids):
            raise HTTPException(409, "An active battle already exists between these players this season")

        battle = db.table("season_battles").insert({
            "challenger_id": player["id"],
            "challenged_id": invited_ids[0],
            "type":          "personal",
            "status":        "pending",
            "season_year":   year,
            "season_month":  month,
        }).execute().data[0]

        # Initiator auto-accepted
        db.table("season_battle_participants").insert({
            "battle_id":    battle["id"],
            "player_id":    player["id"],
            "is_initiator": True,
            "status":       "accepted",
            "responded_at": datetime.now(timezone.utc).isoformat(),
        }).execute()

        # Invited players pending
        db.table("season_battle_participants").insert([
            {"battle_id": battle["id"], "player_id": fid, "is_initiator": False, "status": "pending"}
            for fid in invited_ids
        ]).execute()

        return {"battle_id": battle["id"], "status": "pending"}

    # ── Team ─────────────────────────────────────────────────────────────────
    invited_team_ids = list(dict.fromkeys(body.invited_team_ids))[: MAX_PARTICIPANTS - 1]
    if not invited_team_ids:
        raise HTTPException(400, "Invite at least one team")

    my_team_id = player.get("team_id")
    if not my_team_id:
        raise HTTPException(400, "You must be in a team to create a team battle")

    my_team = (
        db.table("teams").select("id, captain_id")
        .eq("id", my_team_id).maybe_single().execute().data
    )
    if not my_team or my_team["captain_id"] != player["id"]:
        raise HTTPException(403, "Only the team captain can create team battles")

    if my_team_id in invited_team_ids:
        raise HTTPException(400, "Cannot invite your own team")

    invited_teams = (
        db.table("teams").select("id, captain_id")
        .in_("id", invited_team_ids).execute().data or []
    )
    if len(invited_teams) != len(invited_team_ids):
        raise HTTPException(400, "One or more invited teams not found")

    # Must be friends with each invited team's captain
    for t in invited_teams:
        cap = t["captain_id"]
        fr = (
            db.table("friends").select("id")
            .or_(
                f"and(requester_id.eq.{player['id']},addressee_id.eq.{cap}),"
                f"and(requester_id.eq.{cap},addressee_id.eq.{player['id']})"
            )
            .eq("status", "accepted")
            .maybe_single().execute()
        )
        if not fr.data:
            raise HTTPException(400, "You must be friends with each invited team's captain")

    all_team_ids = [my_team_id] + invited_team_ids
    if _has_active_battle_between(db, year, month, "team", team_ids=all_team_ids):
        raise HTTPException(409, "An active battle already exists between these teams this season")

    challenged_captain = invited_teams[0]["captain_id"]
    battle = db.table("season_battles").insert({
        "challenger_id":      player["id"],
        "challenged_id":      challenged_captain,
        "challenger_team_id": my_team_id,
        "challenged_team_id": invited_team_ids[0],
        "type":               "team",
        "status":             "pending",
        "season_year":        year,
        "season_month":       month,
    }).execute().data[0]

    # Initiating team auto-accepted
    db.table("season_battle_participants").insert({
        "battle_id":    battle["id"],
        "team_id":      my_team_id,
        "is_initiator": True,
        "status":       "accepted",
        "responded_at": datetime.now(timezone.utc).isoformat(),
    }).execute()

    # Invited teams pending
    db.table("season_battle_participants").insert([
        {"battle_id": battle["id"], "team_id": tid, "is_initiator": False, "status": "pending"}
        for tid in invited_team_ids
    ]).execute()

    return {"battle_id": battle["id"], "status": "pending"}


@router.post("/{battle_id}/respond")
def respond_battle(
    battle_id: str,
    body: RespondBody,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("battle_respond", 20, 60)),
):
    """
    Accept or decline a pending battle.
    Personal: any invited player can respond.
    Team: only the captain of an invited team can respond on behalf of that team.
    Declining immediately cancels the whole battle (any participant can veto).
    """
    battle = (
        db.table("season_battles").select("*")
        .eq("id", battle_id).maybe_single().execute().data
    )
    if not battle:
        raise HTTPException(404, "Battle not found")
    if battle["status"] != "pending":
        raise HTTPException(400, f"Battle is already {battle['status']}")

    parts = (
        db.table("season_battle_participants").select("*")
        .eq("battle_id", battle_id).execute().data or []
    )

    my_part = None
    if battle["type"] == "personal":
        my_part = next((p for p in parts if p.get("player_id") == player["id"]), None)
    else:
        my_team_id = player.get("team_id")
        if my_team_id:
            team = (
                db.table("teams").select("captain_id")
                .eq("id", my_team_id).maybe_single().execute().data
            )
            if team and team["captain_id"] == player["id"]:
                my_part = next((p for p in parts if p.get("team_id") == my_team_id), None)

    if not my_part:
        raise HTTPException(403, "You are not required to respond to this battle")
    if my_part["is_initiator"]:
        raise HTTPException(400, "You created this battle")
    if my_part["status"] != "pending":
        raise HTTPException(400, "You have already responded")

    new_status = "accepted" if body.accept else "declined"
    db.table("season_battle_participants").update({
        "status":       new_status,
        "responded_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", my_part["id"]).execute()

    # Any decline cancels the whole battle
    if not body.accept:
        db.table("season_battles").update({"status": "declined"}).eq("id", battle_id).execute()
        return {"status": "declined"}

    # All accepted → battle goes active
    fresh = (
        db.table("season_battle_participants").select("status")
        .eq("battle_id", battle_id).execute().data or []
    )
    if all(p["status"] == "accepted" for p in fresh):
        db.table("season_battles").update({"status": "active"}).eq("id", battle_id).execute()
        return {"status": "active"}

    return {"status": "pending"}


@router.post("/{battle_id}/approve")
def approve_battle(
    battle_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("battle_respond", 20, 60)),
):
    """Backward-compat alias for respond(accept=True)."""
    return respond_battle(battle_id, RespondBody(accept=True), player, db, _)


@router.post("/{battle_id}/decline")
def decline_battle(
    battle_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("battle_respond", 20, 60)),
):
    """Backward-compat alias for respond(accept=False)."""
    return respond_battle(battle_id, RespondBody(accept=False), player, db, _)


@router.get("")
def list_battles(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """
    Return all battles the current player is a participant in
    (directly as a player, or via their team).
    """
    pid        = player["id"]
    my_team_id = player.get("team_id")

    filters = [f"player_id.eq.{pid}"]
    if my_team_id:
        filters.append(f"team_id.eq.{my_team_id}")

    my_parts = (
        db.table("season_battle_participants")
        .select("battle_id")
        .or_(",".join(filters))
        .execute().data or []
    )
    if not my_parts:
        return {"battles": []}

    battle_ids = list({p["battle_id"] for p in my_parts})

    battles_raw = (
        db.table("season_battles")
        .select("*")
        .in_("id", battle_ids)
        .order("created_at", desc=True)
        .execute().data or []
    )
    if not battles_raw:
        return {"battles": []}

    all_parts_raw = (
        db.table("season_battle_participants")
        .select("*")
        .in_("battle_id", battle_ids)
        .execute().data or []
    )

    enriched_by_battle = _enrich_participants_batch(db, all_parts_raw)

    return {
        "battles": [
            _serialize_battle(b, enriched_by_battle.get(b["id"], []), pid)
            for b in battles_raw
        ]
    }
