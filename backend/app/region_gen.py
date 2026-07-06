"""
In-process OSM base generation for a geohash-4 region.

Replaces the old subprocess call to tools/generate_region.py, which was fragile
in deployed environments (separate interpreter, separate env, no dedup) and
hammered Overpass with duplicate concurrent runs.

Flow per cell:
  claim_region_generation (SQL, atomic — exactly one winner)
    → query Overpass (mirror fallback)
    → filter candidates (named, public, not near schools, 200m spacing)
    → batched insert of bases + neutral ownership rows
    → region row status: 'active' / 'empty' (genuine 0 features) / 'failed' (API error, retries after cooldown)
"""
from __future__ import annotations

import logging
import math
import threading
import time
from typing import Callable, List, Optional, Tuple

import httpx

log = logging.getLogger("terra")

# ── Geohash (no external dependency) ─────────────────────────────────────────

_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def geohash_encode(lat: float, lon: float, precision: int = 4) -> str:
    lat_range, lon_range = [-90.0, 90.0], [-180.0, 180.0]
    bits = [16, 8, 4, 2, 1]
    bit, ch, even, result = 0, 0, True, []
    while len(result) < precision:
        if even:
            mid = (lon_range[0] + lon_range[1]) / 2
            if lon > mid:
                ch |= bits[bit]; lon_range[0] = mid
            else:
                lon_range[1] = mid
        else:
            mid = (lat_range[0] + lat_range[1]) / 2
            if lat > mid:
                ch |= bits[bit]; lat_range[0] = mid
            else:
                lat_range[1] = mid
        even = not even
        if bit < 4:
            bit += 1
        else:
            result.append(_BASE32[ch]); bit = 0; ch = 0
    return "".join(result)


def geohash_bounds(gh: str) -> Tuple[float, float, float, float]:
    """Decode a geohash to its bounding box: (south, west, north, east)."""
    lat_range, lon_range = [-90.0, 90.0], [-180.0, 180.0]
    even = True
    for c in gh:
        idx = _BASE32.index(c)
        for bit in (16, 8, 4, 2, 1):
            if even:
                mid = (lon_range[0] + lon_range[1]) / 2
                if idx & bit:
                    lon_range[0] = mid
                else:
                    lon_range[1] = mid
            else:
                mid = (lat_range[0] + lat_range[1]) / 2
                if idx & bit:
                    lat_range[0] = mid
                else:
                    lat_range[1] = mid
            even = not even
    return (lat_range[0], lon_range[0], lat_range[1], lon_range[1])


def geohash_neighbors(gh: str) -> List[str]:
    s, w, n, e = geohash_bounds(gh)
    center_lat, center_lon = (s + n) / 2, (w + e) / 2
    result = []
    for dlat in (-1, 0, 1):
        for dlon in (-1, 0, 1):
            if dlat == 0 and dlon == 0:
                continue
            result.append(geohash_encode(center_lat + dlat * (n - s), center_lon + dlon * (e - w), len(gh)))
    return result


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6_371_000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


# ── Overpass ─────────────────────────────────────────────────────────────────

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

OSM_QUERY_TEMPLATE = (
    '[out:json][timeout:60];'
    '('
    'way["leisure"="park"]({south},{west},{north},{east});'
    'way["leisure"="garden"]({south},{west},{north},{east});'
    'way["leisure"="pitch"]["name"]({south},{west},{north},{east});'
    'way["highway"="pedestrian"]["name"]({south},{west},{north},{east});'
    'way["highway"="footway"]["name"]({south},{west},{north},{east});'
    'way["highway"="path"]["name"]({south},{west},{north},{east});'
    'way["amenity"="marketplace"]({south},{west},{north},{east});'
    'relation["leisure"="park"]["name"]({south},{west},{north},{east});'
    'relation["leisure"="garden"]["name"]({south},{west},{north},{east});'
    ');'
    'out center;'
)

SCHOOL_QUERY_TEMPLATE = (
    '[out:json][timeout:30];'
    '('
    'way["amenity"="school"]({south},{west},{north},{east});'
    'relation["amenity"="school"]({south},{west},{north},{east});'
    'node["amenity"="school"]({south},{west},{north},{east});'
    ');'
    'out center;'
)

