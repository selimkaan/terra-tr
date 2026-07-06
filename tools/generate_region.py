#!/usr/bin/env python3
"""
Terra — On-demand OSM base generator for a geohash-4 region.

Usage:
  python tools/generate_region.py --geohash 9q9j
  python tools/generate_region.py --lat 37.44 --lon -122.14
  python tools/generate_region.py --lat 37.44 --lon -122.14 --neighbors

Queries the Overpass API for parks, gardens, trails, plazas, and marketplaces
within the geohash cell's bounding box. Applies spacing rules (200m min) and
inserts up to 60 bases per cell.

Requires: SUPABASE_URL and SUPABASE_SERVICE_KEY in environment or .env file.
"""

import argparse
import json
import math
import os
import sys
import time
from typing import Optional

import requests

# ── Geohash implementation (no external dependency) ─────────────────────────

_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def geohash_encode(lat: float, lon: float, precision: int = 4) -> str:
    """Encode lat/lon to a geohash string at given precision."""
    lat_range = [-90.0, 90.0]
    lon_range = [-180.0, 180.0]
    bits = [16, 8, 4, 2, 1]
    bit = 0
    ch = 0
    even = True
    result = []

    while len(result) < precision:
        if even:
            mid = (lon_range[0] + lon_range[1]) / 2
            if lon > mid:
                ch |= bits[bit]
                lon_range[0] = mid
            else:
                lon_range[1] = mid
        else:
            mid = (lat_range[0] + lat_range[1]) / 2
            if lat > mid:
                ch |= bits[bit]
                lat_range[0] = mid
            else:
                lat_range[1] = mid
        even = not even
        if bit < 4:
            bit += 1
        else:
            result.append(_BASE32[ch])
            bit = 0
            ch = 0

    return "".join(result)


def geohash_bounds(gh: str) -> tuple:
    """Decode a geohash to its bounding box: (south, west, north, east)."""
    lat_range = [-90.0, 90.0]
    lon_range = [-180.0, 180.0]
    even = True

    for ch in gh:
        idx = _BASE32.index(ch)
        for bit in [16, 8, 4, 2, 1]:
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


def geohash_neighbors(gh: str) -> list:
    """Return the 8 neighboring geohash cells."""
    s, w, n, e = geohash_bounds(gh)
    lat_step = (n - s) / 2
    lon_step = (e - w) / 2
    center_lat = (s + n) / 2
    center_lon = (w + e) / 2

    offsets = [
        (-1, -1), (-1, 0), (-1, 1),
        (0, -1),           (0, 1),
        (1, -1),  (1, 0),  (1, 1),
    ]
    result = []
    for dlat, dlon in offsets:
        nlat = center_lat + dlat * (n - s)
        nlon = center_lon + dlon * (e - w)
        result.append(geohash_encode(nlat, nlon, len(gh)))
    return result


# ── Haversine distance ──────────────────────────────────────────────────────

