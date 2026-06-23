"""
Admin endpoints — base approval, spoofing review.
Protected by service role (no public access).
"""
import hmac
import logging
from fastapi import APIRouter, Depends, HTTPException, Header
from app.config import settings
from app.database import get_db
from app.cache import invalidate_all

router = APIRouter()
log = logging.getLogger("terra.admin")

# Use a dedicated admin secret if configured, otherwise fall back to the service key.
_ADMIN_KEY = settings.admin_secret or settings.supabase_service_key


def require_admin(x_admin_key: str = Header(...)):
    if not hmac.compare_digest(x_admin_key, _ADMIN_KEY):
        raise HTTPException(status_code=403, detail="Admin access required")


@router.get("/bases/pending")
def list_pending_bases(db=Depends(get_db), _=Depends(require_admin)):
    result = db.table("bases").select("*").eq("status", "pending").execute()
    return {"bases": result.data}


@router.post("/bases/{base_id}/approve")
def approve_base(base_id: str, db=Depends(get_db), _=Depends(require_admin)):
    # Verify the base exists before approving — prevents silent no-op on typos.
    base = db.table("bases").select("id, name, status, city_id").eq("id", base_id).maybe_single().execute()
    if not base.data:
        raise HTTPException(status_code=404, detail=f"Base '{base_id}' not found")
    if base.data["status"] == "approved":
        return {"status": "already_approved", "base_id": base_id}

    db.table("bases").update({"status": "approved"}).eq("id", base_id).execute()
    # Initialize neutral ownership
    db.table("base_ownership").upsert({
        "base_id": base_id,
        "team_id": None,
        "consecutive_days": 0,
        "is_stronghold": False,
    }).execute()
    invalidate_all(city_id=base.data.get("city_id"))
    log.info("ADMIN: approved base %s (%s)", base_id, base.data.get("name"))
    return {"status": "approved", "base_id": base_id}


@router.post("/bases/{base_id}/reject")
def reject_base(base_id: str, db=Depends(get_db), _=Depends(require_admin)):
    base = db.table("bases").select("id, name, city_id").eq("id", base_id).maybe_single().execute()
    if not base.data:
        raise HTTPException(status_code=404, detail=f"Base '{base_id}' not found")

    db.table("bases").update({"status": "rejected"}).eq("id", base_id).execute()
    invalidate_all(city_id=base.data.get("city_id"))
    log.info("ADMIN: rejected base %s (%s)", base_id, base.data.get("name"))
    return {"status": "rejected", "base_id": base_id}


@router.get("/spoofing/flags")
def list_flags(db=Depends(get_db), _=Depends(require_admin)):
    result = db.table("spoofing_flags").select("*, players(username)").eq("reviewed", False).execute()
    return {"flags": result.data}


@router.post("/spoofing/flags/{flag_id}/review")
def mark_reviewed(flag_id: str, db=Depends(get_db), _=Depends(require_admin)):
    flag = db.table("spoofing_flags").select("id").eq("id", flag_id).maybe_single().execute()
    if not flag.data:
        raise HTTPException(status_code=404, detail=f"Flag '{flag_id}' not found")
    db.table("spoofing_flags").update({"reviewed": True}).eq("id", flag_id).execute()
    log.info("ADMIN: reviewed spoofing flag %s", flag_id)
    return {"status": "reviewed"}
