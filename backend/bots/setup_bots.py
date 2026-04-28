#!/usr/bin/env python3
"""
Terra Bot Setup — run once to create 20 bot accounts in your real Supabase project.

Usage:
    cd /Users/ahmetakbiyik/terra/backend
    source .venv/bin/activate
    python bots/setup_bots.py

Requires env vars (same as backend):
    SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY

If a .env file exists in backend/ it will be loaded automatically.
Re-running is safe — existing bots are skipped.
"""

import json
import os
import sys
from pathlib import Path
from dotenv import load_dotenv

# Load .env from backend/ if present
load_dotenv(Path(__file__).parent.parent / ".env")

SUPABASE_URL     = os.environ.get("SUPABASE_URL") or os.environ.get("supabase_url")
SERVICE_KEY      = os.environ.get("SUPABASE_SERVICE_KEY") or os.environ.get("supabase_service_key")
ANON_KEY         = os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("supabase_anon_key")

if not all([SUPABASE_URL, SERVICE_KEY, ANON_KEY]):
    sys.exit(
        "ERROR: Missing env vars.\n"
        "Need: SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY\n"
        "These are the same vars your backend uses."
    )

from supabase import create_client  # noqa: E402 — import after env check

CITY_ID    = "palo-alto-ca"
STATE_FILE = Path(__file__).parent / "bot_state.json"

# ── Team definitions ──────────────────────────────────────────────────────────
TEAM_DEFS = [
    {"name": "Alpha Squad",  "color": "#E53935"},
    {"name": "Beta Force",   "color": "#1E88E5"},
    {"name": "Gamma Strike", "color": "#43A047"},
]

# ── 20 bots: role + team assignment + active hour ─────────────────────────────
# Hours 4-23 (one per bot). Capture window is 08:00-20:00 local, so bots outside
# that range will still run but capture attempts will produce expected 400s.
BOT_DEFS = [
    # num  username         active_hour  role                 team_idx  color
    ( 1,  "TerraBot01",     4,  "aggressive_captor", 0,  "#E53935"),
    ( 2,  "TerraBot02",     5,  "aggressive_captor", 0,  "#EF5350"),
    ( 3,  "TerraBot03",     6,  "defender",          0,  "#E57373"),
    ( 4,  "TerraBot04",     7,  "defender",          0,  "#EF9A9A"),
    ( 5,  "TerraBot05",     8,  "team_follower",     0,  "#FFCDD2"),
    ( 6,  "TerraBot06",     9,  "aggressive_captor", 1,  "#1E88E5"),
    ( 7,  "TerraBot07",     10, "aggressive_captor", 1,  "#42A5F5"),
    ( 8,  "TerraBot08",     11, "defender",          1,  "#64B5F6"),
    ( 9,  "TerraBot09",     12, "defender",          1,  "#90CAF9"),
    (10,  "TerraBot10",     13, "team_follower",     1,  "#BBDEFB"),
    (11,  "TerraBot11",     14, "aggressive_captor", 2,  "#43A047"),
    (12,  "TerraBot12",     15, "defender",          2,  "#66BB6A"),
    (13,  "TerraBot13",     16, "defender",          2,  "#81C784"),
    (14,  "TerraBot14",     17, "team_follower",     2,  "#A5D6A7"),
    (15,  "TerraBot15",     18, "solo_casual",       2,  "#C8E6C9"),
    (16,  "TerraBot16",     19, "solo_casual",       None, "#FB8C00"),
    (17,  "TerraBot17",     20, "solo_casual",       None, "#FFA726"),
    (18,  "TerraBot18",     21, "solo_casual",       None, "#FFB74D"),
    (19,  "TerraBot19",     22, "solo_casual",       None, "#FFCC80"),
    (20,  "TerraBot20",     23, "solo_casual",       None, "#FFE0B2"),
]


