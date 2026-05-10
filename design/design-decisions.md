# Terra — Design Decisions

_Last updated: 2026-05-09_
_Status: Active_

---

## 1. Tech Stack

**Mobile: React Native (Expo)**
- Same stack as walkie-journalie — shared knowledge, proven GPS/sensor setup
- Expo Location: foreground-only tracking (see §20)
- Expo Notifications: push notifications for base alerts and morning summary
- EAS Build: cross-platform iOS + Android

**Maps: Mapbox**
- Custom dark styling fits Terra's aesthetic
- Offline tile caching for poor-signal areas during walks
- Clustering for dense base markers
- Better custom overlay control than Google Maps

**Backend: FastAPI + Supabase (PostGIS)**
- PostGIS handles proximity queries (`ST_DWithin` for 30m radius)
- Supabase Realtime for live base state, squad alerts, capture timers
- Supabase Auth + Row Level Security enforces privacy model natively

> Terra and walkie-journalie share the same stack — no new technology to learn.

---

## 2. Base Placement — OSM Algorithm + Admin Gate

**Approach:** Auto-generate candidates from OpenStreetMap, admin approves before going live.

### Valid Base Types

Bases may only be placed on **outdoor public spaces** — never on or inside buildings.

| Allowed | OSM tags |
|---------|----------|
| Parks & gardens | `leisure=park`, `leisure=garden` |
| Sports pitches | `leisure=pitch` (named, outdoor, public) |
| Named pedestrian streets & plazas | `highway=pedestrian` (named only) |
| Trails & footpaths | `highway=footway`, `highway=path` (named only) |
| Marketplaces | `amenity=marketplace` |

| Excluded | Reason |
|----------|--------|
| Buildings, entrances, interiors | Not outdoors; inaccessible at night |
| Monuments, fountains, viewpoints | Attached to or inside structures too often |
| Hilltops / natural peaks | Access varies; not walkable in all cities |
| Any `private=yes` feature | Not publicly accessible |
| Unnamed features | No identifiable landmark for players to navigate to |

### Algorithm Steps

1. **Query OSM** for features matching allowed tags above
2. **Filter** — exclude buildings, private features, unnamed features, anything tagged `indoor=yes` or `access=private`
3. **Space** — minimum 200m between any two bases; maximum 500m gap (no dead zones)
4. **Admin review** — flagged candidates shown on admin map with satellite overlay; admin approves, rejects, or adjusts GPS pin (~1 hour to validate a new city)

### Parks weighted higher
Parks and named pedestrian streets are the primary base types. They force players into open outdoor space, support the nature exposure health mechanic, and remain accessible and safe at all valid play hours.

---

## 3. Sleep Tracking

**Removed.** The Rested buff, Sleep Sync mechanic, and health layer row are deleted from the design.

---

## 4. GPS Anti-Spoofing Strategy

**Core insight:** Capture is instant on proximity — spoofing must fake GPS placement within 30m. Build layered detection to catch this.

### Detection Layers

| Layer | Method | What it catches |
|-------|--------|----------------|
| Device | Android `isMockLocationEnabled`; iOS jailbreak heuristics | Obvious spoof apps on unmodified devices |
| Speed gate | Flag if GPS moves >25 km/h between captures | Teleporting between bases |
| Timing consistency | Compare GPS timestamp vs. device clock vs. server-received timestamp | Replay attacks and injection tools |
| Trajectory plausibility | Post-capture: check GPS path for impossible pivots or straight-line teleport segments | Spoofers who passed real-time checks |
| Community | "Report suspected spoof" button at a base — 3 independent reports in 24h triggers human review | Persistent spoofers who pass technical checks |

### Enforcement Policy

| Detection count | Penalty |
|----------------|---------|
| 1st | 24hr base interaction ban (warning) |
| 2nd | 7-day ban |
| 3rd | Permanent ban |
| False positive | In-app appeal path |

**Key principle:** Don't hard-block on first detection — degrade silently (points appear to score normally, flagged for review). Hard blocks are easy to probe and reverse-engineer.

---

## 4b. Capture Window

**Captures are only allowed between 08:00 and 20:00 (local time).**

- Outside this window, bases are locked — no capture timer can be started, no capture challenge activates
- Passive point ticking continues overnight for bases already held
- Squad alerts for out-of-window attempts are suppressed (no false urgency at night)
- The map shows a visual lock indicator on all bases outside the capture window

