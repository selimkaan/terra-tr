# Terra -- App Store & Play Store Mockup Spec

_Reference: design/art-direction.md for visual identity._

---

## Store Listing Overview

| Platform | Screenshots Required | Feature Graphic | Preview Video |
|----------|---------------------|-----------------|---------------|
| iOS (App Store) | 6.7" (1290x2796) -- minimum 3, max 10 | No | Optional 30s |
| Android (Play Store) | Phone (1080x1920 min) -- minimum 2, max 8 | 1024x500 required | Optional 30s |

**Strategy:** 5 screenshots that tell the story: Hook, Core Loop, Territory, Social, Reward. Each screenshot is a device mockup frame containing a real app screen overlaid with headline text and Taro illustration.

---

## Visual Framework for All Screenshots

### Device Frame

- iPhone 15 Pro frame (dark titanium) -- 3D perspective, slight tilt (5-8 degrees)
- Screen shows actual app UI (dark theme)
- Frame occupies 65-75% of canvas height, centered horizontally
- For Android: same composition, frameless (just rounded rectangle with shadow)

### Background

- Solid #0A0A0A base
- Subtle topographic contour lines (like a terrain map) in #1A1A1A at 20% opacity
- Optional: faint green (#00E676) radial glow behind device, 8% opacity

### Headline Text

- Position: above device frame, horizontally centered
- Font: Bold, white (#FFFFFF), ~48pt equivalent at 1290px width
- Subhead: Regular, #B0B0B0, ~24pt equivalent, 1 line max
- Left-aligned or centered depending on Taro placement

### Taro Placement

- Taro appears BESIDE or IN FRONT OF the device frame
- Never inside the screenshot (that's the real app)
- Taro at 25-35% of canvas height
- Taro interacts with the concept (pointing at the screen, celebrating next to it, etc.)

---

## Screenshot Compositions

### SS-01: Hero / Hook

**Headline:** "Own Your Neighborhood"
**Subhead:** "Walk. Capture. Defend."
**Screen content:** Map view with 10+ colored base circles, corridor lines connecting them, player location dot in center, HUD overlay showing stats
**Taro:** P03 (Capturing, flag plant) -- positioned to the left of the device, flag pointing toward the screen
**Background accent:** Green radial glow behind Taro

```
AI generation prompt for background/composite:
Dark mobile game marketing screenshot. iPhone 15 Pro mockup tilted 5 degrees
showing a dark map with neon green and multicolor glowing dots (game bases) and
connecting lines. To the left of the phone, a mascot character plants a flag.
Above: bold white text "Own Your Neighborhood" and smaller gray text "Walk.
Capture. Defend." Dark background (#0A0A0A) with faint topographic lines.
Professional app store screenshot style. 1290x2796px.
```

---

### SS-02: Core Loop -- Capture

**Headline:** "Walk to a Base. Tap Capture."
**Subhead:** "30 meters. That's all it takes."
**Screen content:** Base panel sheet open on a specific base, showing "Capture" button highlighted, distance indicator "12m away", base name and type visible
**Taro:** P09 (Sneaking) -- bottom-right, creeping toward the device screen
**Background accent:** Subtle orange glow (enemy base color)

---

### SS-03: Territory -- Corridors

**Headline:** "Connect Bases. Multiply Points."
**Subhead:** "Build corridors across your city."
**Screen content:** Map zoomed to show a 3-4 base corridor with glowing zone bands and corridor lines, the HUD showing "Earning: 12 pts/hr"
**Taro:** P06 (Looking at Map) -- positioned right side, looking at the phone screen's corridor with wonder
**Background accent:** Cyan corridor glow

---

### SS-04: Social -- Teams

**Headline:** "Squad Up. Dominate Together."
**Subhead:** "Create a team. Defend as one."
**Screen content:** Team screen showing 4-5 team members, team color, team stats, join code
**Taro:** P07 (Waving) -- positioned left, with 2 smaller Taro silhouettes behind (different team colors) suggesting teammates
**Background accent:** Purple team glow

---

### SS-05: Rewards -- Season

**Headline:** "Compete Every Season"
**Subhead:** "Monthly reset. Trophies forever."
**Screen content:** Leaderboard screen showing team rankings with trophy icons, or Profile screen showing trophies and season points
**Taro:** P11 (Trophy Celebration) -- positioned right, on podium, holding trophy up
**Background accent:** Gold glow

---

### SS-06 (bonus): Walking Stats

**Headline:** "Every Step Counts"
**Subhead:** "Walk tracker. Calories. Points per hour."
**Screen content:** Map view with walk trail visible, live stats bar at bottom showing "1.2 km walked | 48 cal | +8 pts/hr"
**Taro:** P08 (Sitting Resting) -- bottom-left, taking a rest after walking
**Background accent:** Green trail glow

---

## Feature Graphic (Play Store)

**Dimensions:** 1024x500px
**Layout:**
- Background: #0A0A0A with subtle topographic contour lines
- Left side (40%): "TERRA" wordmark in #00E676, below it "Own your neighborhood." in white
- Right side (60%): Taro P03 (Capturing) in the foreground, with a stylized dark city map behind showing glowing base dots and corridor lines
- Faint green radial glow emanating from center

```
AI prompt:
Wide banner (1024x500) for a mobile game called Terra. Dark background (#0A0A0A)
with faint topographic map lines. Left side: bold green text "TERRA" and white
subtext "Own your neighborhood." Right side: cute mascot character planting a
flag on a glowing circle, with an abstract dark city map showing colorful dots
and connecting lines behind. Neon green accent lighting. Professional, clean,
modern mobile game marketing style.
```

---

## App Store Promo Text

### Short Description (80 chars)
```
Walk. Capture bases. Build territory. Own your neighborhood.
```

### Full Description
```
Terra turns your daily walk into a territory war.

Real parks, trails, and streets in your city are bases on the map. Walk within
30 meters and capture them. Hold them to earn points every hour. Connect nearby
bases to form corridors and multiply your income.

Create a team with up to 5 friends. Coordinate captures. Defend your territory.
Climb the leaderboard.

Seasons reset monthly -- everyone starts fresh on the 1st. Win trophies that
last forever.

FEATURES
- GPS-based territory capture on real city landmarks
- Team play with real-time coordination
- Corridor bonus system rewards strategic base placement
- Walking navigation with turn-by-turn directions
- Session tracker with distance, calories, and points
- Monthly seasons with trophies and awards
- Morning summary notifications
- Works offline -- syncs when you reconnect

No ads. No pay-to-win. Just walk.
```

### Keywords (100 chars max)
```
territory,walking,GPS,outdoor,capture,team,fitness,map,neighborhood,strategy
```

### Subtitle (30 chars)
```
Walk. Capture. Defend.
```

---

## Promotional Assets Summary

| Asset | Dimensions | Count | Status |
|-------|-----------|-------|--------|
| iPhone screenshots | 1290x2796 | 6 | Spec ready |
| Android screenshots | 1290x2796 (same, cropped to 1080x1920 for listing) | 6 | Spec ready |
| Play Store feature graphic | 1024x500 | 1 | Spec ready |
| App icon (iOS) | 1024x1024 | 1 | Spec in art-direction.md |
| App icon (Android adaptive) | 108x108dp (432x432px @4x) foreground + background | 2 | Spec in art-direction.md |
| Splash screen | 1284x2778 | 1 | Spec in art-direction.md |

---

## Production Notes

1. **Screenshots must use real app UI** -- no fake mockups of features that don't exist. Take actual screenshots from a device running the app, then composite into the mockup frame.

2. **Taro must be consistent** -- use the exact same character proportions and style across all screenshots. Generate all Taros in one batch to maintain consistency.

3. **Test at small sizes** -- App Store shows screenshots at ~180px wide in search results. Headlines must be readable at that size. Use large, bold text.

4. **First screenshot is everything** -- SS-01 is what people see in search results. It must communicate the core value prop in 2 seconds: "outdoor territory game."

5. **Localization-ready** -- Keep text as separate layers so it can be swapped for other languages later.