TYPE_PRIORITY = {
    "park": 0, "garden": 1, "pitch": 2, "pedestrian": 3,
    "marketplace": 4, "footway": 5, "path": 6,
}

MIN_SPACING_M = 200
SCHOOL_EXCLUSION_M = 200
MAX_BASES_PER_CELL = 500


def _overpass(query: str, timeout: float) -> Optional[list]:
    """POST a query to Overpass, trying mirrors. None = API failure, [] = genuinely no features."""
    for url in OVERPASS_URLS:
        try:
            resp = httpx.post(
                url,
                data={"data": query},
                headers={"User-Agent": "Terra/1.0"},
                timeout=timeout,
            )
            if resp.status_code == 200:
                return resp.json().get("elements", [])
            log.warning("Overpass %s returned %d", url, resp.status_code)
        except Exception as e:
            log.warning("Overpass %s failed: %s", url, e)
    return None


def _extract_candidates(elements: list) -> list:
    candidates = []
    for el in elements:
        tags = el.get("tags", {})
        name = tags.get("name")
        if not name:
            continue
        if tags.get("access") in ("private", "no") or tags.get("indoor") == "yes":
            continue

        base_type = None
        if tags.get("leisure") == "park":
            base_type = "park"
        elif tags.get("leisure") == "garden":
            base_type = "garden"
        elif tags.get("leisure") == "pitch":
            base_type = "pitch"
        elif tags.get("highway") == "pedestrian":
            base_type = "pedestrian"
        elif tags.get("highway") == "footway":
            base_type = "footway"
        elif tags.get("highway") == "path":
            base_type = "path"
        elif tags.get("amenity") == "marketplace":
            base_type = "marketplace"
        if not base_type:
            continue

        if el["type"] == "node":
            lat, lon = el["lat"], el["lon"]
        elif "center" in el:
            lat, lon = el["center"]["lat"], el["center"]["lon"]
        else:
            continue

        candidates.append({
            "osm_type": el["type"][0],
            "osm_id": el["id"],
            "name": name[:100],
            "type": base_type,
            "lat": lat,
            "lon": lon,
            "priority": TYPE_PRIORITY.get(base_type, 99),
        })
    candidates.sort(key=lambda c: c["priority"])
    return candidates


def _filter_near_schools(candidates: list, south: float, west: float, north: float, east: float) -> list:
    """Drop candidates within SCHOOL_EXCLUSION_M of a school. Soft-fails to no filtering."""
    query = SCHOOL_QUERY_TEMPLATE.format(
        south=south - 0.0025, west=west - 0.003,
        north=north + 0.0025, east=east + 0.003,
    )
    elements = _overpass(query, timeout=35)
    if not elements:
        return candidates
    schools = []
    for el in elements:
        if el["type"] == "node":
            schools.append((el["lat"], el["lon"]))
        elif "center" in el:
            schools.append((el["center"]["lat"], el["center"]["lon"]))
    return [
        c for c in candidates
        if all(haversine_m(c["lat"], c["lon"], slat, slon) >= SCHOOL_EXCLUSION_M for slat, slon in schools)
    ]


def _apply_spacing(candidates: list) -> list:
    accepted: list = []
    for c in candidates:
        if len(accepted) >= MAX_BASES_PER_CELL:
            break
        if all(haversine_m(c["lat"], c["lon"], a["lat"], a["lon"]) >= MIN_SPACING_M for a in accepted):
            accepted.append(c)
    return accepted


# ── Generation ───────────────────────────────────────────────────────────────

def _set_region_status(db, geohash: str, season_id: str, status: str, base_count: int = 0, query_ms: int = 0) -> None:
    db.table("regions").update({
        "status": status,
        "base_count": base_count,
        "osm_query_ms": query_ms,
    }).eq("geohash", geohash).eq("season_id", season_id).execute()


def _active_season_id(db) -> Optional[str]:
    result = (
        db.table("seasons").select("id")
        .is_("ended_at", "null")
        .order("started_at", desc=True)
        .limit(1)
        .execute()
    )
    return result.data[0]["id"] if result.data else None