**Why:**
- Bases are on streets and parks — safety after dark
- Prevents antisocial play (midnight raids disrupting sleep)
- Creates a clean, predictable daily rhythm without needing explicit design rules around "raid windows"

**Edge case:** A capture started at 19:58 and still in progress at 20:00 is cancelled immediately. Attacker keeps any points earned during the partial hold.

---

## 5. Team Formation & Proximity

### User-Created Teams

Any player can create a team immediately from day one — no waiting period, no verification. Teams pick a **name and color**. No faction identities. Max 5 players per team.

A solo player with no teammates is a team of 1. Full game mechanics available immediately.

### Proximity Requirement: 1.5km Radius

Members must be **physically within 1.5km of the team anchor** at the moment of joining.

- Proximity is checked using current GPS location at join time
- No home zone verification — join check is instant
- If you accept an invite while outside 1.5km, it is rejected with a clear message
- The game naturally enforces local-ness: members who live far away can't sprint to defend bases, so the proximity is self-policing long-term

### Team Anchor Point

- Anchor = GPS location of the founding member at the moment of team creation
- Anchor is locked after creation — does not drift as new members join
- Founder leaves: anchor stays, remaining members elect a new captain

### Size → Power (Diminishing Returns)

| Team size | Point rate multiplier |
|-----------|----------------------|
| 1 player  | 1.0× |
| 2 players | 1.3× |
| 3 players | 1.6× |
| 4 players | 1.9× |
| 5 players | 2.2× (cap) |

A full team of 5 earns 2.2× the points of a solo player. The gap between any two adjacent sizes is 0.3× — no single member joining feels like a massive power spike.

### Edge Cases

- **Team is full at 5:** Join requests blocked with a clear message — no waitlist
- **Team drops to 1 member:** Remains active — solo team, full mechanics still available
- **Team dissolves (captain deletes it):** Held bases become neutral immediately

---

## 6. Privacy Model

**Rule: Your squad sees you. Everyone else is blind.**

### Three Visibility States

```
INVISIBLE  — default for all players at all times
ALLIED     — visible to your squad only (real-time dot on map)
REVEALED   — visible to all as an anonymous dot (only during active capture at a base)
```

### What Your Squad Sees

- Your live position as a colored team dot (no name shown by default)
- Squad members within 500m: pinpoint dot with accuracy zone ring
- Squad members >500m: directional arrow only (not precise location)
- Offline squad members: last-seen timestamp ("Kai — 12 min ago")

### What Enemies See

- Nothing during normal play
- During active capture: an **anonymous dot snapped to base center** (not your real GPS pin — cannot be used to triangulate your exact location)
- After capture resolves: dot disappears, no trace

### Data Retention

| Data | Retention |
|------|-----------|
| Live location | In-memory only — never written to DB |
| Base interaction events | 30 days — stores "Player X at Base Y at time T" only, no GPS coordinates |
| Session route / GPS trail | Never stored — stays on device only |
| Squad co-presence log | 7 days — used for Alliance formation only |

### Edge Cases

- **Anonymized attacker dot:** Snapped to base center. Enemy cannot triangulate exact position even during a raid.
- **Squad leave:** Location broadcasting stops instantly.

---

## 7. Morning Summary Notification

A single daily push notification sent at **07:45 local time** (15 min before capture window opens).

**Content:**
- Bases held overnight and points earned passively
- How many bases are currently vulnerable (enemy-held or uncontested)
- One action prompt ("3 bases open at dawn — be first")

**Rules:**
- One notification per day maximum — never more
- Skipped if player holds 0 bases (nothing to report)
- Respects OS-level notification opt-out
- No notification if player has been inactive for 7+ days (avoid pestering churned users)

**Why 07:45:** Capture window opens at 08:00. The notification lands while players are getting ready, giving them time to decide whether to make a morning move. Not an alarm, a briefing.

---

## 8. Solo Path & Friend System

### Solo Play (Before Joining a Team)

Solo play is fully enabled from day one — no waiting period, no verification.

- Solo players can capture bases, earn points, and hold territory independently
- Solo points accumulate in a **personal total** that carries over when they join a team
- Solo players appear on the map as unaffiliated (no team color) — neutral to all teams
- Solo bases can be captured by any team without the normal defender alert (no squad to alert)
- Solo capture is identical to team play — same physical mechanic, same rules

