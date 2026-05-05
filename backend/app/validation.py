"""
Shared input validation utilities.
"""
import math
import re

_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I
)


def is_valid_uuid(value: str) -> bool:
    """Check if a string looks like a UUID (hex-and-dashes format)."""
    return bool(_UUID_RE.match(value))


def validate_lat_lon(lat: float, lon: float) -> None:
    """Raise ValueError if lat/lon are NaN, Infinity, or out of range."""
    if math.isnan(lat) or math.isnan(lon):
        raise ValueError("lat/lon must not be NaN")
    if math.isinf(lat) or math.isinf(lon):
        raise ValueError("lat/lon must not be Infinity")
    if not (-90.0 <= lat <= 90.0):
        raise ValueError(f"lat must be between -90 and 90 (got {lat})")
    if not (-180.0 <= lon <= 180.0):
        raise ValueError(f"lon must be between -180 and 180 (got {lon})")
