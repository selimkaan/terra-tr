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

    existing = db.table("friends") \
        .select("id, status") \
        .or_(f"requester_id.eq.{player['id']},addressee_id.eq.{player['id']}") \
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
        "status": "accepted",
        "resolved_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", request_id).execute()

    return {"status": "accepted"}


@router.get("")
def list_friends(player: dict = Depends(get_current_player), db=Depends(get_db)):
    friends = db.table("friends") \
        .select("*, requester:players!requester_id(id, username), addressee:players!addressee_id(id, username)") \
        .or_(f"requester_id.eq.{player['id']},addressee_id.eq.{player['id']}") \
        .eq("status", "accepted") \
        .execute()

    return {"friends": friends.data}