### Friend System

Solo players (and team members) can add friends by:
- **Username search** — search by exact username
- **QR code / share link** — tap "Add Friend," share link or show QR; recipient adds directly
- **Proximity tap** — two players physically next to each other can tap to add (Bluetooth handshake, no GPS precision needed)

Friends are visible on your friends list with their current team and faction (if any). Friend locations are **not** shared on the map — friendship is social, not tactical.

### Joining a Team via Friends

Three paths:

| Action | Who initiates | Proximity check |
|--------|--------------|----------------|
| Request to join a friend's team | Solo player requests | Checked at request time — rejected if outside 1.5km of team anchor |
| Friend invites you to their team | Team captain or member sends invite | Checked when invite is accepted |
| Accept open invite link | Solo player taps shared link | Checked on tap |

**Proximity rejection message:** "You're too far from this team's area. Your home zone needs to be within 1.5km of their territory."

**Captain approval:** All join requests (including friend requests) require captain approval — no one joins without the captain accepting. Prevents teams being flooded by requests.

### Edge Cases

- Friend requests have no proximity requirement — you can be friends with anyone anywhere
- A friend on an enemy team stays a friend — you just fight over bases
- If a friend's team is full (5 players), the join request is blocked with a clear message
- Invite accepted outside 1.5km: rejected immediately with location explanation

---

## 9. Stronghold Marker

A base held by the same team for **7 consecutive days** earns a **Stronghold** status.

**Visual:**
- Distinct map icon (upgraded marker — e.g., reinforced ring or glow effect in faction color)
- Visible to all players regardless of faction — enemies can see your strongholds
- Label shows consecutive days held ("Stronghold · Day 11")

**Gameplay:**
- No mechanical advantage — purely visual and social
- Strongholds are high-value raid targets: enemies get a **+20 pts bonus** for capturing a Stronghold (on top of normal capture points)
- This makes long-held bases magnets for conflict, not safe forever

**Reset:**
- Stronghold status is lost the moment the base is captured by another team
- Day counter resets to 0 — must be held 7 consecutive days again to regain status

---

## 10. District Standings

A weekly leaderboard showing the **top 5 teams in your district** by points earned that week.

**Scope:**
- District = 5km radius around the player's current location (overlapping districts allowed)
- Resets every Monday at 00:00 local time
- Shows: rank, team name, team color, points this week, bases currently held

**Visibility:**
- Visible to all players in the district — including enemies
- Your own team is always shown even if outside top 5 (with your actual rank)
- No global leaderboard — local competition only, keeps it neighborhood-scale

**Why no global leaderboard:** A city-wide or global ranking favors large cities and early adopters. District-only keeps every neighborhood competitive regardless of total player count.

---

## 11. Base Ownership Model

### No Pre-Assigned Bases

All bases start **neutral**. There are no faction home bases. Any team can capture any base from the start.

- The map at launch is entirely neutral (grey)
- Teams capture bases by physical presence — be within 30m and tap
- Whatever your team currently holds = your territory

**Why:** Pre-assigned home bases create artificial advantage. With user-created neighborhood teams, geography already determines which bases each team will naturally contest — teams near a base can defend it fastest. No rules needed to enforce this.

### Bases Persist Until Physically Captured

Bases do **not** reset during the month. A base stays held by the team that captured it until another team physically captures it.

- 24hr capture lock still applies — once a base changes hands, it cannot be contested again for 24 hours
- A team can hold a base for days or weeks within a season if no one challenges them
- This makes Strongholds (§9) feel genuinely earned within the season

### Monthly Season Reset

On the **1st of every month at 00:00 local time**, all bases reset to neutral.

- Every team starts the new season from zero territory
- Points totals and district standings reset
- Personal XP levels and achievements do not reset — permanent progression
- Stronghold streaks reset — must be re-earned each season
- The reset creates a "season start rush" — the first morning of each month is the most competitive window of the month

### Territory Visit Bonus

Any player — including the base owner — who **physically visits a held base** earns bonus points, rewarding presence and patrol, not just capture events.

| Visit action | Bonus |
|-------------|-------|
| Enter a held base radius (30m) | +1 pt/hr while in range (awarded once per ~55 min) |
| Maximum unique bases per player per day | 3 bases |

