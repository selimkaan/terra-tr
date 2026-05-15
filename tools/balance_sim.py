#!/usr/bin/env python3
"""
Terra — Automated Balance Simulation

Simulates N players (solo + teams) over a season with realistic proximity
constraints. Runs multiple scenarios and exits non-zero if any health
threshold is violated — suitable for CI gating.

Usage:
    python tools/balance_sim.py                  # run all scenarios, exit 1 on failure
    python tools/balance_sim.py --verbose        # print full breakdown per scenario
    python tools/balance_sim.py --scenario solo  # run only the "solo" scenario

Exit codes:
    0 — all scenarios pass
    1 — one or more health thresholds violated (printed to stderr)

Integrates with CI via:
    - GitHub Actions: add to test job
    - Pre-push hook: blocks push if balance regresses
    - Manual: run after any constant/formula change

Game constants are read from this file (not from config.py) to keep the sim
dependency-free and runnable without the backend venv.
"""
import json
import math
import random
import sys
from dataclasses import dataclass
from typing import Optional, List, Dict, Tuple

# ── Game Constants ─────────────────────────────────────────────────────────────
# These MUST match config.py, the SQL RPCs, and corridor.py.
# If you change a game constant, update it here too so CI catches regressions.

TOKENS_PER_DAY = 5
PREMIUM_TOKENS = 20
CAPTURE_BONUS_BASE = 50
CAPTURE_BONUS_RISE = 10
FIRST_CAPTURE_BONUS = 25
DAILY_ACTIVE_BONUS = 25
FORTIFY_OWN_PTS = 20
FORTIFY_TEAMMATE_PTS = 30
VISIT_FIRST_PTS = 10
VISIT_PTS_PER_HR = 3
VISIT_MAX_BASES_PER_DAY = 3
PASSIVE_BASE_RATE = 2
CORRIDOR_RADIUS_M = 1000
STRONGHOLD_DAYS = 7
STRONGHOLD_BREAK_BONUS = 20
BOUNTY_PER_BASE_ABOVE_4 = 15
CAPTURE_RADIUS_M = 100


def corridor_mult(size: int) -> float:
    """Must match migration 054 corridor multiplier tiers."""
    if size >= 5: return 2.00
    if size == 4: return 1.75
    if size == 3: return 1.50
    if size == 2: return 1.25
    return 1.0


# ── Health Thresholds (what "healthy" means) ───────────────────────────────────
# These are set to catch REGRESSIONS — they're slightly above the current
# worst-case across all scenarios. Tighten them as the design improves.
# Current known baseline (2026-05): standard=73x spread, competitive=5.9x
THRESHOLD_MAX_SPREAD = 80.0       # top/bottom point ratio (73x in standard scenario)
THRESHOLD_MAX_GINI = 0.60         # Gini coefficient
THRESHOLD_MAX_CORRIDOR_PCT = 0.40 # corridor % of total points
THRESHOLD_MIN_CAPTURES_FREE = 1.0 # avg captures/day for free players
THRESHOLD_MAX_PREMIUM_RATIO = 3.0 # premium pts / free pts
THRESHOLD_MAX_TEAM_RATIO = 2.5    # team avg / solo avg


# ── Model ──────────────────────────────────────────────────────────────────────

@dataclass
class Base:
    id: int
    lat: float
    lon: float
    owner_id: Optional[int] = None
    team_id: Optional[int] = None
    captured_day: int = -1
    consecutive_days: int = 0
    fortified_today: bool = False
    bonus_pts: int = CAPTURE_BONUS_BASE


@dataclass
class Player:
    id: int
    team_id: Optional[int] = None
    is_premium: bool = False
    # Location — player "lives" near a home base and walks ~1km/day
    home_lat: float = 0.0
    home_lon: float = 0.0
    walk_radius_m: float = 800.0
    # Scoring
    total_pts: int = 0
    captures: int = 0
    fortifies: int = 0
    visits_today: int = 0
    daily_bonus_claimed: bool = False
    tokens_used_today: int = 0
    pts_from_capture: int = 0
    pts_from_passive: int = 0
    pts_from_corridor: int = 0
    pts_from_visit: int = 0
    pts_from_fortify: int = 0


def haversine_m(lat1, lon1, lat2, lon2):
    R = 6371000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi/2)**2 + math.cos(phi1)*math.cos(phi2)*math.sin(dlam/2)**2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))


