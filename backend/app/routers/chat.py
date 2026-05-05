from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.database import get_db
from app.auth import get_current_player
from app.rate_limit import rate_limit

router = APIRouter()


class SendMessageRequest(BaseModel):
    body: str


@router.get("/{team_id}")
def get_messages(
    team_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    if player.get("team_id") != team_id:
        raise HTTPException(status_code=403, detail="Not a member of this team")

    messages = db.table("team_chat_messages") \
        .select("*, players(username)") \
        .eq("team_id", team_id) \
        .order("created_at", desc=False) \
        .limit(50) \
        .execute()

    return {"messages": messages.data}


@router.post("/{team_id}")
def send_message(
    team_id: str,
    body: SendMessageRequest,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
    _=Depends(rate_limit("chat", 10, 30)),
):
    if player.get("team_id") != team_id:
        raise HTTPException(status_code=403, detail="Not a member of this team")

    if not body.body.strip():
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    if len(body.body) > 500:
        raise HTTPException(status_code=400, detail="Message too long (max 500 chars)")

    msg = db.table("team_chat_messages").insert({
        "team_id": team_id,
        "player_id": player["id"],
        "type": "text",
        "body": body.body.strip(),
    }).execute()

    return msg.data[0]
