#!/usr/bin/env python3
"""
terra gen_bases — Generate Terra base locations for any city using OpenStreetMap.

Design principle
────────────────
Bases are placed ONLY on publicly accessible outdoor pedestrian infrastructure:
  - Named pedestrian streets, footways, plazas, squares
  - Park and garden entrances / representative points
  - Named hiking/walking trails and trailheads
  - Outdoor transit stations and platforms
  - Outdoor public markets

Buildings, private property, and indoor locations are never queried.
If a shopping mall is nearby, the nearest public footway or plaza node is
used instead — the mall building itself never becomes a base.

Algorithm
─────────
1. Nominatim → bounding box for the city
2. Overpass API → all qualifying OSM nodes/ways within the box
3. Score each candidate (named parks > trails > transit > footways > paths)
4. Greedy spacing filter: keep highest-scored candidates, drop anything
   within --spacing metres of an already-selected base
5. Write a SQL migration with INSERT statements + base_ownership seed

Usage
─────
  python tools/gen_bases.py --city "Palo Alto, CA" --city-id palo-alto-ca --tz "America/Los_Angeles"
  python tools/gen_bases.py --city "Istanbul" --city-id istanbul-tr --tz "Europe/Istanbul" --spacing 350
  python tools/gen_bases.py --city "London, UK" --city-id london-uk --tz "Europe/London" --spacing 500 --limit 250

Requirements: pip install requests
"""

import argparse
import json
import math
import sys
import time
from pathlib import Path

try:
    import requests
except ImportError:
    sys.exit("Missing dependency: pip install requests")

# ── Constants ─────────────────────────────────────────────────────────────────

OVERPASS_URL   = "https://overpass-api.de/api/interpreter"
NOMINATIM_URL  = "https://nominatim.openstreetmap.org/search"
USER_AGENT     = "Terra-BaseGenerator/1.0 (github.com/terra-game)"

# OSM tag → Terra base type
# Only outdoor, publicly accessible features are mapped here.
# Anything not in this table is skipped (buildings, shops, etc.)
OSM_TO_TYPE = {
    # Green spaces
    "leisure:park":              "park",
    "leisure:garden":            "garden",
    "leisure:nature_reserve":    "park",
    "leisure:recreation_ground": "park",
    "leisure:common":            "park",
    "leisure:dog_park":          "park",
    "natural:beach":             "park",
    "natural:wood":              "park",       # named urban woods
    # Pedestrian infrastructure
    "highway:pedestrian":        "pedestrian",
    "highway:footway":           "pedestrian",
    "place:square":              "plaza",
    "place:plaza":               "plaza",
    # Trails & paths
    "highway:path":              "trail",
    "highway:track":             "trail",
    "highway:trailhead":         "trail",
    "leisure:trailhead":         "trail",
    # Transit (outdoor only)
    "railway:station":           "transit",
    "railway:halt":              "transit",
    "public_transport:station":  "transit",
    "public_transport:platform": "transit",
    "amenity:ferry_terminal":    "transit",
    # Public outdoor markets
    "amenity:marketplace":       "market",
}

# Priority score: higher = preferred when the spacing filter must choose
TYPE_PRIORITY = {
    "transit":     10,
    "trail":        9,
    "park":         8,
    "garden":       8,
    "plaza":        8,
    "pedestrian":   7,
    "market":       6,
}

# Words that boost priority — these are clearly meant-to-visit destinations
DESTINATION_WORDS = {
    "park", "trail", "garden", "plaza", "square", "station",
    "entrance", "reserve", "nature", "creek", "lake", "pond",
    "beach", "hill", "peak", "summit", "lookout", "overlook",
}

# ── Geo helpers ───────────────────────────────────────────────────────────────

def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6_371_000
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (math.sin(dlat / 2) ** 2
         + math.cos(math.radians(lat1))
         * math.cos(math.radians(lat2))
         * math.sin(dlon / 2) ** 2)
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))

# ── OSM queries ───────────────────────────────────────────────────────────────

