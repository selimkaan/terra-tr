# Terra -- Base Interaction Scenario Matrix

_Exhaustive mapping of what happens for every base state x player relationship._
_Covers: UX (BasePanelSheet), Backend (do_capture/do_fortify/visit), and Points._

---

## Definitions

| Term | Meaning |
|------|---------|
| **Owner** | Player who personally captured_by this base |
| **Teammate** | Player on the same team as the owner (but not the capturer) |
| **Enemy** | Player on a different team, or solo player who doesn't own it |
| **Neutral** | Base with no captured_by and no team_id |
| **Fortified** | fortified_until = today (cannot be captured) |
| **Captured Today** | captured_at date = today (auto-fortified) |
| **Stronghold** | consecutive_days >= 7 |
| **Ghost** | is_ghost = true (no token cost) |
| **Lucky** | Lucky base of the day (3x capture pts) |
| **KOTH** | King of the Hill (2x capture + 2x passive, can't be fortified, 1hr cooldown) |
| **In Range** | Within 30m AND GPS accuracy <= 50m |

---

## Scenario Matrix

### A. Neutral Base (No Owner)

| State | Relationship | Far Away | In Range |
|-------|-------------|----------|----------|
| Neutral | Any player | **See:** "Neutral" label, capture bonus (+75 = 50+25), pts/hr preview (+2). **Button:** "Get within 30m to capture" (gray) | **Button:** "Capture" (green). **No visit** (can't visit neutral). **No fortify.** |

**Backend (do_capture on neutral):**
- Deducts 1 capture token (unless premium or ghost)
- Awards: capture_bonus_pts(50) + daily_bonus(25) + stronghold(0) = 75 pts (base case)
- Sets: captured_by, team_id, fortified_until = today, consecutive_days = 0

**UX detail:** Daily bonus banner shows "+25 First Capture Bonus". Explainer says "Neutral bases hold at 50."

**Consistency check:** OK -- neutral bases can't be visited (UX hides visit button at line 518: `base.captured_by && inRange`). Backend also rejects: "Can only claim visit bonus on held bases".

---

### B. Your Own Base (You Captured It)

| State | Far Away | In Range |
|-------|----------|----------|
| **Not fortified** | "Your base", holding pts/hr shown green, "Get within 30m to fortify" (gray). Also shows attacker threat value. | **"Fortify Base (+20 pts)"** (blue). **"Visit (+10 pts, then +3 pts/hr)"** (purple). |
| **Fortified today** (you fortified) | "Your base", "Fortified today" tag. Holding pts/hr green. Fortify slot shows lock icon. | **"Fortified -- cannot be captured today"** (gray). **Visit button** still available. |
| **Captured today** (just captured) | "Your base", "Fortified today" (green tag). "Locked until midnight" message. | **"Locked until midnight"** box with explanation. Visit available. |
| **+ Stronghold** | Same as above but "+1 pt/hr from 7d held" in points display. Gold star on map. | Same buttons. Points show consecutive_days bonus. |
| **+ Lucky** | N/A -- you already own it, Lucky only matters for attacker | Same |
| **+ KOTH** | 2x passive in pts/hr display. Cannot be fortified ever. | No fortify button. Visit available. |

**Backend (do_fortify on own base):**
- Awards +20 pts (FORTIFY_OWN_PTS)
- Sets fortified_until = today
- Logs "fortified" in base_history

**Backend (visit own base):**
- First visit: +10 pts, must be within 30m
- Subsequent: +3 pts/hr, no proximity required
- Max 3 unique bases per day

**Consistency check:** OK -- KOTH bases show as owned but without fortify option. UX correctly shows consecutive_days bonus. Fortify button correctly distinguishes own (+20) from teammate (+30).

---

### C. Teammate's Base (Same Team, Different Capturer)

| State | Far Away | In Range |
|-------|----------|----------|
| **Not fortified** | "Your base", holding pts/hr green. "Get within 30m to fortify" (gray). | **"Fortify Teammate's Base (+30 pts)"** (blue). **Visit** (purple). |
| **Fortified** | "Your base", fortified tag. | **"Fortified -- cannot be captured today"**. Visit available. |
| **Captured today** | "Your base", "Locked until midnight". | Lock message. Visit available. |
| **+ Stronghold** | Gold star, streak days shown. | Same + consecutive_days bonus in display. |

**Backend (do_fortify on teammate's base):**
- Awards +30 pts (FORTIFY_TEAMMATE_PTS) -- **more than own base** to incentivize team coordination
- Same fortified_until logic
- Notifies all teammates via background notification

**Consistency check:** OK -- `isOwned` in UX is true for both own capture AND same-team bases (line 117-119). `isMyCapture` (line 122) is only true for personal capture. Fortify button text correctly switches between "+20 pts" and "+30 pts". Backend `do_fortify` line 598 uses `v_is_teammate_owner AND NOT v_is_owner` to pick the higher rate.

---

### D. Enemy Base -- Not Fortified

| State | Far Away | In Range |
|-------|----------|----------|
| **Normal enemy** | "Held by {username} ({team})", capture bonus shown gold (+75+), attacker pts/hr preview. Daily bonus banner. "Get within 30m to capture" (gray). | **"Capture"** (green). **"Visit (+10 pts, then +3/hr)"** (purple). Token count shown if free player. |
| **+ Stronghold** | Same + "+20 stronghold bonus" in total. | Same. Capture earns +20 extra. |
| **+ Bounty** | Red badge "Bounty: +{N} pts". Added to capture total. | Same. Bounty added on top. |
| **+ Ghost** | Ghost badge "Ghost Base: 0 tokens". Semi-transparent on map. | **Capture costs 0 tokens.** Same button. |
| **+ Lucky** | Star badge "Lucky Base: 3x capture pts (+{N})". | Capture earns 3x base value. |
| **+ KOTH** | Crown badge "King of the Hill: 2x capture pts (+{N})". | Capture earns 2x. 1hr cooldown instead of same-day lock. |
| **No tokens left** (free player) | Same display. | **"No captures left -- refills at midnight"** (gray). Visit still available. |

**Backend (do_capture on enemy base):**
- Token deduction: -1 (skip if premium, skip if ghost)
- Points = (capture_bonus_pts + 25 daily + stronghold_20_if_applicable) x multiplier + bounty + daily_active_bonus
- Multipliers: Lucky = 3x, KOTH = 2x, normal = 1x
- Bounty = max(0, (enemy_base_count - 4) * 15)
- Previous owner gets "base_lost" notification + push
- Capture sets fortified_until = today (KOTH: NULL), consecutive_days = 0
- KOTH: 1hr cooldown instead of same-day protection

**Backend (visit enemy base):**
- Same as visiting any held base: +10 first, +3/hr
- Works regardless of who owns it -- you can visit an enemy base

**Consistency check:**
- BUG FOUND: UX line 263 checks `!isOwned && (capturedToday || isFortified)` for the fortified points display, but `capturedToday` uses `base.captured_at` local date comparison. If the enemy captured it today but it's NOT fortified (KOTH bases don't set fortified_until), the `capturedToday` check is true but the base IS capturable after 1hr cooldown. The UX would show the fortified/gray display even for a KOTH base that's past the 1hr cooldown.
- FIX NEEDED: For KOTH bases, `capturedToday` should not trigger the fortified display path. The backend handles this correctly (KOTH uses 1hr cooldown, not same-day protection), but the UX doesn't account for KOTH in the `capturedToday` guard.

---

### E. Enemy Base -- Fortified (or Captured Today)

| State | Far Away | In Range |
|-------|----------|----------|
| **Fortified** | Fortified tag + explainer text. Capture bonus shown grayed out. Visit highlighted purple (+10). | **Visit only.** No capture button. "Try to capture it tomorrow morning." |
| **Captured today** | "Fortified today" green tag. Same grayed capture. | **Visit only.** Capture impossible until midnight. |
| **+ Stronghold + Fortified** | Same. Stronghold ring visible on map. | Visit only. Extra +20 shown grayed in "attacker earns" column. |

**Backend guards:**
- `do_capture` returns `'captured_today'` error if `captured_at::DATE = today`
- `do_capture` returns `'fortified'` error if `fortified_until::DATE = today`
- Both are 400 HTTP errors
- Visit works normally -- fortification doesn't block visits

**UX (BasePanelSheet lines 453-477):**
- Shows visit as primary action
- Fortified explainer box explains why capture is blocked
- Suggests "Try to capture it tomorrow morning before {username} fortifies again"
- Premium auto-visit shown instead of manual visit button

**Consistency check:** OK -- visit works on fortified bases in both backend and UX. The grayed capture display correctly shows what the attacker WOULD earn if they could capture.

---

### F. KOTH-Specific Scenarios

| State | What Happens |
|-------|-------------|
| KOTH + just captured (<1hr ago) | Backend: "koth_cooldown" error. UX: should show cooldown timer but currently shows "fortified today" display (see bug above). |
| KOTH + captured >1hr ago | Capturable. 2x multiplier on capture pts AND passive pts/hr. |
| KOTH + try to fortify | Backend: "koth_no_fortify" error. UX: fortify button not shown because base is enemy (isOwned = false). If somehow owned, UX would show fortify but backend rejects. |
| KOTH owned by you | Visit works. Passive earns 2x. Cannot fortify (backend rejects). |

**Consistency check:**
- BUG FOUND: When a player OWNS a KOTH base, the UX still shows the fortify button (line 431) because the `isFortified` and `capturedToday` guards don't check for KOTH. The player would tap "Fortify", get a backend error "King of the Hill bases cannot be fortified", and see an alert. Not a crash, but bad UX -- the button shouldn't appear.
- FIX NEEDED: Add `!base.is_koth` to the fortify button condition.

---

## Points Summary Table

| Action | Points | Conditions |
|--------|--------|------------|
| Capture (first of day for this base) | (capture_bonus_pts + 25) x multiplier + bounty | Normal multiplier=1, Lucky=3, KOTH=2 |
| Capture (already claimed today) | 0 capture bonus (ownership transfers, no points) | Rare -- only if someone captures, loses, re-captures same base |
| Fortify own base | +20 | Must be in range, not already fortified, not KOTH |
| Fortify teammate's base | +30 | Same conditions |
| Visit (first arrival) | +10 | Must be within 30m, base must be held |
| Visit (hourly tick) | +3 | No proximity required, runs until ownership changes |
| Daily active bonus | +25 | First capture/visit/fortify of the day |
| Passive holding (per hour) | base_rate(2) x corridor_mult + min(consecutive_days, 7) | Awarded by cron, KOTH bases get 2x |
| Stronghold bonus for attacker | +20 | Added to capture bonus when capturing a stronghold |
| Bounty (attacker reward) | max(0, (defender_base_count - 4) x 15) | Rewards attacking dominant players |
| Ghost capture token cost | 0 | Ghost bases don't consume capture tokens |

---

## Bugs Found

### Bug 1: KOTH bases show "fortified today" in UX when captured today

**File:** `mobile/src/components/BasePanelSheet.tsx` line 127-129, 263, 419-426, 453
**Problem:** `capturedToday` is checked without considering KOTH status. KOTH bases use a 1hr cooldown instead of same-day protection, but the UX treats them as fortified for the whole day.
**Impact:** For KOTH base owners, they see "Locked until midnight" message. For enemies, they see the fortified display even when the 1hr cooldown has passed. Players can still capture via the backend (which correctly allows it), but the UX doesn't show the Capture button.
**Fix:** Add `&& !base.is_koth` to `capturedToday` usage in the action section.

### Bug 2: KOTH base owner sees Fortify button

**File:** `mobile/src/components/BasePanelSheet.tsx` line 430-435
**Problem:** When a player owns a KOTH base and it's not fortified, the UX shows "Fortify Base (+20 pts)". Tapping it sends the request, but the backend returns an error ("King of the Hill bases cannot be fortified").
**Impact:** Confusing UX -- player sees a button that always fails.
**Fix:** Add `&& !base.is_koth` to the fortify button condition (line 430).

### Bug 3: Visit button on neutral bases not consistently hidden

**File:** `mobile/src/components/BasePanelSheet.tsx` line 518
**Problem:** The visit button guard `base.captured_by && inRange` correctly hides visit on neutral bases in the "capturable" branch, but the autoCapture hook's `isVisitable` (useAutoCapture.ts line 60) checks `base.captured_by != null && !isCapturable` -- which is correct. However, if a neutral base somehow has `captured_by = null` but `team_id` set (shouldn't happen but could via data issue), the visit button would appear but the backend would reject ("Can only claim visit bonus on held bases").
**Impact:** Very low -- this state shouldn't occur with normal data.
**Fix:** No action needed -- defensive enough.

---

## Consistency Verdict

| Layer | Status |
|-------|--------|
| Backend do_capture | Correct. All guards match design doc. Token deduction, multipliers, bounty, daily bonus all consistent. |
| Backend do_fortify | Correct. Own (+20) vs teammate (+30) pts. KOTH rejection. Already-fortified guard. |
| Backend visit | Correct. Works on any held base regardless of owner. Proximity on first visit, passive after. |
| UX points display | Correct. Capture bonus math matches backend formula. Corridor mult, stronghold, multiplier all shown. |
| UX action buttons | 2 bugs found (KOTH handling). Otherwise correct -- right buttons for every state. |
| UX <-> Backend agreement | Match except for KOTH edge case where UX blocks capture but backend would allow it (after 1hr). |
| autoCapture hook | Correct. Eligibility checks match what backend would accept. |
