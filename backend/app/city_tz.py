"""
Shared city-timezone utility.

Looks up the IANA timezone name for a city from the DB and caches it
indefinitely — timezone never changes for a given city_id.
"""
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

_cache: dict[str, ZoneInfo] = {}


def get_city_tz(city_id: str, db) -> ZoneInfo:
    if city_id not in _cache:
        city = (
            db.table("cities")
            .select("timezone")
            .eq("id", city_id)
            .maybe_single()
            .execute()
        )
        tz_name = (city.data.get("timezone") if city.data else None) or "UTC"
        try:
            _cache[city_id] = ZoneInfo(tz_name)
        except ZoneInfoNotFoundError:
            _cache[city_id] = ZoneInfo("UTC")
    return _cache[city_id]