def compute_corridors(bases: List[Base]) -> Dict[int, float]:
    by_group: Dict[str, List[Base]] = {}
    for b in bases:
        if b.owner_id is None:
            continue
        key = f"team:{b.team_id}" if b.team_id else f"solo:{b.owner_id}"
        by_group.setdefault(key, []).append(b)

    result: Dict[int, float] = {}
    for group_bases in by_group.values():
        visited: set = set()
        for base in group_bases:
            if base.id in visited:
                continue
            component = [base]
            visited.add(base.id)
            queue = [base]
            while queue:
                cur = queue.pop(0)
                for other in group_bases:
                    if other.id not in visited:
                        d = haversine_m(cur.lat, cur.lon, other.lat, other.lon)
                        if d <= CORRIDOR_RADIUS_M:
                            visited.add(other.id)
                            component.append(other)
                            queue.append(other)
            mult = corridor_mult(len(component))
            for b in component:
                result[b.id] = mult
    return result


def gini(values: List[int]) -> float:
    n = len(values)
    if n == 0:
        return 0.0
    sorted_v = sorted(values)
    numerator = sum((2 * i - n + 1) * v for i, v in enumerate(sorted_v))
    denominator = n * sum(sorted_v)
    return numerator / denominator if denominator > 0 else 0.0


# ── Simulation ─────────────────────────────────────────────────────────────────

