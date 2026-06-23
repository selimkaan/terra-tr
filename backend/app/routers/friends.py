from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


class FriendRequest(BaseModel):
    addressee_username: str


@router.post("/request")
def send_friend_request(
    body: FriendRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    addressee = db.table("players").select("id, username").eq("username", body.addressee_username).maybe_single().execute()
    if not addressee.data:
        raise HTTPException(status_code=404, detail="Player not found")

    if addressee.data["id"] == player["id"]:
        raise HTTPException(status_code=400, detail="Cannot add yourself")

    addressee_id = addressee.data["id"]
    existing = db.table("friends") \
        .select("id, status") \
        .or_(
            f"and(requester_id.eq.{player['id']},addressee_id.eq.{addressee_id}),"
            f"and(requester_id.eq.{addressee_id},addressee_id.eq.{player['id']})"
        ) \
        .maybe_single() \
        .execute()
    if existing.data:
        raise HTTPException(status_code=409, detail=f"Friend request already exists ({existing.data['status']})")

    req = db.table("friends").insert({
        "requester_id": player["id"],
        "addressee_id": addressee.data["id"],
    }).execute()

    return {"request_id": req.data[0]["id"], "status": "pending"}


@router.post("/{request_id}/accept")
def accept_friend(
    request_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    from datetime import datetime, timezone
    req = db.table("friends").select("*").eq("id", request_id).eq("addressee_id", player["id"]).eq("status", "pending").maybe_single().execute()
    if not req.data:
        raise HTTPException(status_code=404, detail="Friend request not found")

    db.table("friends").update({
        "status":      "accepted",
        "resolved_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", request_id).execute()

    return {"status": "accepted"}


@router.post("/{request_id}/decline")
def decline_friend(
    request_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    req = db.table("friends").select("id").eq("id", request_id).eq("addressee_id", player["id"]).eq("status", "pending").maybe_single().execute()
    if not req.data:
        raise HTTPException(status_code=404, detail="Friend request not found")

    db.table("friends").delete().eq("id", request_id).execute()
    return {"status": "declined"}


@router.get("")
def list_friends(player: dict = Depends(get_current_player), db=Depends(get_db)):
    pid = player["id"]

    # Fetch friends with basic player info (team_id included for later enrichment)
    rows = (
        db.table("friends")
        .select(
            "*, "
            "requester:players!requester_id(id, username, team_id, color), "
            "addressee:players!addressee_id(id, username, team_id, color)"
        )
        .or_(f"requester_id.eq.{pid},addressee_id.eq.{pid}")
        .in_("status", ["accepted", "pending"])
        .execute()
    )
    all_rows = rows.data or []

    # Collect all team_ids referenced by any friend's player record
    team_ids = list({
        p["team_id"]
        for r in all_rows
        for p in [r.get("requester") or {}, r.get("addressee") or {}]
        if p.get("team_id")
    })

    team_map: dict[str, dict] = {}
    if team_ids:
        team_rows = (
            db.table("teams")
            .select("id, name, color, captain_id")
            .in_("id", team_ids)
            .execute().data or []
        )
        team_map = {t["id"]: t for t in team_rows}

    def _enrich_player(p: dict | None) -> dict | None:
        if not p:
            return p
        tid = p.get("team_id")
        if tid and tid in team_map:
            t = team_map[tid]
            return {
                **p,
                "team_name":       t["name"],
                "team_color":      t["color"],
                "team_captain_id": t["captain_id"],
            }
        return {**p, "team_name": None, "team_color": None, "team_captain_id": None}

    enriched = [
        {
            **r,
            "requester": _enrich_player(r.get("requester")),
            "addressee": _enrich_player(r.get("addressee")),
        }
        for r in all_rows
    ]

    friends  = [r for r in enriched if r["status"] == "accepted"]
    # Incoming: requests sent TO this player (need our action)
    incoming = [r for r in enriched if r["status"] == "pending" and r["addressee_id"] == pid]
    # Outgoing: requests sent BY this player (waiting on them)
    outgoing = [r for r in enriched if r["status"] == "pending" and r["requester_id"] == pid]

    return {"friends": friends, "incoming": incoming, "outgoing": outgoing}
