# Terra -- Art Direction

_Last updated: 2026-05-04_

---

## 1. Visual Identity Summary

**Style:** Cozy tactical -- warm character art over a dark, neon-accented UI.
**Tone:** Playful competition. Not military, not cute-overload. Think "neighborhood street-art meets hiking-app meets Splatoon color energy."
**Target feel:** Walking outside should feel like leveling up in a world only Terra players can see.

The UI is already built: dark surfaces (#0A0A0A), neon green (#00E676), gold (#FFD740), cyan (#00E5FF), and red (#FF1744). The art layer adds warmth and personality ON TOP of that framework -- mascot illustrations, sticker rewards, and share-card moments inject life into the tactical map.

---

## 2. Color System (locked -- from `src/theme/colors.ts`)

| Role | Hex | Usage |
|------|-----|-------|
| Brand Green | #00E676 | Owned territory, captures, success states |
| Gold | #FFD740 | Points, streaks, trophies, premium |
| Cyan | #00E5FF | Navigation, info, corridors |
| Orange | #FF9100 | KOTH, rising targets, warnings |
| Red | #FF1744 | Base lost, enemies, danger |
| Purple | #E040FB | Visit, special events, premium |
| Neutral | #555555 | Uncaptured bases |
| Background | #0A0A0A | App canvas |

**For illustrations:** Use the brand palette as accent colors on a dark or transparent background. Mascot and stickers should feel like they belong on top of the dark map UI.

---

## 3. Illustration Style

**Rendering:** Flat vector with subtle gradients. Clean outlines (2-3px at 1024px). No photorealism, no pixel art. Think Headspace meets Duolingo -- simple shapes, expressive poses, approachable.

**Line quality:** Slightly rounded ends (not sharp geometric, not hand-drawn wobbly). Consistent 2.5px stroke weight at export resolution.

**Shading:** Single-layer soft shadow beneath characters. No complex lighting. Gradient overlays allowed for glow effects (base capture aura, corridor energy).

**Texture:** None. Pure vector. Allows infinite scaling for stickers, share cards, and store assets.

**Perspective:** Isometric or flat front-facing. No complex 3D angles. Characters are always readable at 64px (notification icon) through 1024px (share card hero).

---

## 4. Mascot Design -- "Taro"

### 4a. Concept

Taro is a small, round, bipedal creature -- part explorer, part territory marker. Not an animal, not a human -- an original species native to the Terra world. Think of Taro as the physical manifestation of a player's presence on the map.

**Why "Taro":** Short, punchy, works in all languages. Sounds like "terra" without being on-the-nose. Gender-neutral.

### 4b. Physical Description

| Feature | Detail |
|---------|--------|
| Body shape | Rounded rectangle torso, like a bean or capsule. Ratio ~1:1.2 (width:height). Compact, sturdy -- built for walking. |
| Height | ~3 heads tall (chibi proportions). Head is large relative to body. |
| Head | Soft circle with a flat bottom. Large expressive eyes (40% of face). No nose. Simple curved mouth. |
| Eyes | Large, round, white sclera with colored iris matching team/player color. Default: green (#00E676). Pupils are simple black dots. |
| Ears | Two small triangular points on top of head -- like cat ears but blunter. One ear slightly tilted for asymmetry and personality. |
| Arms | Short, stubby, no fingers -- mitten hands. Expressive through pose, not digit detail. |
| Legs | Short, thick, ending in round feet. No visible toes. Stable stance -- Taro walks a lot. |
| Tail | Small triangular tail, same color as body. Points upward when happy, droops when sad. |
| Surface | Matte body color (default: white/light gray #E8E8E8). Belly area is slightly lighter. |
| Markings | A single chevron (V shape) on chest in the player's team color. This is Taro's "jersey." |
| Accessories | Backpack. Always. Small rounded backpack in dark gray (#2A2A2A) with a single green (#00E676) clasp. Represents the explorer identity. |
| Scale ref | Taro is approximately knee-height to a park bench. In-world, Taro IS the player's avatar walking through the city. |

### 4c. Personality Traits (inform all poses)

- **Determined:** Taro walks with purpose. Leaning forward slightly, always moving.
- **Curious:** Head tilts, ears perk up. Interested in every base.
- **Competitive:** Fist pump on capture. Narrowed eyes when an enemy is near.
- **Warm:** Waves at teammates. Shares stickers. Never mean-spirited.
- **Tired but resilient:** After a long walk session, Taro sits but keeps a thumbs-up.

### 4d. Color Variants

Taro's body stays white/light gray. The **chevron, eye color, and backpack clasp** change to match the player's team color. For marketing materials, use the default green variant.

| Variant | Chevron + eyes + clasp |
|---------|----------------------|
| Default (solo/green) | #00E676 |
| Red team | #E53935 |
| Blue team | #039BE5 |
| Purple team | #8E24AA |
| Orange team | #F4511E |
| Gold (premium) | #FFD740 |

---

## 5. Mascot Poses -- Full Spec

Each pose is a standalone illustration, exported as PNG with transparent background at 1024x1024px (square canvas, character centered). Also export at 512px and 256px for in-app use.

### 5a. Core Poses (required for launch)

| ID | Pose Name | Description | Usage |
|----|-----------|-------------|-------|
| P01 | **Standing Idle** | Front-facing, slight smile, arms relaxed at sides, weight on both feet. Neutral happy expression. | App icon base, default avatar, fallback |
| P02 | **Walking** | Mid-stride, left foot forward, right arm swinging. Slight forward lean. Determined expression. | Background location indicator, walk tracker |
| P03 | **Capturing** | Right arm raised high planting a flag (flag = team color). Left foot stepping onto a glowing green circle (base). Eyes focused, slight grin. | Capture success animation, share card |
| P04 | **Victory Fist Pump** | Both fists raised overhead. Eyes squeezed shut with joy. Jumping slightly (feet off ground, small shadow below). Tail pointing straight up. | Achievement unlocked, season win, sticker |
| P05 | **Defending** | Wide stance, arms crossed over chest. Slight frown, narrowed eyes. Backpack has a shield icon overlay. | Fortify confirmation, base defense alert |
| P06 | **Looking at Map** | Holding a translucent holographic map (cyan #00E5FF glow) in front of face with both hands. Eyes wide, mouth slightly open. Ears perked forward. | FTUE, tutorial, loading state |
| P07 | **Waving** | One arm raised in a friendly wave. Big smile, open mouth. Other hand on hip. | Team join, friend request, onboarding |
| P08 | **Sitting Resting** | Sitting on ground, legs stretched forward. Backpack beside (not on back). Holding a water bottle. Tired but content smile. Thumbs up with free hand. | Session summary, long walk complete |
| P09 | **Sneaking** | Crouched low, tip-toeing. One hand shading eyes like a visor. Other arm back for balance. Mischievous grin. | Approaching enemy base, stealth humor |
| P10 | **Sleeping** | Curled up in a ball, eyes closed, Z's floating above head. Backpack as pillow. Peaceful expression. | Inactive state, night hours (20:00-08:00) |
| P11 | **Celebrating with Trophy** | Holding a gold trophy overhead with both hands. Standing on a small podium (1st place). Confetti particles around. | Season champion, trophy earned |
| P12 | **Running** | Full sprint pose. Both feet off ground. Arms pumping. Determined/excited face. Speed lines behind. | Rush to defend base, countdown urgency |

### 5b. Emotion Close-ups (head only, for UI/notifications)

| ID | Expression | Eyes | Mouth | Ears | Usage |
|----|-----------|------|-------|------|-------|
| E01 | Happy | Wide open, sparkle dot | Curved up smile | Both up | Default, good news |
| E02 | Excited | Wide, star-shaped pupils | Open grin | Both up, vibrating | Big achievement |
| E03 | Determined | Slightly narrowed | Flat, focused | Forward-tilted | Capture mode |
| E04 | Sad | Droopy, watery | Curved down | Drooped | Base lost |
| E05 | Surprised | Maximum wide, tiny pupils | Open O shape | Straight up | Unexpected event |
| E06 | Mischievous | One squinted, one normal | Smirk | One up, one tilted | Sneaking, pranking |
| E07 | Proud | Half-closed, confident | Satisfied smirk | Relaxed back | Personal best |
| E08 | Tired | Half-closed, bags | Slight frown | Drooped | Long session |

Export: 512x512px, transparent background. Used in push notifications, alert dialogs, and sticker overlays.

---

## 6. App Icon

### 6a. Primary Icon (App Store + Home Screen)

**Composition:** Taro's head (E01 Happy expression) filling 80% of the frame. Background is a radial gradient from #003D1A (center) to #0A0A0A (edges). Subtle green glow (#00E676 at 15% opacity) behind head.

**No text on the icon.** The face IS the brand.

**Specifications:**
- iOS: 1024x1024px (will be masked to rounded square by OS)
- Android adaptive: 108x108dp foreground layer (Taro head), 108x108dp background layer (gradient)
- Keep Taro's head within the safe zone (center 66% of canvas) for all platform masks

### 6b. Alternate Icon (for dark backgrounds / small sizes)

Same composition but with a thin green outline (2px) around the head shape for contrast at 29px home-screen size.

---

## 7. Splash Screen

**Layout:** Full screen, portrait only.
- Background: Solid #0D0D0D
- Center: Taro (P01 Standing Idle) at 40% screen height
- Below Taro: "TERRA" wordmark in brand green (#00E676), weight 800, tracking +0.15em
- Below wordmark: "Own your neighborhood." in #707070, weight 400, 14px equivalent
- Subtle radial glow (green, 8% opacity) emanating from Taro's feet

**Export:** 1284x2778px (iPhone 15 Pro Max), assets auto-scaled by Expo for other devices.

---

## 8. Wordmark / Logotype

**Font:** Custom or geometric sans-serif (e.g., based on Space Grotesk or Outfit). All caps "TERRA".
**Weight:** 800 (Extra Bold)
**Tracking:** +0.15em (generous letter spacing for readability at small sizes)
**Color:** #00E676 on dark backgrounds, #0A0A0A on light backgrounds
**Lockup:** Taro head (E01) to the left of "TERRA" text, vertically centered. Minimum spacing = 0.5x Taro head width.

Do NOT use the wordmark inside the app UI (the icon is sufficient). Wordmark is for: splash screen, App Store feature graphic, marketing materials, social media banners.

---