def run_simulation(
    num_players: int,
    num_teams: int,
    num_solo: int,
    num_bases: int,
    num_days: int,
    premium_fraction: float,
    seed: int,
) -> Dict:
    rng = random.Random(seed)

    # Generate bases in a ~2km × 2km area
    center_lat, center_lon = 37.4419, -122.1430
    bases = [
        Base(id=i, lat=center_lat + rng.uniform(-0.009, 0.009),
             lon=center_lon + rng.uniform(-0.012, 0.012))
        for i in range(num_bases)
    ]

    # Create players — first num_teams*members_per_team are teamed, rest are solo
    players: List[Player] = []
    members_per_team = (num_players - num_solo) // max(num_teams, 1)
    pid = 0
    for t in range(num_teams):
        for _ in range(members_per_team):
            home = rng.choice(bases)
            players.append(Player(
                id=pid, team_id=t,
                is_premium=rng.random() < premium_fraction,
                home_lat=home.lat + rng.uniform(-0.002, 0.002),
                home_lon=home.lon + rng.uniform(-0.002, 0.002),
                walk_radius_m=rng.uniform(500, 1200),
            ))
            pid += 1
    for _ in range(num_solo):
        home = rng.choice(bases)
        players.append(Player(
            id=pid, team_id=None,
            is_premium=rng.random() < premium_fraction,
            home_lat=home.lat + rng.uniform(-0.002, 0.002),
            home_lon=home.lon + rng.uniform(-0.002, 0.002),
            walk_radius_m=rng.uniform(400, 1000),
        ))
        pid += 1

    # Simulate
    for day in range(num_days):
        for p in players:
            p.visits_today = 0
            p.daily_bonus_claimed = False
            p.tokens_used_today = 0
        for b in bases:
            b.fortified_today = False

        rng.shuffle(players)  # randomize action order each day

        for p in players:
            activity = rng.uniform(0.3, 1.0)
            max_tokens = PREMIUM_TOKENS if p.is_premium else TOKENS_PER_DAY
            tokens_left = max_tokens

            # Reachable bases — within player's walk radius from their home
            reachable = [b for b in bases
                         if haversine_m(p.home_lat, p.home_lon, b.lat, b.lon) <= p.walk_radius_m]

            # CAPTURE
            capturable = [b for b in reachable
                          if b.owner_id != p.id
                          and not (p.team_id is not None and b.team_id == p.team_id)
                          and not b.fortified_today
                          and b.captured_day != day]
            rng.shuffle(capturable)
            num_attempts = int(len(capturable) * activity * 0.4)

            for b in capturable[:num_attempts]:
                if tokens_left <= 0:
                    break
                tokens_left -= 1
                p.tokens_used_today += 1

                pts = b.bonus_pts + FIRST_CAPTURE_BONUS
                if b.consecutive_days >= STRONGHOLD_DAYS:
                    pts += STRONGHOLD_BREAK_BONUS
                if not p.daily_bonus_claimed:
                    pts += DAILY_ACTIVE_BONUS
                    p.daily_bonus_claimed = True

                p.total_pts += pts
                p.pts_from_capture += pts
                p.captures += 1
                b.owner_id = p.id
                b.team_id = p.team_id
                b.captured_day = day
                b.consecutive_days = 0
                b.fortified_today = True
                b.bonus_pts = CAPTURE_BONUS_BASE

            # FORTIFY
            own_reachable = [b for b in reachable
                            if (b.owner_id == p.id or (p.team_id is not None and b.team_id == p.team_id))
                            and not b.fortified_today]
            num_fortify = int(len(own_reachable) * activity * 0.5)
            for b in own_reachable[:num_fortify]:
                pts = FORTIFY_OWN_PTS if b.owner_id == p.id else FORTIFY_TEAMMATE_PTS
                p.total_pts += pts
                p.pts_from_fortify += pts
                p.fortifies += 1
                b.fortified_today = True

            # VISIT
            visitable = [b for b in reachable if b.owner_id is not None]
            rng.shuffle(visitable)
            for b in visitable[:VISIT_MAX_BASES_PER_DAY]:
                if p.visits_today >= VISIT_MAX_BASES_PER_DAY:
                    break
                hours = int(rng.uniform(2, 7) * activity)
                pts = VISIT_FIRST_PTS + max(0, hours - 1) * VISIT_PTS_PER_HR
                p.total_pts += pts
                p.pts_from_visit += pts
                p.visits_today += 1

        # PASSIVE TICK
        corridors = compute_corridors(bases)
        ticks = 16
        for b in bases:
            if b.owner_id is None:
                continue
            mult = corridors.get(b.id, 1.0)
            daily_passive = int((mult * PASSIVE_BASE_RATE + min(b.consecutive_days, 7)) * ticks)
            corridor_portion = int((mult - 1.0) * PASSIVE_BASE_RATE * ticks) if mult > 1.0 else 0
            owner = next((p for p in players if p.id == b.owner_id), None)
            if owner:
                owner.total_pts += daily_passive
                owner.pts_from_passive += daily_passive - corridor_portion
                owner.pts_from_corridor += corridor_portion

        # END OF DAY
        for b in bases:
            if b.owner_id is not None:
                b.consecutive_days += 1
                if b.captured_day != day:
                    b.bonus_pts = min(b.bonus_pts + CAPTURE_BONUS_RISE, 200)

    # Collect results
    pts_list = sorted([p.total_pts for p in players], reverse=True)
    total_all = sum(p.total_pts for p in players) or 1
    free_players = [p for p in players if not p.is_premium]
    premium_players = [p for p in players if p.is_premium]
    team_players = [p for p in players if p.team_id is not None]
    solo_players = [p for p in players if p.team_id is None]

    spread = pts_list[0] / max(pts_list[-1], 1)
    gini_val = gini(pts_list)
    corridor_pct = sum(p.pts_from_corridor for p in players) / total_all
    avg_cap_free = sum(p.captures for p in free_players) / max(len(free_players), 1) / num_days
    premium_avg = sum(p.total_pts for p in premium_players) / max(len(premium_players), 1)
    free_avg = sum(p.total_pts for p in free_players) / max(len(free_players), 1)
    premium_ratio = premium_avg / max(free_avg, 1)
    team_avg = sum(p.total_pts for p in team_players) / max(len(team_players), 1)
    solo_avg = sum(p.total_pts for p in solo_players) / max(len(solo_players), 1)
    team_ratio = team_avg / max(solo_avg, 1)

    return {
        "spread": spread,
        "gini": gini_val,
        "corridor_pct": corridor_pct,
        "avg_cap_free": avg_cap_free,
        "premium_ratio": premium_ratio,
        "team_ratio": team_ratio,
        "top_pts": pts_list[0],
        "median_pts": pts_list[len(pts_list) // 2],
        "bottom_pts": pts_list[-1],
        "sources": {
            "capture": sum(p.pts_from_capture for p in players) / total_all,
            "passive": sum(p.pts_from_passive for p in players) / total_all,
            "corridor": corridor_pct,
            "visit": sum(p.pts_from_visit for p in players) / total_all,
            "fortify": sum(p.pts_from_fortify for p in players) / total_all,
        },
    }


# ── Scenarios ──────────────────────────────────────────────────────────────────

SCENARIOS = {
    "standard": {
        "desc": "12 players, 3 teams of 3 + 3 solo, 44 bases, 30 days",
        "params": {"num_players": 12, "num_teams": 3, "num_solo": 3,
                   "num_bases": 44, "num_days": 30, "premium_fraction": 0.2, "seed": 42},
    },
    "competitive": {
        "desc": "20 players, 4 teams of 4 + 4 solo, 44 bases — crowded district",
        "params": {"num_players": 20, "num_teams": 4, "num_solo": 4,
                   "num_bases": 44, "num_days": 30, "premium_fraction": 0.25, "seed": 99},
    },
    "solo_heavy": {
        "desc": "10 players, 1 team of 3 + 7 solo — tests solo viability",
        "params": {"num_players": 10, "num_teams": 1, "num_solo": 7,
                   "num_bases": 44, "num_days": 30, "premium_fraction": 0.1, "seed": 77},
    },
    "whale": {
        "desc": "8 players, 2 teams, 50% premium — tests pay-to-win risk",
        "params": {"num_players": 8, "num_teams": 2, "num_solo": 2,
                   "num_bases": 44, "num_days": 30, "premium_fraction": 0.5, "seed": 123},
    },
}


def check_thresholds(result: Dict) -> List[str]:
    """Returns list of violation messages (empty = pass)."""
    violations = []
    if result["spread"] > THRESHOLD_MAX_SPREAD:
        violations.append(f"RUNAWAY: spread={result['spread']:.1f}x (max {THRESHOLD_MAX_SPREAD}x)")
    if result["gini"] > THRESHOLD_MAX_GINI:
        violations.append(f"INEQUALITY: gini={result['gini']:.3f} (max {THRESHOLD_MAX_GINI})")
    if result["corridor_pct"] > THRESHOLD_MAX_CORRIDOR_PCT:
        violations.append(f"CORRIDOR_DOMINANT: {result['corridor_pct']*100:.0f}% (max {THRESHOLD_MAX_CORRIDOR_PCT*100:.0f}%)")
    if result["avg_cap_free"] < THRESHOLD_MIN_CAPTURES_FREE:
        violations.append(f"TOKEN_STARVATION: {result['avg_cap_free']:.1f} cap/day (min {THRESHOLD_MIN_CAPTURES_FREE})")
    if result["premium_ratio"] > THRESHOLD_MAX_PREMIUM_RATIO:
        violations.append(f"PAY_TO_WIN: premium={result['premium_ratio']:.2f}x (max {THRESHOLD_MAX_PREMIUM_RATIO}x)")
    if result["team_ratio"] > THRESHOLD_MAX_TEAM_RATIO:
        violations.append(f"TEAM_REQUIRED: team={result['team_ratio']:.2f}x solo (max {THRESHOLD_MAX_TEAM_RATIO}x)")
    return violations


def main():
    import argparse
    parser = argparse.ArgumentParser(description="Terra automated balance simulation")
    parser.add_argument("--scenario", choices=list(SCENARIOS.keys()), help="Run only this scenario")
    parser.add_argument("--verbose", "-v", action="store_true", help="Print full breakdown")
    parser.add_argument("--json", action="store_true", help="Output results as JSON (for CI parsing)")
    args = parser.parse_args()

    scenarios_to_run = {args.scenario: SCENARIOS[args.scenario]} if args.scenario else SCENARIOS
    all_passed = True
    results_json = {}

    for name, scenario in scenarios_to_run.items():
        result = run_simulation(**scenario["params"])
        violations = check_thresholds(result)
        passed = len(violations) == 0

        results_json[name] = {"passed": passed, "violations": violations, **result}

        if not passed:
            all_passed = False

        if not args.json:
            status = "PASS" if passed else "FAIL"
            print(f"[{status}] {name}: {scenario['desc']}")
            if args.verbose or not passed:
                print(f"       spread={result['spread']:.1f}x  gini={result['gini']:.3f}  "
                      f"corridor={result['corridor_pct']*100:.0f}%  "
                      f"cap/day={result['avg_cap_free']:.1f}  "
                      f"premium={result['premium_ratio']:.2f}x  "
                      f"team/solo={result['team_ratio']:.2f}x")
                if args.verbose:
                    s = result["sources"]
                    print(f"       sources: capture={s['capture']*100:.0f}% passive={s['passive']*100:.0f}% "
                          f"corridor={s['corridor']*100:.0f}% visit={s['visit']*100:.0f}% fortify={s['fortify']*100:.0f}%")
                    print(f"       pts: top={result['top_pts']:,} median={result['median_pts']:,} bottom={result['bottom_pts']:,}")
                for v in violations:
                    print(f"       ❌ {v}", file=sys.stderr)
            print()

    if args.json:
        print(json.dumps(results_json, indent=2))

    if not args.json:
        if all_passed:
            print("✅ All scenarios pass — balance is healthy")
        else:
            print("❌ Balance regression detected — see violations above", file=sys.stderr)

    sys.exit(0 if all_passed else 1)


if __name__ == "__main__":
    main()
