# Terra -- Sticker Rewards Asset Spec

_Reference: design/art-direction.md for visual identity, design/asset-spec-mascot.md for Taro specs._

---

## Overview

Stickers are visual rewards players earn for in-game achievements. They appear in:
1. **Achievement popup** -- full-screen celebration when earned
2. **Profile sticker wall** -- collected stickers displayed in a grid
3. **Share cards** -- attached to shareable moment images
4. **Push notifications** -- thumbnail in the notification

Each sticker features Taro in a pose related to the achievement, with a themed background badge shape and descriptive text.

---

## Sticker Format

| Property | Spec |
|----------|------|
| Canvas | 512x512px, transparent background |
| Badge shape | Rounded hexagon (6 sides, 24px corner radius at 512px) |
| Badge fill | Gradient matching achievement tier (see tier colors below) |
| Badge border | 3px, white (#FFFFFF) at 60% opacity |
| Character | Taro in relevant pose, filling ~70% of badge area |
| Text ribbon | Bottom of badge, dark overlay strip with achievement name |
| Text font | Bold, white, centered, 10-12% of badge height |
| Sparkle effects | Tier-appropriate particles around badge edge |

### Tier Colors

| Tier | Gradient (top-left to bottom-right) | Sparkle color | Earned by |
|------|-------------------------------------|---------------|-----------|
| Bronze | #8D6E63 to #5D4037 | #BCAAA4 | First-time actions |
| Silver | #B0BEC5 to #607D8B | #CFD8DC | Moderate milestones |
| Gold | #FFD740 to #FFC400 | #FFF9C4 | Major achievements |
| Emerald | #00E676 to #00C853 | #B9F6CA | Elite / rare feats |
| Prismatic | Animated gradient cycling through brand palette | White | Legendary / one-per-season |

---

## Sticker Set -- Complete List

### Capture Milestones

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S01 | First Blood | Bronze | P03 (Capturing) | Capture your first base |
| S02 | Five-a-Day | Bronze | P04 (Victory) | Capture 5 bases in one day |
| S03 | Double Digits | Silver | P04 (Victory) | Capture 10 total bases |
| S04 | Quarter Century | Silver | P03 (Capturing) with "25" overlay | 25 total captures |
| S05 | Half Century | Gold | P04 (Victory) with golden flag | 50 total captures |
| S06 | Centurion | Gold | P11 (Trophy) with laurel wreath border | 100 total captures |
| S07 | Five Hundred Club | Emerald | P11 (Trophy) with emerald particles | 500 total captures |

### Walking Milestones

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S08 | First Steps | Bronze | P02 (Walking) | Walk 1 km total |
| S09 | 5K Runner | Bronze | P02 (Walking) with "5K" badge | Walk 5 km total |
| S10 | Ten Klicks | Silver | P12 (Running) | Walk 10 km total |
| S11 | Marathon | Gold | P12 (Running) with medal | Walk 42 km total |
| S12 | Century Walk | Emerald | P02 (Walking) with trail of footprints | Walk 100 km total |

### Streak & Defense

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S13 | Fortifier | Bronze | P05 (Defending) | Fortify a base for the first time |
| S14 | Iron Curtain | Silver | P05 (Defending) with shield glow | Fortify 10 bases total |
| S15 | Stronghold Builder | Gold | P05 (Defending) on a small fortress | Hold a base for 7 consecutive days |
| S16 | The Wall | Emerald | P05 (Defending) with stone wall behind | Hold a base for 30 consecutive days |

### Team & Social

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S17 | Team Player | Bronze | P07 (Waving) with 2 smaller Taros | Join a team |
| S18 | Captain | Silver | P07 (Waving) with captain hat | Create a team |
| S19 | Full Squad | Gold | P07 (Waving) with 5 Taros in formation | Team reaches 5 members |
| S20 | Social Butterfly | Silver | P07 (Waving) with friend icons | Add 5 friends |

### Territory & Strategy

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S21 | Corridor Builder | Silver | P09 (Sneaking) with corridor line behind | Form a 2-base corridor |
| S22 | Highway | Gold | P03 (Capturing) with 3 connected dots | Form a 3-base corridor |
| S23 | Freeway | Emerald | P11 (Trophy) with 4+ connected dots glowing | Form a 4+ base corridor |
| S24 | Revenge | Silver | P12 (Running) with fire behind | Recapture a base you previously lost |
| S25 | Ghost Buster | Bronze | P09 (Sneaking) with ghost icon crossed out | Capture a ghost base |
| S26 | Lucky Star | Gold | P04 (Victory) with star burst | Capture the Lucky Base of the day |
| S27 | King of the Hill | Emerald | P11 (Trophy) with crown | Capture a KOTH base |

### Season & Competition

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S28 | Season Veteran | Silver | P08 (Resting) with calendar icon | Complete a full season |
| S29 | District Champion | Gold | P11 (Trophy) on district podium | Win District Champions trophy |
| S30 | Top Dog | Emerald | P11 (Trophy) with #1 banner | Reach #1 on personal leaderboard |
| S31 | Battle Victor | Gold | P04 (Victory) with crossed swords | Win a 1v1 battle |
| S32 | Undefeated | Prismatic | P11 (Trophy) with flames and lightning | Win 10 battles without a loss |

### Exploration & Visits

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S33 | Tourist | Bronze | P06 (Map) | Visit a base for the first time |
| S34 | Regular | Silver | P02 (Walking) with coffee cup | Visit 3 unique bases in one day |
| S35 | Early Bird | Bronze | P02 (Walking) with sunrise behind | Capture a base before 09:00 |
| S36 | Night Owl | Bronze | P09 (Sneaking) with moon | Capture a base after 19:00 |

### Premium & Rare

| ID | Name | Tier | Taro Pose | Unlock Condition |
|----|------|------|-----------|------------------|
| S37 | Premium Explorer | Gold | P02 (Walking) with gold backpack | Activate Premium |
| S38 | Day One | Prismatic | P01 (Idle) with "DAY 1" stamp | Play during launch week |
| S39 | Globetrotter | Prismatic | P06 (Map) with globe behind | Capture bases in 3+ cities |

---

## Generation Prompt Template

For each sticker, use this template with the style anchor from the mascot spec:

```
A reward sticker badge for a mobile game. Rounded hexagon badge shape with
[TIER_GRADIENT] gradient fill and thin white border. Inside the badge: [TARO_POSE
DESCRIPTION]. Below the character, a dark ribbon banner reads "[STICKER_NAME]" in
bold white text. [TIER_SPARKLE_COLOR] sparkle particles around badge edges.
Flat vector, clean outlines, transparent background outside badge. 512x512px.
--no photorealism --no 3D
```

### Example: S01 "First Blood"

```
A reward sticker badge for a mobile game. Rounded hexagon badge shape with bronze
gradient (#8D6E63 to #5D4037) fill and thin white border. Inside the badge: a small
round mascot character (bean body, big head, green eyes, blunt cat ears, backpack)
triumphantly planting a green flag into a glowing green circle. Below the character,
a dark ribbon banner reads "FIRST BLOOD" in bold white text. Warm bronze (#BCAAA4)
sparkle particles around badge edges.
Flat vector, clean outlines, transparent background outside badge. 512x512px.
```

---

## File Naming Convention

```
sticker-{id}-{name_slug}.png
sticker-s01-first-blood.png
sticker-s11-marathon.png
sticker-s32-undefeated.png
```

## Delivery Checklist

- [ ] 39 sticker badges at 512x512px (PNG, transparent)
- [ ] Each sticker also at 128x128px (notification thumbnails)
- [ ] Consistent badge shape, border, and text ribbon across all
- [ ] Tier gradient colors match spec exactly
- [ ] Taro proportions consistent with mascot spec across all stickers
- [ ] Text legible at 128px size