**Why a cap:** Prevents a player from farming points by standing at bases all day. Three bases rewards an active patrol; more than that is grinding.

**Visit does not reset or extend the 24hr capture lock** — it is purely a passive bonus with no effect on base state.

---

## 12. Competitive Balance

### Capture Tokens — 5 Per Day, Everyone

Every player gets **5 capture tokens per day**, regardless of team size.

- Tokens reset at 08:00 (capture window open)
- Unused tokens do not carry over
- Solo players also get 5 tokens
- Forces every player to prioritise — 5 attempts is enough to be active, not enough to swarm

### Corridor Bonus (Connected Bases)

Any bases that are geographically connected earn escalating passive point bonuses automatically. This is a core map mechanic, not a special mode.

| Connected bases | Passive point bonus |
|----------------|---------------------|
| 2 connected | +10% on both |
| 3 connected | +20% on all three |
| 4+ connected | +35% on all |

- Connection is determined by proximity — two bases are connected if within 1000m of each other
- Bonus applies to all connected bases your team holds — and to solo players holding adjacent bases with no team
- **Chain breaks** the moment any base in the chain is captured by another team — bonus drops immediately on all remaining bases in that chain
- Visible on the map — players can see which of their bases are chained and which are isolated

This rewards geographic focus over scattered captures. Holding a corridor of 3 connected park bases earns more than holding 3 isolated bases across the district.

### Per-Capita District Standings

District standings show **two rankings side by side**:
- Total points — rewards active teams
- Points per member — rewards efficient teams

Both visible to all players in the district. Two different things to compete for in the same neighborhood.

---

## 13. Capture — Instant on Proximity

Capture is **instant** — no timer, no movement requirement.

- Player must be within 30m of the base GPS pin
- Tap the capture button (or auto-capture fires if premium)
- Capture completes immediately if all rules pass (window, token, ownership, fortification)

**Why instant:** Removes friction entirely. The health mechanic comes from walking to the location, not from a timer once you're there.

---

## 14. Team Chat

In-app text chat visible only to team members.

**Features:**
- Text messages only — no media, no reactions, no threads
- Last 50 messages visible — no long-term history
- System messages auto-posted in chat for game events: base attacked, base captured, base retaken, stronghold achieved
- Chat notification respects OS settings — mutable

**Privacy:**
- Only current team members can read or send messages
- Messages deleted 7 days after being sent — no permanent log
- Leaving the team revokes access immediately

**Why minimal:** The goal is coordination ("heading to the park base, who's free?"), not a social platform. Keeping it lean prevents it from becoming noise.

---

## 15. Season = Month / Monthly Trophy

**Season definition:** One calendar month. Seasons are named by month and year (May 2026, June 2026).

**End of season:**
- All bases reset to neutral on the 1st at 00:00 local time
- District standings reset
- **Season trophy awarded** to the top team in each district's total points ranking
- Trophy text: *"District Champions · May 2026"* — permanent badge on every team member's profile, never removed

**What never resets:**
- Personal XP levels
- All-time achievements
- Trophy collection on team and player profiles

**Season start rush:** The first morning of each month (08:00) is the most competitive moment of the season — all bases are neutral, every team starts equal, first movers have a real advantage.

---

## 16. Leaderboards — Team and Personal

Two separate leaderboards, both district-scoped (5km radius).

### Team Leaderboard
- Ranks teams by total points earned this season
- Shows: rank, team name, team color, points this season, bases currently held
- Resets monthly

### Personal Leaderboard
- Ranks individual players by personal points earned this season — regardless of team
- Shows: rank, player name, team name, personal points this season
- A player on a losing team can still rank #1 personally
- Resets monthly

### Personal Stats Page (per player)

| Stat | Description |
|------|-------------|
| Personal level | XP-based, 1–100, never resets |
| Points this season | Resets monthly |
| Points last season | Previous month snapshot |
| Total bases captured (all-time) | Never resets |
| ~~Total distance walked~~ | Removed — see §20 |
| Longest stronghold contributed to | Consecutive days, all-time best |
| Best corridor length | Most connected bases held simultaneously |
| Season trophies | All monthly badges earned |
| Current team | Name + color |

**Why a personal leaderboard:** Individual contribution is invisible in team-only standings. A great player on a small or new team has no visible record of their skill. The personal leaderboard gives every player a ranking they fully control, independent of who their teammates are.

