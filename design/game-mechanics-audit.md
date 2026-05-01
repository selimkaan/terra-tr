# Terra — Game Mechanics Audit

*Generated: 2026-05-01*

---

## 1. All Point Sources

| # | Source | Amount | When | Multiplied by KOTH/Lucky? |
|---|--------|--------|------|--------------------------|
| 1 | **Capture base bonus** | 50 pts (floor, rises +10/day unclaimed) | First capturer of that base today | Yes |
| 2 | **First capture daily bonus** | +25 pts | Added to #1 for first capturer | Yes |
| 3 | **Stronghold break bonus** | +20 pts | Capturing a 7+ day stronghold | Yes |
| 4 | **Lucky base multiplier** | x3 on (#1 + #2 + #3) | First capturer of today's lucky base | — |
| 5 | **KOTH capture multiplier** | x2 on (#1 + #2 + #3) | Capturing a KOTH base | Overrides Lucky |
| 6 | **Bounty bonus** | +(bases_held - 4) x 25 | Previous owner held 5+ bases | Not multiplied (flat) |
| 7 | **Fortify own base** | +20 pts | Walk within 30m, tap fortify | No |
| 8 | **Fortify teammate's base** | +30 pts | Walk within 30m of teammate's base | No |
| 9 | **Daily active bonus** | +25 pts | First fortify or visit of the day | No |
| 10 | **Visit arrival** | +10 pts | Walk within 30m of any held base | No |
| 11 | **Visit passive** | +1 pt/hr | After registering a visit, until base changes hands | No |
| 12 | **Passive holding** | 2 pts/hr per base | Automatic, every hour | No |
| 13 | **Consecutive days** | +1 pt/hr per day held | Increments at midnight; resets on capture | No |
| 14 | **Corridor multiplier** | x1.25 / x1.60 / x2.00 on #12 | 2/3/4+ connected bases within 1km | No |
| 15 | **KOTH passive multiplier** | x2 on (#12 + #13 + #14) | KOTH bases earn double passive | — |

### Capture Points Formula
```
base_pts = capture_bonus_pts + 25 + (20 if stronghold)
multiplier = 2 if KOTH, 3 if Lucky (KOTH overrides Lucky), else 1
total = base_pts x multiplier + bounty
```

### Passive Pts/Hr Formula
```
per_base = (corridor_mult x 2 + consecutive_days) x (2 if KOTH else 1)
```

---

## 2. Example Scenarios

### Capture Points

| Scenario | Calculation | Total |
|----------|-------------|-------|
| Normal base, first capture | (50+25) x 1 | **75 pts** |
| Base held 3 days | (80+25) x 1 | **105 pts** |
| KOTH base | (50+25) x 2 | **150 pts** |
| Lucky base | (50+25) x 3 | **225 pts** |
| Stronghold break | (50+25+20) x 1 | **95 pts** |
| KOTH stronghold + bounty (8 bases) | (50+25+20) x 2 + 100 | **290 pts** |
| Ghost base | Normal pts, 0 tokens | Same formula |

### Passive Pts/Hr Per Base

| Setup | Day 0 | Day 7 | Day 14 |
|-------|-------|-------|--------|
| Isolated | 2 | 9 | 16 |
| 2-base corridor (x1.25) | 2.5 | 9.5 | 16.5 |
| 4-base corridor (x2.00) | 4 | 11 | 18 |
| KOTH isolated | 4 | 18 | 32 |
| KOTH in 4-base corridor | 8 | 22 | 36 |

### Daily Point Budgets by Strategy

| Strategy | Day 1 | Day 7 | Day 14 |
|----------|-------|-------|--------|
| **Corridor Builder** (4 connected, daily fortify) | ~460 | ~1,136 | ~1,936 |
| **Raider** (5 captures/day, don't hold) | ~750 | ~750 | ~750 |
| **KOTH Fighter** (hold 2 KOTH bases, fortify daily) | ~320 | ~1,080 | ~1,800 |
| **Defender** (2 bases, corridor, daily fortify) | ~230 | ~496 | ~760 |
| **Casual** (1 fortify + 1 visit/day) | ~80 | ~310 | ~540 |

---

## 3. Bugs Found

### Bug 1: KOTH passive 2x not shown in UI (MEDIUM)
`BasePanelSheet.tsx` computes `holdingPtsPerHr = 2 * corridorMult` without KOTH factor. KOTH bases display incorrect (halved) passive earnings to the player. The server awards correctly — only the display is wrong.

Correct the display

### Bug 2: Lucky/KOTH badge conflict (LOW)
If a base is both Lucky AND KOTH, both badges display (showing 3x and 2x separately). The server applies only 2x (KOTH overrides Lucky). Player may expect them to stack.

Prevent this to happen. They should be mutually exclusive

### Bug 3: Stronghold requires team — not documented (MEDIUM)
Tutorial says "Hold a base for 7 consecutive days" but `consecutive_days` only increments for bases with `team_id IS NOT NULL`. Solo players can never achieve stronghold. Tutorial and UI don't mention this.

Solo players also can achieve this, correct the mechanism

### Bug 4: Lucky base time is PST-only (LOW)
Tutorial says "Every day at 08:00" but the cron is 16:00 UTC. Only correct for UTC-8 (Palo Alto). Wrong for any other timezone.

make it local time

### Bug 5: Visit endpoint lacks GPS spoofing guard (MEDIUM)
`POST /visit/claim` checks proximity using client-provided lat/lon but has no speed-gate or spoofing flag (unlike capture endpoint). A user can register visits on 3 bases they're not physically near.

okay do this

### Bug 6: Daily active bonus not in tutorial or UI (LOW)
The +25 daily active bonus exists but is invisible to players. They earn it without knowing it exists.

make it visible

### Bug 7: KOTH multiplier column ignored by RPC (LOW / tech debt)
`koth_bases.multiplier` column exists (default 2) but `do_capture` hardcodes the check. The column is never read.

correct this

### Bug 8: Midnight race condition on fortified_until (LOW)
`midnight_bonus_tick` clears `fortified_until = NULL` for all bases at midnight. A base fortified at 23:59 has its flag cleared 1 minute later. Narrow timing window.

correct this.

---

## 4. Balance Questions

### Q1: Should consecutive_days be capped?
Currently unbounded. Day 30 = +30 pts/hr per base. This makes long-term holders nearly impossible to catch. **Capping at 7 (stronghold) would flatten the curve and let raiders compete.**

okay do this

### Q2: Is KOTH 2x + no fortify balanced?
A KOTH base earns 2x passive but can't be fortified — it can be taken every day. This creates a daily fight over these bases, which is good. But KOTH overriding Lucky (silently) means if a Lucky base happens to also be KOTH, the player gets 2x instead of 3x without knowing. **Should KOTH + Lucky stack (6x)? Or should they be mutually exclusive?**

no they should be mutually exclusive as I mentioned above. Also if a Koth is captured, put a 1 hour limit to make in able to recapture.

### Q3: Is the bounty too generous at high base counts?
A player holding 10 bases gives +150 bounty per capture. With 5 tokens, a raider earns 5 x (75+150) = 1,125 pts/day just from bounty farming. **This might make it too risky to hold 5+ bases, discouraging expansion.** Or it might be the intended counter — needs playtesting.

give fewer points for raiding to balance it out.

### Q4: Should solo players get strongholds?
Currently `consecutive_days` only increments for team-held bases (`team_id IS NOT NULL`). Solo players never build strongholds. **This seems like a bug, not a design choice.** A solo player holding a base for 30 days gets no recognition.
yes they should

### Q5: Should the daily active bonus trigger on capture too?
Currently only fortify and visit trigger the +25. A player who captures 5 bases but never fortifies or visits gets no daily bonus. **The intent was to avoid double-dipping with the +25 first-capture bonus, but it punishes capture-only players.**

they already get capture points, make it if you want you can refine them daily capture additional bonus as daily active bonus as well. I think it is a goode idea to simply.

### Q6: Is visit income (+1 pt/hr) meaningful?
3 bases x 1 pt/hr = 3 pts/hr maximum from visits. Compare: 1 base with a corridor earns 2.5+ pts/hr passively. **Visit is currently a rounding error.** Increasing to 3 pts/hr would make it a real strategy (~9 pts/hr from 3 bases).

okay do this.



### Q7: Is premium too strong?
- Free: 5 captures/day, manual tap for everything
- Premium: unlimited captures, auto-capture/fortify/visit

make premium 20 tokens daily

A premium player walking a 3km route through town could auto-capture 15+ bases while a free player gets 5. **The gap is large but mitigated by the fortify/defense requirement — you still need to walk back daily.** Consider capping premium at 10 captures/day?

### Q8: Token refresh time is confusing
Tokens reset at 16:00 UTC (08:00 PST). The HUD shows "reset in Xh Xm" based on UTC. The tutorial says "tokens reset every morning." For non-PST players this is misleading. **Should be city-local midnight like other resets.**
yes make it city local
---

### Design Decision: Should visit and fortify consume tokens?

**Recommendation: No.** Tokens should gate offensive actions (captures) only. A player with 4 bases needs to walk to each one daily to fortify — the physical walk IS the cost. Adding token cost to fortify punishes the most engaged players. The 20-token premium cap already limits capture spam. Visits are a secondary income source (3 pts/hr) that rewards exploration without competing with captures for token budget.

---

## 5. Changes Applied (Migration 043)

| # | Change | Status |
|---|--------|--------|
| Bug 1 | KOTH 2x passive shown correctly in BasePanelSheet | DONE |
| Bug 2 | Lucky/KOTH mutually exclusive (pick_lucky_bases excludes KOTH bases) | DONE |
| Bug 3 | Solo strongholds enabled (consecutive_days increments for all owned bases) | DONE |
| Bug 4 | Lucky base cron city-aware (fires at local 08:00) | DONE |
| Bug 5 | Speed-gate added to visit endpoint | DONE |
| Bug 6 | Daily active bonus (+25) in tutorial + shown in capture alerts | DONE |
| Bug 7 | KOTH multiplier read from DB column (not hardcoded) | DONE |
| Bug 8 | Midnight race fix (only clears yesterday's fortified_until) | DONE |
| Q1 | Consecutive days capped at 7 in passive tick | DONE |
| Q2 | KOTH 1-hour recapture cooldown (replaces same-day lock) | DONE |
| Q3 | Bounty reduced to 15 pts per base above 4 (was 25) | DONE |
| Q4 | Solo strongholds (same as Bug 3) | DONE |
| Q5 | Daily active bonus triggers on captures too (unified +25) | DONE |
| Q6 | Visit income increased to 3 pts/hr (was 1) | DONE |
| Q7 | Premium = 20 tokens/day (was unlimited) | DONE |
| Q8 | Token refresh at city-local midnight (was 16:00 UTC) | DONE |

---

## 6. Updated Cron Jobs

| Job | Schedule | Function | Notes |
|-----|----------|----------|-------|
| `passive-tick` | Every hour | `run_passive_tick()` | Awards holding points (consecutive_days capped at 7, KOTH 2x) |
| `reset-capture-tokens` | Every hour (city-aware) | `reset_capture_tokens_cityaware()` | Free: 5 tokens, Premium: 20 tokens, fires at local midnight |
| `midnight-bonus-tick` | Every hour (city-aware) | `midnight_bonus_tick()` | Resets/increments capture_bonus_pts, clears yesterday's fortified_until only |
| `update-strongholds` | Every hour (city-aware) | `update_strongholds()` | Increments consecutive_days for ALL owned bases (team + solo) |
| `morning-summary` | 15:45 UTC daily | Edge Function | Push notification |
| `pick-lucky-bases` | Every hour (city-aware) | `pick_lucky_bases_cityaware()` | Picks lucky base at local 08:00, excludes KOTH bases |
| `mark-ghost-bases` | 08:00 UTC daily | `mark_ghost_bases()` | Marks inactive player bases |
| `season-reset` | 00:00 UTC on 1st | `run_season_reset()` | Monthly reset |

---

## 7. Updated Point Sources (Final)

| Source | Amount | Notes |
|--------|--------|-------|
| Capture base bonus | 50+ pts | Rises +10/day unclaimed |
| First capture daily bonus | +25 pts | Per-base, first capturer of day |
| Stronghold break | +20 pts | Breaking 7+ day stronghold |
| Lucky base | 3x multiplier | First capturer only, excludes KOTH bases |
| KOTH capture | 2x multiplier | Read from DB column, overrides Lucky |
| Bounty | +(bases-4) x 15 | Reduced from 25 to 15 per base |
| Fortify own | +20 pts | |
| Fortify teammate | +30 pts | |
| Daily active bonus | +25 pts | First action of day (capture, fortify, or visit) |
| Visit arrival | +10 pts | First visit per base per day |
| Visit passive | +3 pts/hr | Increased from 1. Until base changes hands. |
| Passive holding | 2 pts/hr | Per base |
| Consecutive days | +1 pts/hr/day | Capped at +7 (stronghold) |
| Corridor | x1.25/x1.60/x2.00 | On base rate only |
| KOTH passive | 2x | On total passive (base rate + days + corridor) |
| Premium tokens | 20/day | Was unlimited |
| Free tokens | 5/day | Unchanged |

### Updated Strategy Comparison (pts/day)

| Strategy | Day 1 | Day 7 | Day 14 |
|----------|-------|-------|--------|
| **Corridor Builder** (4 connected, daily fortify) | ~460 | ~744 | ~744 |
| **KOTH Fighter** (hold 2 KOTH, daily fight) | ~420 | ~840 | ~840 |
| **Raider** (5 captures/day on high-value) | ~750 | ~750 | ~750 |
| **Defender** (2 bases, corridor, daily fortify) | ~230 | ~430 | ~430 |
| **Visitor** (3 visits + 1 fortify/day) | ~280 | ~500 | ~500 |

With consecutive_days capped at 7, the corridor builder plateaus and the raider stays competitive long-term. KOTH fighter is the strongest sustained strategy but requires daily effort (can't fortify KOTH). Multiple viable strategies exist.
