"""
GPS speed gate — shared between capture and visit endpoints.

Raises HTTPException(400) if the player's location changed faster than
MAX_SPEED_KMH since their last recorded position.
"""
from datetime import datetime, timezone
from typing import Optional
from fastapi import HTTPException
from haversine import haversine, Unit

MAX_SPEED_KMH = 25
MAX_SPEED_MS = MAX_SPEED_KMH * 1000 / 3600  # 6.94 m/s


def check_speed_gate(
    player: dict,
    lat: float,
    lon: float,
    now: Optional[datetime] = None,
) -> Optional[float]:
    """
    Check if the player moved faster than MAX_SPEED_KMH since their last
    recorded location. Returns the speed in m/s if it was valid, or None
    if there was no prior location to compare against.

    Raises HTTPException(400) on speed violation.
    """
    last_lat = player.get("last_lat")
    last_lon = player.get("last_lon")
    last_loc_at = player.get("last_location_at")

    if last_lat is None or last_lon is None or not last_loc_at:
        return None

    if now is None:
        now = datetime.now(timezone.utc)

    prev_time = datetime.fromisoformat(last_loc_at.replace("Z", "+00:00"))
    elapsed_s = max((now - prev_time).total_seconds(), 1)
    dist_m = haversine((last_lat, last_lon), (lat, lon), unit=Unit.METERS)
    speed_ms = dist_m / elapsed_s

    if speed_ms > MAX_SPEED_MS:
        raise HTTPException(
            status_code=400,
            detail="GPS inconsistency detected — location changed too quickly",
        )

    return speed_ms