def main():
    admin = create_client(SUPABASE_URL, SERVICE_KEY)
    anon  = create_client(SUPABASE_URL, ANON_KEY)

    # ── Load existing state so re-runs are idempotent ─────────────────────────
    existing: dict[str, dict] = {}
    if STATE_FILE.exists():
        with open(STATE_FILE) as f:
            saved = json.load(f)
        for b in saved.get("bots", []):
            existing[b["email"]] = b
        print(f"Found existing state with {len(existing)} bots — will skip those.\n")

    # ── Step 1: Create or reuse teams ─────────────────────────────────────────
    print("=== Step 1: Teams ===")
    team_ids: list[str] = []

    for t in TEAM_DEFS:
        rows = admin.table("teams").select("id").eq("name", t["name"]).eq("city_id", CITY_ID).execute()
        if rows.data:
            tid = rows.data[0]["id"]
            print(f"  [skip] {t['name']} already exists → {tid}")
        else:
            row = admin.table("teams").insert({
                "city_id":      CITY_ID,
                "name":         t["name"],
                "color":        t["color"],
                "member_count": 0,
            }).execute()
            tid = row.data[0]["id"]
            print(f"  [ok]   {t['name']} created → {tid}")
        team_ids.append(tid)

    # ── Step 2: Create bot accounts ───────────────────────────────────────────
    print("\n=== Step 2: Bot Accounts ===")
    bots: list[dict] = []

    for (num, username, active_hour, role, team_idx, color) in BOT_DEFS:
        email    = f"terra-bot-{num:02d}@terra-bots.dev"
        password = f"Terra$Bot{num:02d}#Sim2026"
        team_id  = team_ids[team_idx] if team_idx is not None else None
        team_name = TEAM_DEFS[team_idx]["name"] if team_idx is not None else None

        print(f"\n  Bot {num:02d}: {username}  hour={active_hour}  role={role}  team={team_name or 'solo'}")

        # Reuse if already in state
        if email in existing:
            print(f"    [skip] already in bot_state.json")
            bots.append(existing[email])
            continue

        # Create Supabase auth user
        auth_id = None
        try:
            res = admin.auth.admin.create_user({
                "email":         email,
                "password":      password,
                "email_confirm": True,
            })
            auth_id = res.user.id
            print(f"    [auth] created → {auth_id}")
        except Exception as e:
            err_str = str(e).lower()
            if "already" in err_str or "exists" in err_str or "registered" in err_str:
                # User already exists — sign in to get auth_id
                try:
                    r = anon.auth.sign_in_with_password({"email": email, "password": password})
                    auth_id = r.user.id
                    print(f"    [auth] already exists → {auth_id}")
                except Exception as e2:
                    print(f"    [ERROR] Cannot create or sign in as {email}: {e2}")
                    continue
            else:
                print(f"    [ERROR] Auth create failed: {e}")
                continue

        # Create or reuse player record
        rows = admin.table("players").select("id").eq("auth_id", auth_id).execute()
        if rows.data:
            player_id = rows.data[0]["id"]
            print(f"    [db] player already exists → {player_id}")
        else:
            from datetime import datetime, timezone as _tz
            row = admin.table("players").insert({
                "auth_id":        auth_id,
                "username":       username,
                "city_id":        CITY_ID,
                "capture_tokens": 5,
                "ftue_completed": True,
                "color":          color,
                "is_premium":     False,
                "last_active_at": datetime.now(_tz.utc).isoformat(),
            }).execute()
            player_id = row.data[0]["id"]
            print(f"    [db] player created → {player_id}")

        # Assign to team
        if team_id:
            admin.table("players").update({"team_id": team_id}).eq("id", player_id).execute()
            print(f"    [team] assigned to {team_name}")

        bots.append({
            "num":         num,
            "username":    username,
            "email":       email,
            "password":    password,
            "active_hour": active_hour,
            "role":        role,
            "team_name":   team_name,
            "team_id":     team_id,
            "player_id":   player_id,
            "auth_id":     auth_id,
            "color":       color,
        })

    # ── Step 3: Set team captains + member counts ─────────────────────────────
    print("\n=== Step 3: Team captains + member counts ===")
    for idx, t in enumerate(TEAM_DEFS):
        tid = team_ids[idx]
        members = [b for b in bots if b.get("team_id") == tid]
        if members:
            admin.table("teams").update({
                "captain_id":   members[0]["player_id"],
                "member_count": len(members),
            }).eq("id", tid).execute()
        print(f"  {t['name']}: {len(members)} members, captain={members[0]['username'] if members else 'none'}")

    # ── Save state ────────────────────────────────────────────────────────────
    state = {
        "bots": bots,
        "teams": [
            {"name": TEAM_DEFS[i]["name"], "id": team_ids[i], "color": TEAM_DEFS[i]["color"]}
            for i in range(len(TEAM_DEFS))
        ],
    }
    with open(STATE_FILE, "w") as f:
        json.dump(state, f, indent=2)

    print(f"\n=== Done ===")
    print(f"  {len(bots)} bots registered")
    print(f"  {len([b for b in bots if b['team_id']])} with teams, {len([b for b in bots if not b['team_id']])} solo")
    print(f"  State saved → {STATE_FILE}")
    print()
    print("Next steps:")
    print("  Test a single bot:  python bots/terra_bots.py --bot 7")
    print("  Run all bots now:   python bots/terra_bots.py --all")
    print("  Hourly cron (set up separately with crontab)")


if __name__ == "__main__":
    main()