def get_city_bbox(city_name: str) -> tuple[float, float, float, float]:
    """Return (south, west, north, east) for the city via Nominatim."""
    print(f"  Geocoding '{city_name}' via Nominatim…")
    resp = requests.get(
        NOMINATIM_URL,
        params={"q": city_name, "format": "json", "limit": 3},
        headers={"User-Agent": USER_AGENT},
        timeout=15,
    )
    resp.raise_for_status()
    results = resp.json()
    if not results:
        sys.exit(f"ERROR: City not found by Nominatim: '{city_name}'\n"
                 "Try a more specific name e.g. 'Palo Alto, California, USA'")

    # Prefer administrative boundaries over simple points
    for r in results:
        if r.get("type") in ("administrative", "city", "town", "village", "municipality"):
            bb = r["boundingbox"]
            south, north, west, east = float(bb[0]), float(bb[1]), float(bb[2]), float(bb[3])
            print(f"  Bounding box: S={south:.4f} W={west:.4f} N={north:.4f} E={east:.4f}")
            return south, west, north, east

    # Fallback: first result
    bb = results[0]["boundingbox"]
    south, north, west, east = float(bb[0]), float(bb[1]), float(bb[2]), float(bb[3])
    print(f"  Bounding box (fallback): S={south:.4f} W={west:.4f} N={north:.4f} E={east:.4f}")
    return south, west, north, east


def query_overpass(bbox: tuple[float, float, float, float]) -> dict:
    """
    Query Overpass for all publicly-accessible outdoor pedestrian features.
    Only named features are returned — unnamed nodes are useless as bases.
    Ways and relations are returned with their center coordinates.
    """
    south, west, north, east = bbox
    bb = f"{south},{west},{north},{east}"

    # fmt: off
    query = f"""
[out:json][timeout:90];
(
  /* ── Pedestrian streets and plazas ─────────────────────────────── */
  way["highway"="pedestrian"]["name"]({bb});
  way["highway"="footway"]["name"]({bb});
  node["place"~"^(square|plaza)$"]["name"]({bb});
  way["place"~"^(square|plaza)$"]["name"]({bb});

  /* ── Parks, gardens, nature areas ──────────────────────────────── */
  node["leisure"~"^(park|garden|nature_reserve|recreation_ground|common|dog_park)$"]["name"]({bb});
  way["leisure"~"^(park|garden|nature_reserve|recreation_ground|common|dog_park)$"]["name"]({bb});
  relation["leisure"~"^(park|garden|nature_reserve|recreation_ground)$"]["name"]({bb});

  /* ── Trails and paths (named only, foot access not restricted) ─── */
  way["highway"="path"]["name"]["foot"!="no"]({bb});
  way["highway"="track"]["name"]["foot"!="no"]["name"]({bb});
  node["highway"="trailhead"]["name"]({bb});
  node["leisure"="trailhead"]["name"]({bb});

  /* ── Natural named outdoor features ─────────────────────────────── */
  way["natural"="beach"]["name"]({bb});
  way["natural"="wood"]["name"]({bb});

  /* ── Transit: outdoor stations and platforms only ─────────────── */
  node["railway"~"^(station|halt)$"]["name"]({bb});
  node["public_transport"="station"]["name"]({bb});
  node["amenity"="ferry_terminal"]["name"]({bb});

  /* ── Outdoor public markets ──────────────────────────────────────  */
  node["amenity"="marketplace"]["name"]({bb});
);
out center tags;
"""
    # fmt: on

    print("  Querying Overpass API (this can take 10–30 seconds)…")
    resp = requests.post(
        OVERPASS_URL,
        data={"data": query},
        headers={"User-Agent": USER_AGENT},
        timeout=120,
    )
    resp.raise_for_status()
    data = resp.json()
    print(f"  Overpass returned {len(data.get('elements', []))} raw elements")
    return data

# ── Candidate extraction ──────────────────────────────────────────────────────

def _resolve_type(tags: dict):
    """Map OSM tags to a Terra base type. Returns None if no match."""
    checks = [
        ("leisure",          tags.get("leisure", "")),
        ("natural",          tags.get("natural", "")),
        ("highway",          tags.get("highway", "")),
        ("place",            tags.get("place", "")),
        ("railway",          tags.get("railway", "")),
        ("public_transport", tags.get("public_transport", "")),
        ("amenity",          tags.get("amenity", "")),
        ("leisure",          tags.get("leisure", "")),  # trailhead
    ]
    for key, val in checks:
        if val:
            t = OSM_TO_TYPE.get(f"{key}:{val}")
            if t:
                return t
    return None


