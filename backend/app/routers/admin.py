"""
Admin endpoints — base approval, spoofing review.
Protected by service role (no public access).
"""
from fastapi import APIRouter, Depends, HTTPException, Header
from app.config import settings
from app.database import get_db

router = APIRouter()


def require_admin(x_admin_key: str = Header(...)):
    if x_admin_key != settings.supabase_service_key:
        raise HTTPException(status_code=403, detail="Admin access required")


@router.get("/bases/pending")
def list_pending_bases(db=Depends(get_db), _=Depends(require_admin)):
    result = db.table("bases").select("*").eq("status", "pending").execute()
    return {"bases": result.data}


@router.post("/bases/{base_id}/approve")
def approve_base(base_id: str, db=Depends(get_db), _=Depends(require_admin)):
    db.table("bases").update({"status": "approved"}).eq("id", base_id).execute()
    # Initialize neutral ownership
    db.table("base_ownership").upsert({
        "base_id": base_id,
        "team_id": None,
        "consecutive_days": 0,
        "is_stronghold": False,
    }).execute()
    return {"status": "approved", "base_id": base_id}


@router.post("/bases/{base_id}/reject")
def reject_base(base_id: str, db=Depends(get_db), _=Depends(require_admin)):
    db.table("bases").update({"status": "rejected"}).eq("id", base_id).execute()
    return {"status": "rejected", "base_id": base_id}


@router.get("/spoofing/flags")
def list_flags(db=Depends(get_db), _=Depends(require_admin)):
    result = db.table("spoofing_flags").select("*, players(username)").eq("reviewed", False).execute()
    return {"flags": result.data}


@router.post("/spoofing/flags/{flag_id}/review")
def mark_reviewed(flag_id: str, db=Depends(get_db), _=Depends(require_admin)):
    db.table("spoofing_flags").update({"reviewed": True}).eq("id", flag_id).execute()
    return {"status": "reviewed"}
