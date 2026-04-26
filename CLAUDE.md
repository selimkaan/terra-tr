# Terra — Claude Code Game Studios Configuration

City-scale GPS territory war game. Real city landmarks as bases. User-created neighborhood teams compete to capture, defend, and hold territory through physical presence and movement challenges. The game is an invisible health intervention — fitness outcomes are engineered into the mechanics.

**Tagline:** "Nobody wants to be treated. Everybody wants to win. TERRA makes those the same thing."

> Full project spec: /Users/ahmetakbiyik/Google Drive/My Drive/second_brain/terra/CLAUDE.md

---

## Studio Configuration

@.claude/docs/quick-start.md
@.claude/docs/coordination-rules.md
@.claude/docs/coding-standards.md
@.claude/docs/technical-preferences.md
@.claude/docs/context-management.md
@.claude/docs/directory-structure.md

---

## Tech Stack

| Layer | Tech |
|-------|------|
| Mobile | React Native (Expo) |
| Backend | FastAPI (Python 3.11+) |
| Database | Supabase (PostgreSQL + PostGIS) |
| Real-time | Supabase Realtime |
| Maps | Mapbox |
| Location | Expo Location (background GPS tracking) |
| Motion | Accelerometer via Expo Sensors |
| Auth | Supabase Auth |
| Storage | Supabase Storage |
| Build | Expo EAS |
| Backend hosting | TBD |

> Stack locked. See `design/design-decisions.md` §1.

---

## Core Principle

"User-driven collaboration, not autonomous execution."
Every task follows: Question → Options → Decision → Draft → Approval

Agents MUST ask permission before writing files.
Agents MUST show drafts before requesting approval.
Multi-file changes need explicit changeset approval.
No commits without user instruction.

---

## Project Structure

```
terra/
├── .claude/                  # Game Studios agent config (hooks, rules, docs)
│   ├── settings.json         # Project-scoped hooks + permissions
│   ├── hooks/                # Validation automation (commit, push, assets)
│   ├── agents/               # 49 specialized studio agents
│   ├── skills/               # 72 slash commands
│   ├── rules/                # Path-scoped coding rules
│   └── docs/                 # Agent reference docs + templates
├── src/
│   ├── core/                 # GPS engine, session management, team logic
│   ├── gameplay/             # Capture loop, base mechanics, points, scoring
│   ├── network/              # Supabase realtime, push notifications, sync
│   └── ui/                   # Screens, components, map layer
├── assets/
│   ├── art/                  # Icons, faction visuals, UI assets
│   ├── audio/                # SFX, ambient
│   └── data/                 # Base configs, faction balance tables
├── design/                   # GDDs, system specs, balance sheets
├── docs/                     # Architecture decisions (ADRs), technical reference
├── tests/                    # Unit, integration, playtest suites
├── prototypes/               # Isolated mechanic experiments
├── production/               # Sprint tracking, milestones
│   ├── sprints/
│   └── milestones/
└── tools/                    # Build scripts, asset pipeline
```

---

## Key Systems (build in this order)

1. **GPS presence layer** — background location tracking, base radius detection (~30m), 5km district map
2. **Capture loop** — 3-min walking challenge (movement confirmed by accelerometer), attacker/defender state machine
3. **Team system** — user-created, name + color, 1.5km GPS check at join, max 5 players, team chat
4. **Points & scoring** — hourly passive tick, capture/retake bonuses, corridor bonus, visit bonus, capture tokens
5. **Leaderboards** — team standings (total pts) + personal standings (individual pts), both district-scoped 5km
6. **Season system** — monthly reset on 1st, monthly trophies, personal XP + achievements never reset
7. **FTUE** — map orientation + one guided capture + hand-off, no account required before first capture
8. **Shareable moments** — notable event cards generated locally, one-tap native share sheet
9. **Health layer instrumentation** — analytics tracking health proxy metrics invisibly

---

## Non-obvious Design Decisions

