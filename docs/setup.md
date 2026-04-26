# Terra — Local Setup

## Prerequisites

- Node.js 20+
- Python 3.11+
- Expo CLI (`npm install -g expo-cli`)
- Supabase account (free tier works)
- Mapbox account (free tier works)

---

## 1. Supabase

1. Create a new project at [supabase.com](https://supabase.com)
2. Enable the **PostGIS** and **pg_cron** extensions (Database → Extensions)
3. Run migrations in order via SQL Editor:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_seed_palo_alto.sql`
   - `supabase/migrations/003_cron_jobs.sql`
   - `supabase/migrations/004_rpc_functions.sql`
   - `supabase/migrations/005_push_tokens.sql`
4. Copy your **Project URL** and **Service Role Key** (Settings → API)
5. Enable **Realtime** on these tables (Database → Replication):
   - `base_ownership`
   - `team_chat_messages`

---

## 2. Mapbox

1. Create account at [mapbox.com](https://mapbox.com)
2. Copy your **public access token** (default token works for development)

---

## 3. Backend

```bash
cd backend
cp .env.example .env
# Fill in: SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY, JWT_SECRET
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Verify: `curl http://localhost:8000/health` → `{"status": "ok"}`

---

## 4. Mobile

```bash
cd mobile
cp .env.example .env
# Fill in: EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY
# Fill in: EXPO_PUBLIC_API_URL=http://localhost:8000
# Fill in: EXPO_PUBLIC_MAPBOX_TOKEN=pk.your-token
npm install
npx expo start
```

Scan QR code with Expo Go (iOS/Android) or press `i` for iOS simulator.

---

## Architecture

```
Player launches app
  → Supabase anonymous sign-in
  → POST /v1/players/bootstrap (creates player record)
  → FTUE: map tooltip → walk to base → capture → celebrate → create account

Map screen
  → GET /v1/bases?city_id=palo-alto-ca&lat=...&lon=...
  → Mapbox dark map with colored base circles
  → Tap base → BasePanelSheet
  → Capture → POST /v1/capture/start
             → heartbeat every 5s (accelerometer confirms walking)
             → POST /v1/capture/complete when 3min walked

Points
  → pg_cron hourly tick: 1pt per held base + corridor bonus
  → Capture: +50pts base, +20pts stronghold bonus
  → Visit: +25pts per base per day (5min dwell, max 3/day)

Season
  → Monthly reset on 1st: base ownership resets, season points reset
  → Trophies awarded before reset (permanent)
```

---

## Key Design Decisions

See `design/design-decisions.md` for all 19 sections.
Key constraints: 08:00–20:00 capture window, 24hr lock, 5 tokens/day, team max 5.