def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in meters."""
    R = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


# ── OSM Overpass query ──────────────────────────────────────────────────────

OVERPASS_URL = "https://overpass-api.de/api/interpreter"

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

TYPE_MAP = {
    "park": "park",
    "garden": "garden",
    "pitch": "pitch",
    "pedestrian": "pedestrian",
    "footway": "footway",
    "path": "path",
    "marketplace": "marketplace",
}

# Priority order for spacing conflicts — higher priority keeps the base
TYPE_PRIORITY = {
    "park": 0,
    "garden": 1,
    "pitch": 2,
    "pedestrian": 3,
    "marketplace": 4,
    "footway": 5,
    "path": 6,
}

MIN_SPACING_M = 200
SCHOOL_EXCLUSION_M = 200
MAX_BASES_PER_CELL = 500

SCHOOL_QUERY_TEMPLATE = (
    '[out:json][timeout:30];'
    '('
    'way["amenity"="school"]({south},{west},{north},{east});'
    'relation["amenity"="school"]({south},{west},{north},{east});'
    'node["amenity"="school"]({south},{west},{north},{east});'
    ');'
    'out center;'
)


def query_schools(south: float, west: float, north: float, east: float) -> list:
    """Query Overpass for schools within bbox. Returns list of (lat, lon)."""
    # Expand bbox by ~250m to catch schools just outside the cell boundary
    dlat = 0.0025
    dlon = 0.003
    query = SCHOOL_QUERY_TEMPLATE.format(
        south=south - dlat, west=west - dlon,
        north=north + dlat, east=east + dlon,
    )
    try:
        resp = requests.get(
            OVERPASS_URL,
            params={"data": query},
            headers={"Accept": "*/*", "User-Agent": "Terra/1.0"},
            timeout=30,
        )
        if resp.status_code != 200:
            return []
        elements = resp.json().get("elements", [])
        schools = []
        for el in elements:
            if el["type"] == "node":
                schools.append((el["lat"], el["lon"]))
            elif "center" in el:
                schools.append((el["center"]["lat"], el["center"]["lon"]))
        print(f"  Found {len(schools)} schools in exclusion zone")
        return schools
    except Exception:
        return []


def filter_near_schools(candidates: list, schools: list) -> list:
    """Remove candidates within SCHOOL_EXCLUSION_M of any school."""
    if not schools:
        return candidates
    filtered = []
    for c in candidates:
        near_school = False
        for slat, slon in schools:
            if haversine_m(c["lat"], c["lon"], slat, slon) < SCHOOL_EXCLUSION_M:
                near_school = True
                break
        if not near_school:
            filtered.append(c)
    rejected = len(candidates) - len(filtered)
    if rejected:
        print(f"  Rejected {rejected} candidates within {SCHOOL_EXCLUSION_M}m of a school")
    return filtered


def query_overpass(south: float, west: float, north: float, east: float) -> list:
    """Query Overpass API for candidate base features within bounding box."""
    query = OSM_QUERY_TEMPLATE.format(south=south, west=west, north=north, east=east)

    t0 = time.time()
    resp = requests.get(
        OVERPASS_URL,
        params={"data": query},
        headers={"Accept": "*/*", "User-Agent": "Terra/1.0"},
        timeout=90,
    )
    elapsed_ms = int((time.time() - t0) * 1000)

    if resp.status_code != 200:
        print(f"  Overpass API error: {resp.status_code} — {resp.text[:200]}", file=sys.stderr)
        return None  # None = API failure; [] = genuinely no features

    data = resp.json()
    elements = data.get("elements", [])
    print(f"  Overpass returned {len(elements)} elements in {elapsed_ms}ms")
    return elements


def extract_candidates(elements: list) -> list:
    """Extract candidate bases from Overpass elements."""
    candidates = []

    for el in elements:
        tags = el.get("tags", {})
        name = tags.get("name")
        if not name:
            continue

        # Skip private/indoor
        if tags.get("access") in ("private", "no"):
            continue
        if tags.get("indoor") == "yes":
            continue

        # Determine type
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

        # Get coordinates
        if el["type"] == "node":
            lat, lon = el["lat"], el["lon"]
        elif "center" in el:
            lat, lon = el["center"]["lat"], el["center"]["lon"]
        else:
            continue

        osm_type = el["type"][0]  # 'n', 'w', or 'r'
        osm_id = el["id"]

        candidates.append({
            "osm_type": osm_type,
            "osm_id": osm_id,
            "name": name[:100],  # cap name length
            "type": base_type,
            "lat": lat,
            "lon": lon,
            "priority": TYPE_PRIORITY.get(base_type, 99),
        })

    # Sort by priority (parks first)
    candidates.sort(key=lambda c: c["priority"])
    return candidates


def apply_spacing(candidates: list) -> list:
    """Apply 200m minimum spacing, keeping higher-priority bases."""
    accepted = []

    for c in candidates:
        if len(accepted) >= MAX_BASES_PER_CELL:
            break

        too_close = False
        for a in accepted:
            dist = haversine_m(c["lat"], c["lon"], a["lat"], a["lon"])
            if dist < MIN_SPACING_M:
                too_close = True
                break

        if not too_close:
            accepted.append(c)

    return accepted


# ── Database insertion ──────────────────────────────────────────────────────

def get_supabase_client():
    """Create a Supabase client using env vars."""
    try:
        from supabase import create_client
    except ImportError:
        print("ERROR: pip install supabase", file=sys.stderr)
        sys.exit(1)

    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_KEY")
    if not url or not key:
        # Try .env file
        env_path = os.path.join(os.path.dirname(__file__), "..", "backend", ".env")
        if os.path.exists(env_path):
            with open(env_path) as f:
                for line in f:
                    line = line.strip()
                    if "=" in line and not line.startswith("#"):
                        k, v = line.split("=", 1)
                        os.environ.setdefault(k.strip(), v.strip())
            url = os.environ.get("SUPABASE_URL")
            key = os.environ.get("SUPABASE_SERVICE_KEY")

    if not url or not key:
        print("ERROR: Set SUPABASE_URL and SUPABASE_SERVICE_KEY", file=sys.stderr)
        sys.exit(1)

    return create_client(url, key)


def get_current_season_id(db, city_id: Optional[str] = None) -> Optional[str]:
    """Get the current active season ID."""
    q = db.table("seasons").select("id").is_("ended_at", "null")
    if city_id:
        q = q.eq("city_id", city_id)
    result = q.order("season_num", desc=True).limit(1).execute()
    if result.data:
        return result.data[0]["id"]
    return None


def insert_bases(db, geohash: str, bases: list, season_id: str, query_ms: int, city_id: str = None) -> int:
    """Insert generated bases into the database. Returns count inserted."""
    if not bases:
        # Record empty region
        db.table("regions").upsert({
            "geohash": geohash,
            "season_id": season_id,
            "base_count": 0,
            "osm_query_ms": query_ms,
            "status": "empty",
        }).execute()
        return 0

    inserted = 0
    for b in bases:
        base_id = f"{geohash}-{b['osm_type']}{b['osm_id']}"

        # Check if base already exists (idempotent)
        existing = db.table("bases").select("id").eq("id", base_id).execute()
        if existing.data:
            continue

        # Insert base
        db.table("bases").insert({
            "id": base_id,
            "city_id": city_id,
            "name": b["name"],
            "type": b["type"],
            "location": f"SRID=4326;POINT({b['lon']} {b['lat']})",
            "status": "approved",
            "geohash4": geohash,
        }).execute()

        # Insert base_ownership (neutral)
        db.table("base_ownership").insert({
            "base_id": base_id,
            "season_id": season_id,
            "capture_bonus_pts": 50,
        }).execute()

        inserted += 1

    # Record region
    db.table("regions").upsert({
        "geohash": geohash,
        "season_id": season_id,
        "base_count": inserted,
        "osm_query_ms": query_ms,
        "status": "active",
    }).execute()

    return inserted


# ── Main ────────────────────────────────────────────────────────────────────

def generate_region(geohash: str, db=None, season_id: str = None, city_id: str = None) -> dict:
    """Generate bases for a single geohash-4 cell. Returns stats dict."""
    print(f"\nGenerating region: {geohash}")
    south, west, north, east = geohash_bounds(geohash)
    print(f"  Bounds: ({south:.4f}, {west:.4f}) to ({north:.4f}, {east:.4f})")

    if db is None:
        db = get_supabase_client()

    if season_id is None:
        season_id = get_current_season_id(db)
        if not season_id:
            print("  ERROR: No active season found", file=sys.stderr)
            return {"geohash": geohash, "status": "error", "error": "no_season"}

    # Check if already generated
    existing = (
        db.table("regions")
        .select("geohash, status, base_count")
        .eq("geohash", geohash)
        .eq("season_id", season_id)
        .execute()
    )
    if existing.data:
        r = existing.data[0]
        print(f"  Already generated: {r['base_count']} bases ({r['status']})")
        return {"geohash": geohash, "status": "already_exists", "base_count": r["base_count"]}

    # Query Overpass
    t0 = time.time()
    try:
        elements = query_overpass(south, west, north, east)
    except Exception as e:
        elements = None
        print(f"  Overpass request raised: {e}", file=sys.stderr)
    query_ms = int((time.time() - t0) * 1000)

    if elements is None:
        # API failure (rate limit, timeout) — mark 'failed' so it retries later.
        # Never mark 'empty' here: that would permanently kill generation for
        # this cell for the whole season.
        db.table("regions").upsert({
            "geohash": geohash,
            "season_id": season_id,
            "base_count": 0,
            "osm_query_ms": query_ms,
            "status": "failed",
        }).execute()
        print(f"  Overpass failed — region marked 'failed' (will retry)")
        return {"geohash": geohash, "status": "failed", "base_count": 0}

    if not elements:
        insert_bases(db, geohash, [], season_id, query_ms, city_id)
        print(f"  No OSM features found — region marked empty")
        return {"geohash": geohash, "status": "empty", "base_count": 0}

    # Extract and filter
    candidates = extract_candidates(elements)
    print(f"  {len(candidates)} named candidates after filtering")

    # Exclude candidates near schools (primary, high school, etc.)
    schools = query_schools(south, west, north, east)
    candidates = filter_near_schools(candidates, schools)

    # Apply spacing
    accepted = apply_spacing(candidates)
    print(f"  {len(accepted)} bases after 200m spacing (max {MAX_BASES_PER_CELL})")

    # Insert
    count = insert_bases(db, geohash, accepted, season_id, query_ms, city_id)
    print(f"  Inserted {count} new bases")

    return {"geohash": geohash, "status": "active", "base_count": count}


def main():
    parser = argparse.ArgumentParser(description="Generate Terra bases from OSM data")
    parser.add_argument("--geohash", type=str, help="Geohash-4 cell to generate")
    parser.add_argument("--lat", type=float, help="Latitude (auto-computes geohash)")
    parser.add_argument("--lon", type=float, help="Longitude (auto-computes geohash)")
    parser.add_argument("--neighbors", action="store_true",
                        help="Also generate 8 neighboring cells")
    parser.add_argument("--dry-run", action="store_true",
                        help="Query OSM but don't write to DB")
    args = parser.parse_args()

    if args.geohash:
        gh = args.geohash
    elif args.lat is not None and args.lon is not None:
        gh = geohash_encode(args.lat, args.lon, 4)
        print(f"Computed geohash-4: {gh} for ({args.lat}, {args.lon})")
    else:
        parser.error("Provide --geohash or --lat/--lon")
        return

    cells = [gh]
    if args.neighbors:
        cells.extend(geohash_neighbors(gh))
        print(f"Generating {len(cells)} cells: {', '.join(cells)}")

    if args.dry_run:
        for cell in cells:
            south, west, north, east = geohash_bounds(cell)
            print(f"\n[DRY RUN] Cell {cell}: ({south:.4f},{west:.4f}) to ({north:.4f},{east:.4f})")
            elements = query_overpass(south, west, north, east)
            candidates = extract_candidates(elements)
            schools = query_schools(south, west, north, east)
            candidates = filter_near_schools(candidates, schools)
            accepted = apply_spacing(candidates)
            print(f"  Would create {len(accepted)} bases:")
            for b in accepted[:10]:
                print(f"    {b['type']:12s} {b['name'][:40]:40s} ({b['lat']:.5f}, {b['lon']:.5f})")
            if len(accepted) > 10:
                print(f"    ... and {len(accepted) - 10} more")
        return

    db = get_supabase_client()

    # Find the nearest city for these coordinates to assign city_id and season
    nearest_city_id = None
    if args.lat is not None and args.lon is not None:
        cities = db.table("cities").select("id, lat, lon").execute().data or []
        georef = [c for c in cities if c.get("lat") is not None]
        if georef:
            import math
            def _hav(la1, lo1, la2, lo2):
                R = 6371.0
                p1, p2 = math.radians(la1), math.radians(la2)
                dp, dl = math.radians(la2 - la1), math.radians(lo2 - lo1)
                a = math.sin(dp/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2
                return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))
            nearest = min(georef, key=lambda c: _hav(args.lat, args.lon, c["lat"], c["lon"]))
            nearest_city_id = nearest["id"]

    # Use the nearest city's season, or fall back to any active season
    season_id = None
    if nearest_city_id:
        season_id = get_current_season_id(db, nearest_city_id)
    if not season_id:
        season_id = get_current_season_id(db)
    if not season_id:
        print("ERROR: No active season. Create one first.", file=sys.stderr)
        sys.exit(1)

    total = 0
    for cell in cells:
        result = generate_region(cell, db, season_id, nearest_city_id)
        total += result.get("base_count", 0)
        # Rate limit Overpass API (1 req/sec for free tier)
        if len(cells) > 1:
            time.sleep(1.5)

    print(f"\nDone. {total} total bases across {len(cells)} cells.")


if __name__ == "__main__":
    main()
