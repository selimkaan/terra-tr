from fastapi import APIRouter, Depends, Query
from app.database import get_db
from app.auth import get_current_player

router = APIRouter()


@router.get("")
def list_notifications(
    limit: int = Query(50, le=200),
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    """Get player's notifications, newest first."""
    result = db.table("notifications").select("*").eq(
        "player_id", player["id"]
    ).order("created_at", desc=True).limit(limit).execute()
    return {"notifications": result.data or []}


@router.get("/unread-count")
def unread_count(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    result = db.table("notifications").select("id", count="exact").eq(
        "player_id", player["id"]
    ).eq("read", False).execute()
    return {"count": result.count or 0}


@router.post("/{notification_id}/read")
def mark_read(
    notification_id: str,
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    db.table("notifications").update({"read": True}).eq(
        "id", notification_id
    ).eq("player_id", player["id"]).execute()
    return {"status": "ok"}


@router.post("/read-all")
def mark_all_read(
    player: dict = Depends(get_current_player),
    db=Depends(get_db),
):
    db.table("notifications").update({"read": True}).eq(
        "player_id", player["id"]
    ).eq("read", False).execute()
    return {"status": "ok"}