---

## 17. First-Time User Experience (FTUE)

Single guided moment. No tutorial walls.

**Flow:**

1. **Map orientation (30 seconds)**
   App opens on the live map centered on player location. A single animated tooltip appears over the nearest neutral base: *"Grey bases are unclaimed — walk to one and capture it."* No other UI. Player can explore freely.

2. **Guided first capture**
   The nearest neutral base is highlighted with a soft pulsing ring. A directional arrow points toward it (disappears once player is within 100m). No forced navigation — player walks there naturally.

3. **Capture moment**
   Player enters 30m radius. A tap prompt appears: *"Capture this base?"* One tap — base flips instantly.

4. **Completion**
   Base flips to team color. Points awarded (capture bonus, 50 pts base). Single celebratory moment — base pulses, points float up. One final tooltip: *"This base now earns your team points every hour. Come back tomorrow to defend it."*

5. **Hand-off**
   Tutorial ends. Normal play begins. No more guided moments — player has everything they need.

**Rules:**
- FTUE triggers only on first ever session
- If player exits mid-capture during FTUE, the guided capture resumes next session (doesn't restart)
- No account creation required before FTUE — player sees the game first, signs up after the first capture

---

## 18. District Visibility — 5km Radius

All district mechanics operate on a **5km radius** from the player's current location (updated as they move).

- Map shows all bases within 5km — neutral, team-held, contested
- District leaderboard ranks all teams with an anchor point within 5km
- Morning summary references bases within 5km
- Smart alerts fire for bases within realistic sprint distance (~800m) regardless of district radius

**Why 5km:** Dense cities have many teams within 3km; sparse cities may have none. 5km gives every player a competitive context without making the district feel city-wide.

---

## 19. Shareable Moments

When a team achieves a notable event, the app generates a **shareable card** — one tap to share, no forced posting.

**Triggers:**

| Event | Card text |
|-------|-----------|
| First base captured | "We captured our first base." |
| First stronghold | "We've held [Base Name] for 7 days straight." |
| #1 on district standings | "We're leading the district this week." |
| Captured a rival's stronghold | "We broke [Team Name]'s [N]-day hold." |
| Team reached 5/5 members | "Our crew is complete." |
| Personal: top 3 on personal leaderboard | "[Player] is top 3 in the district." |

**Card design:**
- Dark background (Terra aesthetic)
- Team name in team color, large
- Achievement text below
- District + month context in small text: *"Beşiktaş · May 2026"*
- Terra wordmark bottom right
- Generated locally on device — no server call needed

**Sharing:**
- One tap opens native iOS/Android share sheet
- Player chooses destination (Instagram, WhatsApp, etc.) — Terra never posts on their behalf
- No tracking of whether they shared or not

---

## 20. Foreground-Only Location Tracking

**No background GPS tracking.** The app only tracks location while the player has it open.

### Rationale

- **No confusion** — players should not earn points, trigger visits, or have game events happen when they are not actively playing
- **No battery drain** — background GPS is the #1 battery complaint in location-based games
- **No privacy friction** — no "always allow location" prompt; "while using" is sufficient
- **Simpler mental model** — app open = playing, app closed = not playing

### What Still Works Without Background Tracking

| Feature | How it works |
|---------|-------------|
| Passive hourly points on held bases | Server-side cron job — no GPS needed |
| Morning summary push notification | Server queries DB at 07:45 — no GPS needed |
| Base attack alerts | Triggered by the attacker's action, pushed to defender — no GPS needed |
| Capture | Requires tapping a button — app is open by definition |
| Visit bonus | Walk to a base with app open, claim it |
| Squad presence on map | Broadcast while app is open; offline indicator when closed |

### What Is Removed

- Background location task and "always" permission request
- Visit ticking while phone is in pocket
- Auto-capture/fortify while screen is off
- Step counting / walk distance tracking (removed entirely — see below)

### Distance Tracking — Removed

Walking distance (`distance_walked_m`) is removed from the game entirely. No distance-based stickers, titles, or profile stats. The game rewards *actions* (captures, visits, corridor building), not raw movement.

### Permission Model

- Request **foreground location only** (`requestForegroundPermissionsAsync`)
- Never request background/always permission
- Foreground tracking: high accuracy (5m / 2s) for map and proximity detection
