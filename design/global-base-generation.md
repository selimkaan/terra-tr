# Terra -- Global Base Generation System

_Season-stable, on-demand base placement for worldwide coverage._

---

## Overview

Bases are generated from OpenStreetMap data, organized by geohash grid cells, and
stable for the duration of a season (1 calendar month). When a player opens the app
in an area with no bases, the system generates them on the fly. Players can flag bad
bases for removal.

---

## 1. Geohash Grid Cells

The world is divided into **geohash cells at precision 4** (~20km x 20km). Each cell
is the unit of base generation.

| Precision | Cell size | Use case |
|-----------|-----------|----------|
| 4 | ~20km x 20km | Generation unit — one OSM query per cell |
| 5 | ~5km x 5km | Too small — too many cells, too many API calls |
| 6 | ~1km x 1km | Way too small |

Why precision 4: A single Overpass API query covers the full cell. The player's 5km
visible radius overlaps 1-4 cells. Generating at 20km means one generation covers a
typical metro area in 4-9 cells.

### Region Record

```
regions (
  geohash      TEXT PRIMARY KEY,       -- e.g. "9q9j" (precision 4)
  season_id    UUID REFERENCES seasons(id),
  generated_at TIMESTAMPTZ,
  base_count   INT,                    -- how many bases were created
  osm_query_ms INT,                    -- generation performance tracking
  status       TEXT DEFAULT 'active'   -- 'active' | 'failed' | 'empty'
)
```

A region is generated once per season. If a region already exists for the current
season, no regeneration occurs.

---

## 2. Base Generation Pipeline

### Trigger: On-Demand Activation

When `GET /v1/bases?lat=X&lon=Y` is called and the player's location falls in a
geohash cell with no region record for the current season:

1. Compute geohash-4 for `(lat, lon)` — e.g. `"9q9j"`
2. Also compute adjacent cells (8 neighbors) for the player's 5km radius
3. For each cell without a current-season region record:
   a. Query Overpass API for OSM features
   b. Filter and space bases (200m minimum)
   c. Insert bases + base_ownership rows
   d. Create region record

### OSM Query (Overpass API)

```
[out:json][timeout:30];
(
  way["leisure"="park"]({{bbox}});
  way["leisure"="garden"]({{bbox}});
  way["highway"="pedestrian"]["name"]({{bbox}});
  way["highway"="footway"]["name"]({{bbox}});
  way["highway"="path"]["name"]({{bbox}});
  way["amenity"="marketplace"]({{bbox}});
  relation["leisure"="park"]({{bbox}});
);
out center;
```

The `{{bbox}}` is the geohash cell's bounding box (south,west,north,east).

### Filtering Rules

1. **Must have a name** — `tags.name` must exist (unnamed features are excluded)
2. **Must be public** — exclude `access=private`, `access=no`
3. **Must be outdoor** — exclude `indoor=yes`
4. **Must be approved type** — only park, garden, pedestrian, footway, path, marketplace
5. **Minimum spacing** — 200m between any two bases within the cell
6. **Maximum density** — cap at 60 bases per geohash-4 cell (~20km x 20km)

### Spacing Algorithm

1. Sort candidates by priority: parks first, then gardens, then pedestrian/paths
2. For each candidate, check distance to all already-accepted bases
3. If closest accepted base is < 200m, skip this candidate
4. Accept until cell cap (60) is reached

### Base ID Generation

Deterministic IDs based on geohash + OSM ID:
```
base_id = f"{geohash}-{osm_type[0]}{osm_id}"
# e.g. "9q9j-w12345678" (way 12345678 in cell 9q9j)
```

This ensures the same OSM feature always gets the same base ID, preventing
duplicates if generation runs twice.

### Coordinate Extraction

- Ways and relations: use the `center` point from Overpass (centroid)
- Nodes: use the node's lat/lon directly

---

## 3. Season Stability

**Bases generated for a season persist until season reset.**

- Region records track which season they were generated for
- At season reset (`run_season_reset`), all base_ownership is cleared but bases
  themselves persist
- At the START of a new season, regions are NOT automatically regenerated — they
  regenerate lazily when a player visits that area
- This means a region could have slightly different bases across seasons (if OSM
  data changed), which is fine and adds variety

### What changes between seasons

| Component | Reset? |
|-----------|--------|
| base_ownership (team, points, streak) | Yes — all neutral |
| bases (location, name, type) | No — persist until re-generated |
| regions (geohash record) | Yes — cleared, forcing lazy re-generation |
| leaderboards | Yes — reset to zero |
| capture_bonus_pts | Yes — reset to 50 |

---

## 4. Player Base Loading

### Primary Query: Nearby Bases

```
GET /v1/bases?lat=37.44&lon=-122.14&radius_m=5000
```

