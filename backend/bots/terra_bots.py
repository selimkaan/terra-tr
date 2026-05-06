#!/usr/bin/env python3
"""
Terra Bots — hourly bot runner.

Each of the 20 bots is assigned an hour (4-23). When this script runs,
it activates whichever bots match the current hour, runs their game
behaviors against the real API, then writes a markdown report recording
every action, every error, and improvement suggestions.

Usage:
    cd /Users/ahmetakbiyik/terra/backend
    source .venv/bin/activate

    python bots/terra_bots.py              # run bots for current hour
    python bots/terra_bots.py --all        # run all 20 bots right now
    python bots/terra_bots.py --bot 7      # run one specific bot
    python bots/terra_bots.py --hour 14    # pretend it is 14:xx

Cron (hourly):
    7 * * * * cd /Users/ahmetakbiyik/terra/backend && source .venv/bin/activate && python bots/terra_bots.py >> bots/logs/cron.log 2>&1
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv
from supabase import create_client

# ── Config ────────────────────────────────────────────────────────────────────
load_dotenv(Path(__file__).parent.parent / ".env")

SUPABASE_URL = os.environ.get("SUPABASE_URL") or os.environ.get("supabase_url")
ANON_KEY     = os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("supabase_anon_key")
API_BASE     = os.environ.get("TERRA_API_BASE", "https://terra-78cy.onrender.com")
CITY_ID      = "palo-alto-ca"
STATE_FILE   = Path(__file__).parent / "bot_state.json"
REPORTS_DIR  = Path(__file__).parent / "reports"
LOGS_DIR     = Path(__file__).parent / "logs"

# Palo Alto centre — used for list-bases and team proximity
CITY_CENTER_LAT = 37.4419
CITY_CENTER_LON = -122.1430

# ── Base catalogue (id → lat/lon) so bots can teleport to exact coords ────────
# Extracted from migration 002_seed_palo_alto.sql
BASE_COORDS: dict[str, tuple[float, float]] = {
    "pa-001": (37.4648, -122.1427), "pa-002": (37.4634, -122.1265),
    "pa-003": (37.4608, -122.1592), "pa-004": (37.4598, -122.1654),
    "pa-005": (37.4590, -122.1323), "pa-006": (37.4521, -122.1650),
    "pa-007": (37.4508, -122.1423), "pa-008": (37.4494, -122.1632),
    "pa-009": (37.4479, -122.1060), "pa-010": (37.4462, -122.1629),
    "pa-011": (37.4450, -122.1379), "pa-012": (37.4439, -122.1568),
    "pa-013": (37.4436, -122.1421), "pa-014": (37.4421, -122.1180),
    "pa-015": (37.4400, -122.1484), "pa-016": (37.4355, -122.1185),
    "pa-017": (37.4322, -122.1605), "pa-018": (37.4320, -122.1472),
    "pa-019": (37.4304, -122.0849), "pa-020": (37.4303, -122.1289),
    "pa-021": (37.4297, -122.1409), "pa-022": (37.4262, -122.1449),
    "pa-023": (37.4260, -122.1095), "pa-024": (37.4243, -122.1507),
    "pa-025": (37.4233, -122.1487), "pa-026": (37.4220, -122.0822),
    "pa-027": (37.4212, -122.1147), "pa-028": (37.4212, -122.1348),
    "pa-029": (37.4168, -122.0893), "pa-030": (37.4154, -122.1223),
    "pa-031": (37.4153, -122.1532), "pa-032": (37.4150, -122.1608),
    "pa-033": (37.4143, -122.1437), "pa-034": (37.4141, -122.1660),
    "pa-035": (37.4117, -122.0974), "pa-036": (37.4104, -122.1392),
    "pa-037": (37.4081, -122.1167), "pa-038": (37.4073, -122.1270),
    "pa-039": (37.4071, -122.1138), "pa-040": (37.4044, -122.0843),
    "pa-041": (37.4042, -122.1133), "pa-042": (37.4035, -122.1024),
    "pa-043": (37.4022, -122.1253), "pa-044": (37.4005, -122.0966),
}


# ── Data types ────────────────────────────────────────────────────────────────

class Action:
    def __init__(
        self,
        action: str,
        endpoint: str,
        status: int,
        ok: bool,
        response: Any,
        elapsed_ms: float,
        detail: str = "",
        points: int = 0,
        base_id: str = "",
        base_name: str = "",
        prev_owner_id: str = "",
        prev_owner_username: str = "",
        is_real_player_base: bool = False,
    ):
        self.ts                  = datetime.now(timezone.utc)
        self.action              = action
        self.endpoint            = endpoint
        self.status              = status
        self.ok                  = ok
        self.response            = response
        self.elapsed_ms          = elapsed_ms
        self.detail              = detail
        self.points              = points
        self.base_id             = base_id
        self.base_name           = base_name
        self.prev_owner_id       = prev_owner_id
        self.prev_owner_username = prev_owner_username
        self.is_real_player_base = is_real_player_base

    @property
    def status_icon(self) -> str:
        if self.ok:
            return "OK"
        if self.status >= 500:
            return "SERVER_ERROR"
        return "FAIL"


class BotRun:
    def __init__(self, bot: dict):
        self.bot      = bot
        self.actions: list[Action] = []
        self.error    = ""          # top-level failure (auth, API down, etc.)
        self.started  = datetime.now(timezone.utc)
        self.finished: datetime | None = None
        self.bases:   list[dict] = []   # full base snapshot from this run

    @property
    def points_earned(self) -> int:
        return sum(a.points for a in self.actions)

    @property
    def server_errors(self) -> list[Action]:
        return [a for a in self.actions if a.status >= 500]

    @property
    def client_errors(self) -> list[Action]:
        return [a for a in self.actions if 400 <= a.status < 500]

    @property
    def slow_calls(self) -> list[Action]:
        return [a for a in self.actions if a.elapsed_ms > 2000]


# ── HTTP helpers ──────────────────────────────────────────────────────────────

def api(
    run: BotRun,
    method: str,
    path: str,
    token: str,
    body: dict | None = None,
    params: dict | None = None,
    *,
    action_name: str,
    base_id: str = "",
    base_name: str = "",
) -> dict | None:
    """Make one API call, record it in run.actions, return parsed JSON or None."""
    url = f"{API_BASE}{path}"
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    t0 = time.perf_counter()
    try:
        r = httpx.request(method, url, headers=headers, json=body, params=params, timeout=10)
        elapsed = (time.perf_counter() - t0) * 1000
        try:
            data = r.json()
        except Exception:
            data = {"raw": r.text}

        ok     = r.is_success
        status = r.status_code
        detail = data.get("detail", "") if isinstance(data, dict) else ""
        points = data.get("points_awarded", 0) if isinstance(data, dict) else 0

    except httpx.ConnectError:
        elapsed = (time.perf_counter() - t0) * 1000
        run.actions.append(Action(
            action=action_name, endpoint=f"{method} {path}",
            status=0, ok=False, response=None, elapsed_ms=elapsed,
            detail="Connection refused — is the backend running at " + API_BASE,
            base_id=base_id, base_name=base_name,
        ))
        return None
    except Exception as exc:
        elapsed = (time.perf_counter() - t0) * 1000
        run.actions.append(Action(
            action=action_name, endpoint=f"{method} {path}",
            status=0, ok=False, response=None, elapsed_ms=elapsed,
            detail=f"Request exception: {exc}",
            base_id=base_id, base_name=base_name,
        ))
        return None

    run.actions.append(Action(
        action=action_name, endpoint=f"{method} {path}",
        status=status, ok=ok, response=data, elapsed_ms=elapsed,
        detail=detail, points=points,
        base_id=base_id, base_name=base_name,
    ))
    return data if ok else None


# ── Auth ──────────────────────────────────────────────────────────────────────

def sign_in(bot: dict) -> str | None:
    """Sign in to Supabase, return access_token or None."""
    if not ANON_KEY:
        print(f"  [ERROR] SUPABASE_ANON_KEY not set")
        return None
    try:
        client = create_client(SUPABASE_URL, ANON_KEY)
        res = client.auth.sign_in_with_password({
            "email":    bot["email"],
            "password": bot["password"],
        })
        return res.session.access_token
    except Exception as e:
        print(f"  [ERROR] Sign-in failed for {bot['username']}: {e}")
        return None


# ── Bot behaviors ─────────────────────────────────────────────────────────────

def fetch_bases(run: BotRun, token: str) -> list[dict]:
    data = api(
        run, "GET", "/v1/bases", token,
        params={"city_id": CITY_ID, "lat": CITY_CENTER_LAT, "lon": CITY_CENTER_LON, "radius_m": 6000},
        action_name="LIST_BASES",
    )
    return data.get("bases", []) if data else []


def fetch_player_me(run: BotRun, token: str) -> dict | None:
    return api(run, "GET", "/v1/players/me", token, action_name="GET_ME")


def do_capture(run: BotRun, token: str, base: dict, bot_player_ids: set[str]) -> dict | None:
    bid = base["id"]
    prev_owner_id       = base.get("captured_by") or ""
    prev_owner_username = base.get("captured_by_username") or ""
    is_real             = bool(prev_owner_id and prev_owner_id not in bot_player_ids)
    lat = base.get("lat", CITY_CENTER_LAT) + random.uniform(-0.00002, 0.00002)
    lon = base.get("lon", CITY_CENTER_LON) + random.uniform(-0.00002, 0.00002)
    result = api(
        run, "POST", "/v1/capture/start", token,
        body={"base_id": bid, "lat": lat, "lon": lon},
        action_name="CAPTURE",
        base_id=bid, base_name=base.get("name", bid),
    )
    # Stamp the last action with ownership context
    if run.actions:
        a = run.actions[-1]
        a.prev_owner_id       = prev_owner_id
        a.prev_owner_username = prev_owner_username
        a.is_real_player_base = is_real
    return result


def do_fortify(run: BotRun, token: str, base: dict) -> dict | None:
    bid = base["id"]
    lat = base.get("lat", CITY_CENTER_LAT) + random.uniform(-0.00002, 0.00002)
    lon = base.get("lon", CITY_CENTER_LON) + random.uniform(-0.00002, 0.00002)
    return api(
        run, "POST", "/v1/capture/fortify", token,
        body={"base_id": bid, "lat": lat, "lon": lon},
        action_name="FORTIFY",
        base_id=bid, base_name=base.get("name", bid),
    )


def today_str() -> str:
    return datetime.now(timezone.utc).date().isoformat()


# Chance a bot "forgets" to fortify a base — leaves openings for real players.
# 30% skip means ~1 in 3 bot bases will be left unfortified each day.
FORTIFY_SKIP_CHANCE = 0.30

_CITY_TZ = ZoneInfo("America/Los_Angeles")


def _in_capture_window() -> bool:
    """Returns True if current Palo Alto local time is within 08:00–20:00."""
    hour = datetime.now(_CITY_TZ).hour
    return 8 <= hour < 20


def _capturable(base: dict, player_id: str, team_id: str | None) -> bool:
    today = today_str()
    if base.get("captured_by") == player_id:
        return False  # own base
    if team_id and base.get("team_id") == team_id:
        return False  # teammate's base
    if base.get("fortified_until") == today:
        return False  # fortified
    if base.get("captured_at") and base["captured_at"][:10] == today:
        return False  # captured today
    return True


def _fortifiable(base: dict, player_id: str, team_id: str | None) -> bool:
    today = today_str()
    if base.get("fortified_until") == today:
        return False  # already fortified
    if not base.get("captured_by"):
        return False  # neutral
    is_own      = base.get("captured_by") == player_id
    is_teammate = team_id and base.get("team_id") == team_id
    return bool(is_own or is_teammate)


# Role: aggressive_captor
def run_aggressive_captor(run: BotRun, token: str, player: dict, bases: list[dict], bot_player_ids: set[str]):
    if not _in_capture_window():
        print(f"  [{run.bot['username']}] outside capture window — skipping captures")
        return

    pid     = player["id"]
    team_id = player.get("team_id")
    tokens  = player.get("capture_tokens", 0)
    premium = player.get("is_premium", False)

    targets = [b for b in bases if _capturable(b, pid, team_id)]
    targets.sort(key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)

    max_captures = min(3, len(targets)) if (premium or tokens > 0) else 0
    for base in targets[:max_captures]:
        result = do_capture(run, token, base, bot_player_ids)
        if result:
            tokens = max(0, tokens - (0 if premium else 1))


# Role: defender
def run_defender(run: BotRun, token: str, player: dict, bases: list[dict], bot_player_ids: set[str]):
    pid     = player["id"]
    team_id = player.get("team_id")
    tokens  = player.get("capture_tokens", 0)
    premium = player.get("is_premium", False)

    # Fortify own bases — skip some randomly to leave openings for real players
    own_bases = [b for b in bases if b.get("captured_by") == pid]
    for base in own_bases:
        if _fortifiable(base, pid, team_id):
            if random.random() < FORTIFY_SKIP_CHANCE:
                print(f"  [{run.bot['username']}] skipping fortify on {base.get('name', base['id'])} (random)")
                continue
            do_fortify(run, token, base)

    # If no own bases, capture one (only within the capture window)
    if not own_bases and (premium or tokens > 0) and _in_capture_window():
        targets = [b for b in bases if _capturable(b, pid, team_id)]
        targets.sort(key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)
        if targets:
            result = do_capture(run, token, targets[0], bot_player_ids)
            if result:
                # Try to immediately fortify it (may be blocked by same-day lock)
                do_fortify(run, token, targets[0])


# Role: team_follower
def run_team_follower(run: BotRun, token: str, player: dict, bases: list[dict], bot_player_ids: set[str]):
    pid     = player["id"]
    team_id = player.get("team_id")
    tokens  = player.get("capture_tokens", 0)
    premium = player.get("is_premium", False)

    # Fortify teammate's bases — skip some randomly
    teammate_bases = [
        b for b in bases
        if b.get("team_id") == team_id
        and b.get("captured_by") != pid
        and _fortifiable(b, pid, team_id)
    ]
    for base in teammate_bases[:3]:
        if random.random() < FORTIFY_SKIP_CHANCE:
            continue
        do_fortify(run, token, base)

    # Also fortify own bases — skip some randomly
    own_bases = [b for b in bases if b.get("captured_by") == pid and _fortifiable(b, pid, team_id)]
    for base in own_bases[:2]:
        if random.random() < FORTIFY_SKIP_CHANCE:
            continue
        do_fortify(run, token, base)

    # If nothing to fortify, try a capture (only within the capture window)
    if not teammate_bases and not own_bases and (premium or tokens > 0) and _in_capture_window():
        targets = [b for b in bases if _capturable(b, pid, team_id)]
        targets.sort(key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)
        if targets:
            do_capture(run, token, targets[0], bot_player_ids)


# Role: solo_casual (mix of capture and fortify)
def run_solo_casual(run: BotRun, token: str, player: dict, bases: list[dict], bot_player_ids: set[str]):
    pid     = player["id"]
    team_id = player.get("team_id")
    tokens  = player.get("capture_tokens", 0)
    premium = player.get("is_premium", False)

    # Fortify own bases — solo casuals are lazier, skip more often
    own_bases = [b for b in bases if b.get("captured_by") == pid and _fortifiable(b, pid, team_id)]
    for base in own_bases[:2]:
        if random.random() < FORTIFY_SKIP_CHANCE * 1.5:  # 45% skip — casuals forget more
            continue
        do_fortify(run, token, base)

    # Capture 1 random enemy base (only within the capture window)
    if (premium or tokens > 0) and _in_capture_window():
        targets = [b for b in bases if _capturable(b, pid, team_id)]
        if targets:
            # Pick randomly from top-10 to add variety
            pool = sorted(targets, key=lambda b: b.get("capture_bonus_pts", 50), reverse=True)[:10]
            do_capture(run, token, random.choice(pool), bot_player_ids)


# ── Core bot runner ───────────────────────────────────────────────────────────

def run_bot(bot: dict, bot_player_ids: set[str]) -> BotRun:
    run = BotRun(bot)
    username = bot["username"]

    print(f"\n  [{username}] signing in...")
    token = sign_in(bot)
    if not token:
        run.error = "Auth failed — check Supabase credentials"
        run.finished = datetime.now(timezone.utc)
        return run

    print(f"  [{username}] fetching player state...")
    player = fetch_player_me(run, token)
    if not player:
        run.error = "Could not fetch /v1/players/me"
        run.finished = datetime.now(timezone.utc)
        return run

    print(f"  [{username}] fetching bases...")
    bases = fetch_bases(run, token)
    run.bases = bases
    print(f"  [{username}] {len(bases)} bases loaded. Running role={bot['role']}...")

    role = bot["role"]
    if role == "aggressive_captor":
        run_aggressive_captor(run, token, player, bases, bot_player_ids)
    elif role == "defender":
        run_defender(run, token, player, bases, bot_player_ids)
    elif role == "team_follower":
        run_team_follower(run, token, player, bases, bot_player_ids)
    elif role == "solo_casual":
        run_solo_casual(run, token, player, bases, bot_player_ids)
    else:
        run.error = f"Unknown role: {role}"

    run.finished = datetime.now(timezone.utc)
    successes = sum(1 for a in run.actions if a.ok)
    failures  = sum(1 for a in run.actions if not a.ok)
    print(f"  [{username}] done — {successes} ok, {failures} errors, +{run.points_earned} pts")
    return run


# ── Report writer ─────────────────────────────────────────────────────────────

def _md_status(a: Action) -> str:
    if a.status == 0:
        return "NO_CONN"
    if a.ok:
        return f"{a.status} OK"
    return f"{a.status} ERR"


def analyze_bugs(runs: list[BotRun]) -> list[str]:
    """Detect real bugs from the run log. Returns list of markdown bullet strings."""
    bugs = []

    for run in runs:
        bot = run.bot

        for a in run.actions:
            # 5xx = server crash
            if a.status >= 500:
                bugs.append(
                    f"**[SEVERITY: HIGH] Server error on `{a.endpoint}`**  \n"
                    f"  Bot: {bot['username']} | Detail: `{a.detail}`  \n"
                    f"  This is an unhandled exception in the backend — check uvicorn logs."
                )

            # Connection refused = backend not running
            if a.status == 0 and "Connection refused" in a.detail:
                bugs.append(
                    f"**[SEVERITY: HIGH] Backend not reachable at {API_BASE}**  \n"
                    f"  Bot: {bot['username']} | Action: {a.action}  \n"
                    f"  Ensure uvicorn is running: `cd backend && uvicorn app.main:app --reload`"
                )

            # Slow response
            if a.elapsed_ms > 2000 and a.status != 0:
                bugs.append(
                    f"**[SEVERITY: MEDIUM] Slow response on `{a.endpoint}` ({a.elapsed_ms:.0f}ms)**  \n"
                    f"  Bot: {bot['username']} | Threshold: 2000ms  \n"
                    f"  Check DB query performance or Supabase connection pool."
                )

            # Unexpected 403 on fortify (owner trying to fortify own base)
            if a.action == "FORTIFY" and a.status == 403:
                bugs.append(
                    f"**[SEVERITY: MEDIUM] Unexpected 403 on FORTIFY**  \n"
                    f"  Bot: {bot['username']} | Base: {a.base_name}  \n"
                    f"  Bot believed it owned or was a teammate of this base, but got 403.  \n"
                    f"  Possible stale base ownership data or team_id mismatch between players table and base_ownership."
                )

            # Missing points_awarded in capture success
            if a.action == "CAPTURE" and a.ok and isinstance(a.response, dict):
                if "points_awarded" not in a.response:
                    bugs.append(
                        f"**[SEVERITY: LOW] `points_awarded` missing from CAPTURE response**  \n"
                        f"  Bot: {bot['username']} | Base: {a.base_name}  \n"
                        f"  API contract violation — client expects this field to update HUD."
                    )
                if "outcome" not in a.response:
                    bugs.append(
                        f"**[SEVERITY: LOW] `outcome` missing from CAPTURE response**  \n"
                        f"  Bot: {bot['username']} | Base: {a.base_name}"
                    )

            # Capturing own base (bot logic error — but still surfaces if API doesn't guard)
            if a.action == "CAPTURE" and a.status == 400 and "already own" in a.detail.lower():
                bugs.append(
                    f"**[SEVERITY: INFO] Bot tried to capture its own base**  \n"
                    f"  Bot: {bot['username']} | Base: {a.base_name}  \n"
                    f"  Bot filtering logic (`_capturable`) failed to exclude own bases.  \n"
                    f"  API correctly returned 400. Investigate bot state freshness."
                )

            # Team ID mismatch: bot on a team capturing teammate's base
            if a.action == "CAPTURE" and a.status == 400 and "teammate" in a.detail.lower():
                bugs.append(
                    f"**[SEVERITY: INFO] Bot tried to capture a teammate's base**  \n"
                    f"  Bot: {bot['username']} | Base: {a.base_name}  \n"
                    f"  `_capturable` filter has a team_id mismatch. Possibly bot's team_id in bot_state "
                    f"differs from what the server sees."
                )

    # Dedup
    seen = set()
    deduped = []
    for b in bugs:
        key = b[:80]
        if key not in seen:
            seen.add(key)
            deduped.append(b)
    return deduped


def generate_suggestions(runs: list[BotRun]) -> list[str]:
    """Generate improvement suggestions based on run patterns."""
    suggestions = []
    all_actions = [a for run in runs for a in run.actions]

    # Window errors (expected but useful signal)
    window_errors = [a for a in all_actions if a.action == "CAPTURE" and "08:00" in a.detail]
    if window_errors:
        suggestions.append(
            "**Capture window UX**: Bots outside 08:00-20:00 window hit 400s as expected.  \n"
            f"  {len(window_errors)} attempts blocked. Consider adding a countdown timer in the mobile UI "
            "showing time until window opens, so real players aren't confused."
        )

    # Token exhaustion
    token_errors = [a for a in all_actions if a.action == "CAPTURE" and "token" in a.detail.lower()]
    if token_errors:
        suggestions.append(
            "**Token exhaustion feedback**: Bots hit 'No capture tokens' errors.  \n"
            "  The mobile HUD should show remaining tokens prominently and disable the capture button "
            "when tokens = 0 to avoid wasted taps."
        )

    # Fortified base blocking
    fortified_errors = [a for a in all_actions if "fortified" in a.detail.lower()]
    if fortified_errors:
        suggestions.append(
            "**Fortification visibility**: Bases blocked by fortification produce 400s.  \n"
            f"  {len(fortified_errors)} fortified-block errors across all runs.  \n"
            "  Map should show a clear visual indicator (shield icon / different color) so players "
            "can skip fortified bases without attempting a capture."
        )

    # Already captured today
    same_day_errors = [a for a in all_actions if "protected until midnight" in a.detail.lower()]
    if same_day_errors:
        suggestions.append(
            "**Same-day capture protection UX**: 'Protected until midnight' errors seen.  \n"
            f"  {len(same_day_errors)} attempts blocked. Consider showing a lock icon with "
            "hours remaining (until midnight UTC) directly on the base marker."
        )

    # Slow responses
    slow = [a for a in all_actions if a.elapsed_ms > 1000 and a.status != 0]
    if slow:
        avg_slow = sum(a.elapsed_ms for a in slow) / len(slow)
        suggestions.append(
            f"**API performance**: {len(slow)} calls exceeded 1000ms (avg {avg_slow:.0f}ms).  \n"
            "  Consider adding DB indexes on `base_ownership.captured_by` and "
            "`base_ownership.fortified_until`, and caching the `bases_near_point` RPC result "
            "per player for ~30s."
        )

    # No captures at all from aggressive bots
    aggressors = [r for r in runs if r.bot["role"] == "aggressive_captor"]
    for run in aggressors:
        captures = [a for a in run.actions if a.action == "CAPTURE" and a.ok]
        if not captures and run.actions:
            suggestions.append(
                f"**Base availability**: {run.bot['username']} (aggressive_captor) found no capturable bases.  \n"
                "  Either all 44 bases are owned+protected, or the capture window was closed.  \n"
                "  Consider a 'rising targets' indicator that shows the next base becoming "
                "available (fortification expires at midnight)."
            )
            break

    # Team follower with no teammate bases to fortify
    followers = [r for r in runs if r.bot["role"] == "team_follower"]
    for run in followers:
        fortifies = [a for a in run.actions if a.action == "FORTIFY" and a.ok]
        if not fortifies and run.bot.get("team_id"):
            suggestions.append(
                f"**Team coordination gap**: {run.bot['username']} (team_follower) found no teammate bases to fortify.  \n"
                "  This means no teammates have captured bases yet.  \n"
                "  Consider a team activity feed showing who needs backup — encourages real-world coordination."
            )
            break

    if not suggestions:
        suggestions.append("No patterns detected in this run. Expand test coverage by running more bots across different hours.")

    return suggestions


def write_event_log(runs: list[BotRun], bot_player_ids: set[str]) -> None:
    """Append one JSON line per action to logs/events.jsonl."""
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    event_log = LOGS_DIR / "events.jsonl"
    run_date  = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    with open(event_log, "a") as f:
        for run in runs:
            bot = run.bot
            for a in run.actions:
                record = {
                    "ts":                    a.ts.isoformat(),
                    "run_date":              run_date,
                    "hour":                  bot["active_hour"],
                    "bot":                   bot["username"],
                    "role":                  bot["role"],
                    "team":                  bot.get("team_name") or "solo",
                    "action":                a.action,
                    "base_id":               a.base_id,
                    "base_name":             a.base_name,
                    "status":                a.status,
                    "ok":                    a.ok,
                    "elapsed_ms":            round(a.elapsed_ms),
                    "points_awarded":        a.points,
                    "detail":                a.detail,
                    "prev_owner_id":         a.prev_owner_id,
                    "prev_owner_username":   a.prev_owner_username,
                    "is_real_player_base":   a.is_real_player_base,
                }
                f.write(json.dumps(record) + "\n")


def generate_nudges(runs: list[BotRun], bot_player_ids: set[str], hour: int) -> Path:
    """
    Scan bot observations and produce push notification payloads for real players.
    Writes reports/nudges-YYYY-MM-DD.json (appends to existing file for the day).
    """
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    today       = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    nudge_file  = REPORTS_DIR / f"nudges-{today}.json"

    # Load existing nudges (dedup by type+recipient+base)
    existing: list[dict] = []
    if nudge_file.exists():
        with open(nudge_file) as f:
            try:
                existing = json.load(f)
            except json.JSONDecodeError:
                existing = []

    existing_keys = {
        (n["type"], n.get("recipient_player_id"), n.get("base_id"))
        for n in existing
    }

    new_nudges: list[dict] = []
    ts_now = datetime.now(timezone.utc).isoformat()

    # Merge all bases seen across all runs (use the largest snapshot)
    all_bases: list[dict] = []
    for run in runs:
        if len(run.bases) > len(all_bases):
            all_bases = run.bases

    # 1. base_captured — bot successfully captured a real player's base
    for run in runs:
        for a in run.actions:
            if a.action == "CAPTURE" and a.ok and a.is_real_player_base and a.prev_owner_id:
                key = ("base_captured", a.prev_owner_id, a.base_id)
                if key not in existing_keys:
                    new_nudges.append({
                        "type":                "base_captured",
                        "ts":                  ts_now,
                        "run_date":            today,
                        "recipient_player_id": a.prev_owner_id,
                        "recipient_team_id":   None,
                        "base_id":             a.base_id,
                        "base_name":           a.base_name,
                        "attacker_username":   run.bot["username"],
                        "title":               "Base Lost",
                        "body":                f"{a.base_name} just fell. Get back out there before they fortify!",
                        "sent":                False,
                    })
                    existing_keys.add(key)

    # 2. base_vulnerable + stronghold_at_risk — real player owns unfortified base right now
    if _in_capture_window():
        vulnerable_by_player: dict[str, list[dict]] = {}
        for base in all_bases:
            owner_id = base.get("captured_by")
            if not owner_id or owner_id in bot_player_ids:
                continue
            if base.get("fortified_until") == today:
                continue
            vulnerable_by_player.setdefault(owner_id, []).append(base)

        for owner_id, vuln_bases in vulnerable_by_player.items():
            # Strongholds first
            strongholds = [b for b in vuln_bases if b.get("is_stronghold")]
            for base in strongholds:
                key = ("stronghold_at_risk", owner_id, base["id"])
                if key not in existing_keys:
                    new_nudges.append({
                        "type":                "stronghold_at_risk",
                        "ts":                  ts_now,
                        "run_date":            today,
                        "recipient_player_id": owner_id,
                        "recipient_team_id":   base.get("team_id"),
                        "base_id":             base["id"],
                        "base_name":           base.get("name", base["id"]),
                        "attacker_username":   None,
                        "title":               "Stronghold at Risk",
                        "body":                f"Your stronghold {base.get('name', base['id'])} hasn't been fortified today. 7-day streak at risk!",
                        "sent":                False,
                    })
                    existing_keys.add(key)

            # Regular vulnerable bases (one nudge per player per day, pick highest bonus)
            non_strongholds = [b for b in vuln_bases if not b.get("is_stronghold")]
            if non_strongholds:
                top = max(non_strongholds, key=lambda b: b.get("capture_bonus_pts", 50))
                key = ("base_vulnerable", owner_id, top["id"])
                if key not in existing_keys:
                    count = len(non_strongholds)
                    body = (
                        f"{top.get('name', top['id'])} is unprotected — walk there to fortify before someone takes it."
                        if count == 1
                        else f"{count} of your bases are unprotected. {top.get('name', top['id'])} has the highest value."
                    )
                    new_nudges.append({
                        "type":                "base_vulnerable",
                        "ts":                  ts_now,
                        "run_date":            today,
                        "recipient_player_id": owner_id,
                        "recipient_team_id":   top.get("team_id"),
                        "base_id":             top["id"],
                        "base_name":           top.get("name", top["id"]),
                        "attacker_username":   None,
                        "title":               "Base Unprotected",
                        "body":                body,
                        "sent":                False,
                    })
                    existing_keys.add(key)

    # 3. window_opens — fire once at hour 8 for real players with tokens + undefended bases
    if hour == 8:
        window_players: set[str] = set()
        for base in all_bases:
            owner_id = base.get("captured_by")
            if not owner_id or owner_id in bot_player_ids:
                continue
            if base.get("fortified_until") != today:
                key = ("window_opens", owner_id, None)
                if key not in existing_keys and owner_id not in window_players:
                    new_nudges.append({
                        "type":                "window_opens",
                        "ts":                  ts_now,
                        "run_date":            today,
                        "recipient_player_id": owner_id,
                        "recipient_team_id":   base.get("team_id"),
                        "base_id":             base["id"],
                        "base_name":           base.get("name", base["id"]),
                        "attacker_username":   None,
                        "title":               "Capture Window Open",
                        "body":                f"Capture window is open. {base.get('name', base['id'])} is undefended nearby.",
                        "sent":                False,
                    })
                    existing_keys.add(key)
                    window_players.add(owner_id)

    # 4. team_gap — team_follower found no teammate bases to act on
    for run in runs:
        if run.bot["role"] == "team_follower" and run.bot.get("team_id"):
            fortifies = [a for a in run.actions if a.action == "FORTIFY" and a.ok]
            if not fortifies:
                key = ("team_gap", run.bot["team_id"], None)
                if key not in existing_keys:
                    new_nudges.append({
                        "type":                "team_gap",
                        "ts":                  ts_now,
                        "run_date":            today,
                        "recipient_player_id": None,
                        "recipient_team_id":   run.bot["team_id"],
                        "base_id":             None,
                        "base_name":           None,
                        "attacker_username":   None,
                        "title":               "Your Team Has No Bases",
                        "body":                "Your team has no captured bases. Be the first to take one today.",
                        "sent":                False,
                    })
                    existing_keys.add(key)

    all_nudges = existing + new_nudges
    with open(nudge_file, "w") as f:
        json.dump(all_nudges, f, indent=2)

    if new_nudges:
        print(f"\n  Nudges written → {nudge_file}  ({len(new_nudges)} new, {len(existing)} existing)")
    return nudge_file


def write_report(runs: list[BotRun], hour: int) -> Path:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    LOGS_DIR.mkdir(parents=True, exist_ok=True)

    today     = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    report_file = REPORTS_DIR / f"{today}.md"

    total_actions   = sum(len(r.actions) for r in runs)
    total_ok        = sum(sum(1 for a in r.actions if a.ok) for r in runs)
    total_err       = total_actions - total_ok
    total_pts       = sum(r.points_earned for r in runs)
    server_errors   = [a for r in runs for a in r.server_errors]
    all_elapsed     = [a.elapsed_ms for r in runs for a in r.actions if a.elapsed_ms > 0]
    avg_ms          = (sum(all_elapsed) / len(all_elapsed)) if all_elapsed else 0

    bugs        = analyze_bugs(runs)
    suggestions = generate_suggestions(runs)

    # Build report section for this hour
    section = []
    section.append(f"\n---\n")
    section.append(f"## Run: {today} Hour {hour:02d}:xx  _(generated {datetime.now(timezone.utc).strftime('%H:%M:%S')} UTC)_\n")
    section.append(f"\n### Summary\n")
    section.append(f"| Metric | Value |\n|--------|-------|\n")
    section.append(f"| Bots active | {len(runs)} |\n")
    section.append(f"| Total actions | {total_actions} |\n")
    section.append(f"| Successes | {total_ok} |\n")
    section.append(f"| Errors | {total_err} |\n")
    section.append(f"| Points earned | +{total_pts} |\n")
    section.append(f"| Avg response | {avg_ms:.0f}ms |\n")
    section.append(f"| Server errors (5xx) | {len(server_errors)} |\n")

    section.append(f"\n### Bot Activity\n")
    for run in runs:
        bot = run.bot
        section.append(f"\n#### {bot['username']} — `{bot['role']}` — {bot['team_name'] or 'solo'} — Hour {bot['active_hour']}\n")
        if run.error:
            section.append(f"> FATAL: {run.error}\n\n")
            continue

        section.append(f"| # | Time | Action | Base | Status | ms | Points | Detail |\n")
        section.append(f"|---|------|--------|------|--------|----|--------|--------|\n")
        for i, a in enumerate(run.actions, 1):
            ts       = a.ts.strftime("%H:%M:%S")
            base_col = f"{a.base_name}" if a.base_name else "—"
            pts_col  = f"+{a.points}" if a.points else "—"
            detail   = (a.detail[:60] + "…") if len(a.detail) > 60 else a.detail
            section.append(
                f"| {i} | {ts} | {a.action} | {base_col} | {_md_status(a)} | {a.elapsed_ms:.0f} | {pts_col} | {detail} |\n"
            )
        section.append(f"\n**Points this session: +{run.points_earned}**\n")

    section.append(f"\n### Bugs Found This Run\n")
    if bugs:
        for b in bugs:
            section.append(f"- {b}\n\n")
    else:
        section.append("No bugs detected.\n")

    section.append(f"\n### Improvement Suggestions\n")
    for i, s in enumerate(suggestions, 1):
        section.append(f"{i}. {s}\n\n")

    # Append to daily report (multiple runs per day accumulate)
    header_needed = not report_file.exists()
    with open(report_file, "a") as f:
        if header_needed:
            f.write(f"# Terra Bots — Daily Report {today}\n")
            f.write(f"Auto-generated by `bots/terra_bots.py`. Appended each hour a bot runs.\n")
        for line in section:
            f.write(line)

    print(f"\n  Report written → {report_file}")
    return report_file


# ── Entry point ───────────────────────────────────────────────────────────────

def load_state() -> dict:
    if not STATE_FILE.exists():
        sys.exit(
            f"ERROR: {STATE_FILE} not found.\n"
            "Run setup first:  python bots/setup_bots.py"
        )
    with open(STATE_FILE) as f:
        return json.load(f)


def main():
    parser = argparse.ArgumentParser(description="Terra bot runner")
    parser.add_argument("--all",  action="store_true", help="Run all 20 bots regardless of hour")
    parser.add_argument("--hour", type=int,            help="Override current hour (0-23)")
    parser.add_argument("--bot",  type=int,            help="Run only this bot number (1-20)")
    args = parser.parse_args()

    state = load_state()
    all_bots: list[dict] = state["bots"]
    bot_player_ids: set[str] = {b["player_id"] for b in all_bots}

    current_hour = args.hour if args.hour is not None else datetime.now().hour

    if args.bot:
        active = [b for b in all_bots if b["num"] == args.bot]
    elif args.all:
        active = all_bots
    else:
        active = [b for b in all_bots if b["active_hour"] == current_hour]

    if not active:
        print(f"No bots scheduled for hour {current_hour:02d}.")
        print(f"Use --all to run all bots or --hour N to target a specific hour.")
        print(f"\nScheduled hours: {sorted(b['active_hour'] for b in all_bots)}")
        return

    print(f"\nTerra Bots — {datetime.now()} — hour {current_hour:02d}")
    print(f"Running {len(active)} bot(s): {[b['username'] for b in active]}")
    print(f"API: {API_BASE}")

    # Check backend health first
    try:
        r = httpx.get(f"{API_BASE}/health", timeout=5)
        if r.status_code == 200:
            print(f"Backend: OK")
        else:
            print(f"Backend: responded {r.status_code} — proceeding anyway")
    except Exception:
        print(f"WARNING: Backend at {API_BASE} is not responding.")
        print("Bots will still run and errors will be recorded in the report.")

    runs = []
    for bot in active:
        print(f"\nRunning {bot['username']} (role={bot['role']}, hour={bot['active_hour']})...")
        run = run_bot(bot, bot_player_ids)
        runs.append(run)

    write_event_log(runs, bot_player_ids)
    generate_nudges(runs, bot_player_ids, current_hour)
    report_path = write_report(runs, current_hour)

    # Print summary
    print(f"\n{'='*50}")
    print(f"DONE — {len(runs)} bots ran")
    total_pts = sum(r.points_earned for r in runs)
    total_err = sum(len(r.server_errors) + len(r.client_errors) for r in runs)
    print(f"Points earned total : +{total_pts}")
    print(f"Errors              : {total_err}")
    print(f"Report              : {report_path}")

    bugs = analyze_bugs(runs)
    if bugs:
        print(f"\nBUGS FOUND ({len(bugs)}):")
        for b in bugs:
            first_line = b.split("\n")[0]
            print(f"  - {first_line}")


if __name__ == "__main__":
    main()