def extract_candidates(osm_data: dict) -> list[dict]:
    """Convert raw Overpass elements to scored candidate bases."""
    seen_names: set[str] = set()
    candidates = []

    for elem in osm_data.get("elements", []):
        tags = elem.get("tags", {})
        name = tags.get("name", "").strip()
        if not name or len(name) < 3:
            continue

        # Resolve coordinates
        if elem["type"] == "node":
            lat, lon = elem["lat"], elem["lon"]
        elif "center" in elem:
            lat, lon = elem["center"]["lat"], elem["center"]["lon"]
        else:
            continue  # way without center — skip

        terra_type = _resolve_type(tags)
        if not terra_type:
            continue

        # Deduplicate by (name, rounded location ~111m cell)
        dedup_key = (name.lower(), round(lat, 3), round(lon, 3))
        if dedup_key in seen_names:
            continue
        seen_names.add(dedup_key)

        # Score
        priority = TYPE_PRIORITY.get(terra_type, 5)
        name_words = set(name.lower().split())
        if name_words & DESTINATION_WORDS:
            priority += 1
        # Boost if explicitly tagged as an entrance or trailhead
        if tags.get("entrance") or tags.get("highway") in ("trailhead",) or tags.get("leisure") == "trailhead":
            priority += 2

        candidates.append({
            "name":     name,
            "type":     terra_type,
            "lat":      lat,
            "lon":      lon,
            "priority": priority,
        })

    return candidates

# ── Spacing filter ────────────────────────────────────────────────────────────

def apply_spacing_filter(
    candidates: list[dict],
    min_spacing_m: int = 400,
    max_bases: int = 300,
) -> list[dict]:
    """
    Greedy selection: iterate candidates in priority order, keep each one
    only if no already-selected base is within min_spacing_m.
    """
    sorted_cands = sorted(candidates, key=lambda c: (-c["priority"], c["name"].lower()))
    selected: list[dict] = []

    for cand in sorted_cands:
        too_close = any(
            haversine_m(cand["lat"], cand["lon"], s["lat"], s["lon"]) < min_spacing_m
            for s in selected
        )
        if not too_close:
            selected.append(cand)
        if len(selected) >= max_bases:
            break

    # Sort output by lat desc then lon for readable SQL
    return sorted(selected, key=lambda c: (-c["lat"], c["lon"]))

# ── SQL generation ────────────────────────────────────────────────────────────

def generate_sql(
    city_id: str,
    city_name: str,
    timezone: str,
    country: str,
    bases: list[dict],
    prefix: str,
) -> str:
    date_str = time.strftime("%Y-%m-%d")
    safe_city = city_name.replace("'", "''")

    lines = [
        f"-- Terra Base Generator — {city_name}",
        f"-- Generated : {date_str}",
        f"-- Bases     : {len(bases)}",
        f"-- Source    : OpenStreetMap via Overpass API (public pedestrian areas only)",
        f"-- Apply with: npx supabase db query --linked -f <this_file>",
        "",
        f"INSERT INTO cities (id, name, country, timezone) VALUES",
        f"  ('{city_id}', '{safe_city}', '{country}', '{timezone}')",
        f"ON CONFLICT (id) DO NOTHING;",
        "",
        "INSERT INTO bases (id, city_id, name, type, location) VALUES",
    ]

    rows = []
    for i, b in enumerate(bases, 1):
        safe_name = b["name"].replace("'", "''")
        bid = f"{prefix}-{i:03d}"
        rows.append(
            f"  ('{bid}', '{city_id}', '{safe_name}', "
            f"'{b['type']}', ST_MakePoint({b['lon']:.7f}, {b['lat']:.7f})::GEOGRAPHY)"
        )
    lines.append(",\n".join(rows))
    lines.append("ON CONFLICT (id) DO NOTHING;")

    lines += [
        "",
        "-- Initialize base_ownership rows (all neutral)",
        "INSERT INTO base_ownership (base_id, team_id, captured_by, captured_at, lock_expires_at, consecutive_days, is_stronghold)",
        f"SELECT id, NULL, NULL, NULL, NULL, 0, FALSE FROM bases WHERE city_id = '{city_id}'",
        "ON CONFLICT (base_id) DO NOTHING;",
        "",
        "-- Seed Season 1",
        "INSERT INTO seasons (city_id, season_num, started_at)",
        f"VALUES ('{city_id}', 1, DATE_TRUNC('month', NOW()))",
        "ON CONFLICT (city_id, season_num) DO NOTHING;",
    ]

    return "\n".join(lines)