1. Compute geohash-4 cells that overlap the player's radius
2. For any cells without current-season regions, trigger generation (async or inline)
3. Query `bases` + `base_ownership` using `ST_DWithin(location, point, radius)`
4. Return bases with ownership info

**No `city_id` required.** The query is purely spatial.

### Secondary Query: Owned Bases (far away)

```
GET /v1/bases/owned
```

Returns all bases where `captured_by = player_id` or `team_id = player.team_id`,
regardless of distance. These appear on the map as "your holdings" even when the
player is in a different area (e.g., traveling).

### Caching

- Server-side: 30s TTL cache keyed by `{geohash4}:{lat_grid}:{lon_grid}`
- No change from current caching strategy
- Region generation is cached by `(geohash, season_id)` — never runs twice

---

## 5. City Model Changes

### What happens to `city_id`?

`city_id` is **kept but becomes optional** for base loading. Its remaining uses:

| Use | Change |
|-----|--------|
| Base loading | Removed — uses GPS radius instead |
| Leaderboard scope | Changed — uses 5km district around player GPS |
| Timezone for capture window | Changed — derive from player's GPS coordinates |
| Season reset | Changed — global reset, not per-city |
| Morning summary | Changed — uses player's last known location |

### Player city_id

- Still set at bootstrap for backward compatibility
- Used for timezone detection (reverse geocoded at bootstrap)
- NOT used for base filtering anymore
- Players can update their city_id by calling a new endpoint when they move

### Backward Compatibility

- Existing Palo Alto bases (`pa-001` through `pa-044`) remain in the DB
- They have `city_id = 'palo-alto-ca'` which still works
- New globally-generated bases have `city_id` set to a generated value based on
  reverse geocoding (e.g., `"london-gb"`, `"tokyo-jp"`) or NULL
- The `list_bases` endpoint accepts `city_id` as optional — if omitted, uses
  pure spatial query

---

## 6. Base Flagging (Crowd Reports)

### Table

```
base_flags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  base_id     TEXT NOT NULL REFERENCES bases(id),
  player_id   UUID NOT NULL REFERENCES players(id),
  reason      TEXT NOT NULL CHECK (reason IN (
    'inaccessible', 'private', 'unsafe', 'duplicate', 'wrong_location', 'other'
  )),
  comment     TEXT,                     -- optional free text (max 200 chars)
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  reviewed    BOOLEAN DEFAULT FALSE,
  UNIQUE (base_id, player_id)          -- one flag per player per base
)
```

### Flag Thresholds

| Flags | Action |
|-------|--------|
| 1 | Recorded, no action |
| 3 | Base hidden from map (status = 'flagged'), admin notified |
| 5+ | Base auto-rejected (status = 'rejected') |

### Endpoints

```
POST /v1/bases/{base_id}/flag   { reason, comment? }
GET  /v1/admin/bases/flagged    (admin: list flagged bases with flag counts)
POST /v1/admin/bases/{id}/dismiss-flags  (admin: clear flags, re-approve)
```

---

## 7. Performance Considerations

### Overpass API Rate Limits

- Free Overpass API: ~10,000 requests/day, 2 concurrent
- Each geohash-4 cell = 1 request
- A new player in an unseeded area triggers 1-9 requests (center + neighbors)
- With 1000 DAU globally, expect ~50-100 new regions/day (most players are in
  already-seeded areas)
- For scale: use a self-hosted Overpass instance or cache OSM extracts

### Database Scale

- 60 bases per geohash-4 cell, ~500,000 land cells worldwide = 30M potential bases
- In practice: only seeded where players are, expect 10K-100K bases in year 1
- PostGIS GIST index handles millions of points efficiently
- `ST_DWithin` on geography column with GIST index is O(log n)

### Generation Latency

- Overpass query: 1-5 seconds per cell
- Filtering + spacing: <100ms
- DB insert: <200ms for 60 bases
- Total: 2-6 seconds for a new region

**UX handling:** Show "Discovering bases in your area..." loading state while
generation runs. Cache aggressively — second visit is instant.

---

## 8. Implementation Order

1. **Migration:** `regions` table, `base_flags` table, make `city_id` optional
2. **OSM generator script:** `tools/generate_region.py` — takes geohash, queries
   Overpass, inserts bases
3. **Backend endpoint:** Update `list_bases` to work without `city_id`, trigger
   on-demand generation
4. **Backend endpoint:** `POST /v1/bases/{id}/flag` for crowd reports
5. **Backend endpoint:** `GET /v1/bases/owned` for far-away holdings
6. **Mobile:** Remove `city_id` from `basesApi.list()`, add flag UI, add "your
   holdings" section
7. **Season reset:** Clear region records so bases regenerate next season