- **Loss aversion is the primary movement driver** — the defender sprint generates the highest-intensity activity; protect this mechanic above all others
- **Attackers always earn something** — even a 20-min hold before retake keeps points; never punish bold play
- **Teams are playable from day one** — solo team of 1 is valid; no waiting period; join a team by being physically present within 1.5km
- **No factions** — teams pick name and color only; no playstyle identities to explain or balance
- **Monthly reset is the retention engine** — every 1st of the month is a fresh start; personal XP and achievements never reset
- **24hr lock prevents burnout** — players cannot obsessively grind the same location
- **GPS anti-spoofing is critical** — layered detection strategy defined in `design/design-decisions.md` §4; address before launch
- **Team cap at 5 keeps competition tight** — diminishing returns 1.0×–2.2×; corridor bonus rewards geographic focus over raw size

---

## Decisions Locked

See `design/design-decisions.md` for full rationale. Summary:

- **Tech stack** — React Native (Expo) + Mapbox + FastAPI + Supabase/PostGIS ✅
- **Base placement** — OSM auto-generation + admin approval gate; parks and named pedestrian streets only — no buildings ✅
- **Capture window** — 08:00–20:00 local time only; captures started before 20:00 but unfinished are cancelled at cutoff ✅
- **Sleep tracking** — removed ✅
- **GPS anti-spoofing** — layered detection (device + speed gate + sensor correlation + community) ✅
- **Team formation** — user-created, name + color only (no factions), 1.5km GPS check at join time, playable as team of 1 from day one, max 5 players, diminishing returns 1.0×–2.2× ✅
- **Competitive balance** — 5 capture tokens/day flat, corridor bonus (+10–35% passive on connected bases), per-capita standings ✅
- **Capture challenge** — walking only; 3 min movement within 30m radius; accelerometer confirms motion; timer pauses if still ✅
- **Team chat** — text only, last 50 messages, 7-day retention, system messages for game events ✅
- **Season = month** — resets 1st of month; top team gets District Champions trophy; per-capita winner gets Most Efficient trophy; both permanent on profile ✅
- **Leaderboards** — team (total pts) + personal (individual pts); both 5km district-scoped; monthly reset ✅
- **Personal stats** — XP level, all-time captures, distance walked, best corridor, longest stronghold, trophy history ✅
- **FTUE** — map tooltip → highlighted nearest base → guided capture → completion message → normal play; account created after first capture ✅
- **District visibility** — 5km radius for all district mechanics (map, leaderboard, morning summary) ✅
- **Shareable moments** — auto-generated card on notable events; locally generated; one-tap native share ✅
- **Privacy model** — squad sees each other in real-time; enemies anonymous and only revealed during active capture ✅
- **Morning summary** — single daily push at 07:45 local time; bases held, points earned, vulnerable bases; skipped if inactive 7+ days ✅
- **Solo path + friend system** — solo play from day one, points carry over; add friends by username/QR/proximity; request/invite to join team; captain approval gate ✅
- **Base ownership model** — all bases start neutral, no pre-assigned factions; bases persist until physically captured; 24hr lock still applies per capture event ✅
- **Territory visit bonus** — visit a held base (5+ min, 30m radius) = +25 pts; max 1 per base per day, 3 bases per player per day ✅
- **Stronghold marker** — base held 7 consecutive days gets visual upgrade; visible to all; enemies earn +20 pts bonus for capturing it ✅
- **District standings** — weekly top-5 leaderboard within ~3km radius; resets Monday; no global leaderboard ✅

## Open Questions

- [ ] New city onboarding process

## Parked

- **Monetization** — options documented in `design/monetization.md`, revisit after core is built

---

## Commit Style

```
feat: add GPS base radius detection
fix: capture timer resets on defender arrival
chore: update Supabase client
design: capture loop state machine spec
```

---

## Agent Instructions

Agents work from the open questions and system build order above. When picking up a task:

1. Read this CLAUDE.md and the second brain spec first
2. One system = one PR
3. Mobile-first — iOS and Android parity
4. Offline-aware — poor signal during walks; cache aggressively, sync on reconnect
5. Never hardcode secrets — use `.env` and `app.config.js`
6. GPS accuracy varies — always handle edge cases (no signal, low accuracy, rapid movement)