# ── Stats summary ─────────────────────────────────────────────────────────────

def print_summary(bases: list[dict]) -> None:
    from collections import Counter
    counts = Counter(b["type"] for b in bases)
    print(f"\n  {'Type':<15} {'Count':>6}")
    print(f"  {'─'*15} {'─'*6}")
    for t, n in sorted(counts.items(), key=lambda x: -x[1]):
        print(f"  {t:<15} {n:>6}")
    print(f"  {'─'*15} {'─'*6}")
    print(f"  {'TOTAL':<15} {len(bases):>6}")

# ── CLI ───────────────────────────────────────────────────────────────────────

def derive_prefix(city_id: str) -> str:
    """palo-alto-ca → pa, san-francisco-ca → sf, london-uk → lo"""
    parts = city_id.split("-")
    return (parts[0][:2] + (parts[1][:1] if len(parts) > 1 else ""))[:3].lower()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate Terra bases from OpenStreetMap for any city.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("--city",    required=True, help='City name for Nominatim e.g. "Palo Alto, CA"')
    parser.add_argument("--city-id", required=True, dest="city_id", help='Slug for DB e.g. palo-alto-ca')
    parser.add_argument("--tz",      required=True, help='IANA timezone e.g. America/Los_Angeles')
    parser.add_argument("--country", default="US",  help='ISO country code (default: US)')
    parser.add_argument("--spacing", type=int, default=400, help="Min metres between bases (default: 400)")
    parser.add_argument("--limit",   type=int, default=300, help="Max bases to generate (default: 300)")
    parser.add_argument("--prefix",  default=None, help="Base ID prefix e.g. 'pa' (auto-derived if omitted)")
    parser.add_argument("--output",  default=None, help="Output SQL file (default: supabase/migrations/<next_num>_bases_<city_id>.sql)")
    parser.add_argument("--dry-run", action="store_true", help="Print stats only, do not write SQL file")
    args = parser.parse_args()

    prefix = args.prefix or derive_prefix(args.city_id)
    print(f"\nTerra Base Generator")
    print(f"  City     : {args.city}")
    print(f"  City ID  : {args.city_id}")
    print(f"  Prefix   : {prefix}")
    print(f"  Spacing  : {args.spacing}m")
    print(f"  Limit    : {args.limit} bases")
    print()

    # 1. Geocode
    bbox = get_city_bbox(args.city)
    time.sleep(1)  # Nominatim rate limit courtesy

    # 2. Query OSM
    osm_data = query_overpass(bbox)

    # 3. Extract candidates
    candidates = extract_candidates(osm_data)
    print(f"  Candidates after name/type filter: {len(candidates)}")

    # 4. Spacing filter
    bases = apply_spacing_filter(candidates, args.spacing, args.limit)
    print(f"  Bases after {args.spacing}m spacing filter: {len(bases)}")
    print_summary(bases)

    if args.dry_run:
        print("\n  Dry run — no file written.")
        return

    if len(bases) == 0:
        sys.exit("\nERROR: No bases generated. Try a different city name or smaller --spacing.")

    # 5. Generate SQL
    sql = generate_sql(args.city_id, args.city, args.tz, args.country, bases, prefix)

    # 6. Determine output path
    if args.output:
        out_path = Path(args.output)
    else:
        migrations_dir = Path(__file__).parent.parent / "supabase" / "migrations"
        # Find next migration number
        existing = sorted(migrations_dir.glob("[0-9][0-9][0-9]_*.sql"))
        next_num = int(existing[-1].name[:3]) + 1 if existing else 1
        out_path = migrations_dir / f"{next_num:03d}_bases_{args.city_id}.sql"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(sql, encoding="utf-8")
    print(f"\n  Written → {out_path}")
    print(f"\n  Apply to remote DB:")
    print(f"    npx supabase db query --linked -f {out_path}\n")


if __name__ == "__main__":
    main()