def generate_cell(db, geohash: str, season_id: str, city_id: Optional[str]) -> int:
    """Generate bases for one claimed cell. Caller must hold the claim.

    Returns number of new bases inserted. Sets the region row's final status.
    """
    south, west, north, east = geohash_bounds(geohash)

    t0 = time.time()
    elements = _overpass(OSM_QUERY_TEMPLATE.format(south=south, west=west, north=north, east=east), timeout=90)
    query_ms = int((time.time() - t0) * 1000)

    if elements is None:
        # API failure — mark failed so the claim expires and another attempt happens later.
        _set_region_status(db, geohash, season_id, "failed", 0, query_ms)
        log.warning("Region %s: Overpass failed, marked for retry", geohash)
        return 0

    if not elements:
        _set_region_status(db, geohash, season_id, "empty", 0, query_ms)
        log.info("Region %s: genuinely empty", geohash)
        return 0

    candidates = _extract_candidates(elements)
    candidates = _filter_near_schools(candidates, south, west, north, east)
    accepted = _apply_spacing(candidates)

    if not accepted:
        _set_region_status(db, geohash, season_id, "empty", 0, query_ms)
        return 0

    base_rows = [{
        "id": f"{geohash}-{b['osm_type']}{b['osm_id']}",
        "city_id": city_id,
        "name": b["name"],
        "type": b["type"],
        "location": f"SRID=4326;POINT({b['lon']} {b['lat']})",
        "status": "approved",
        "geohash4": geohash,
    } for b in accepted]
    ownership_rows = [{
        "base_id": r["id"],
        "season_id": season_id,
        "capture_bonus_pts": 50,
    } for r in base_rows]

    # Batched, idempotent inserts — existing bases/ownership are left untouched.
    db.table("bases").upsert(base_rows, on_conflict="id", ignore_duplicates=True).execute()
    db.table("base_ownership").upsert(ownership_rows, on_conflict="base_id", ignore_duplicates=True).execute()

    _set_region_status(db, geohash, season_id, "active", len(base_rows), query_ms)
    log.info("Region %s: %d bases generated in %dms", geohash, len(base_rows), query_ms)
    return len(base_rows)


def _nearest_city_id(db, lat: float, lon: float) -> Optional[str]:
    cities = db.table("cities").select("id, lat, lon").execute().data or []
    georef = [c for c in cities if c.get("lat") is not None]
    if not georef:
        return None
    nearest = min(georef, key=lambda c: haversine_m(lat, lon, c["lat"], c["lon"]))
    return nearest["id"]


# In-process guard: avoids spawning a second worker for the same cell from this
# process while one is running (the SQL claim already guards cross-process).
_inflight: set = set()
_inflight_lock = threading.Lock()


def generate_area(db, lat: float, lon: float, on_done: Optional[Callable[[], None]] = None) -> None:
    """Generate the player's cell first (fast feedback), then its 8 neighbors.

    Safe to call repeatedly — cells that are already generated, in-flight, or in
    failure-cooldown are skipped via the atomic SQL claim.
    """
    center = geohash_encode(lat, lon, 4)
    with _inflight_lock:
        if center in _inflight:
            return
        _inflight.add(center)

    try:
        season_id = _active_season_id(db)
        if not season_id:
            log.error("Region generation: no active season")
            return
        city_id = _nearest_city_id(db, lat, lon)

        for i, cell in enumerate([center] + geohash_neighbors(center)):
            claimed = db.rpc("claim_region_generation", {"p_geohash": cell}).execute()
            if not claimed.data:
                continue
            generate_cell(db, cell, season_id, city_id)
            # Player's own cell is done — let fresh results through immediately.
            if i == 0 and on_done:
                try:
                    on_done()
                except Exception:
                    pass
            time.sleep(1.2)  # Overpass rate courtesy
    except Exception:
        log.exception("Region generation failed for area around (%s, %s)", lat, lon)
    finally:
        with _inflight_lock:
            _inflight.discard(center)
        if on_done:
            try:
                on_done()
            except Exception:
                pass
