# Terra -- Mascot Asset Spec & Generation Prompts

_Reference: design/art-direction.md for full visual identity._
_All prompts below are for AI image generation (Midjourney, DALL-E, Ideogram, etc.)._

---

## Style Anchor Prompt (prepend to ALL mascot prompts)

```
Flat vector character illustration, clean 2.5px outlines, rounded line ends,
soft single-layer shadow, no texture, transparent background, simple shapes,
Duolingo/Headspace aesthetic, cozy and approachable, matte colors, chibi
proportions (3 heads tall), centered on canvas --no photorealism --no pixel art
--no 3D rendering --no complex shading
```

---

## Core Poses

### P01 -- Standing Idle

```
A small round bipedal mascot character standing front-facing with a slight smile.
Bean-shaped body, large round head (40% of body height), big expressive round eyes
with green (#00E676) irises, two small blunt triangular ears on top (one slightly
tilted), short stubby mitten hands relaxed at sides, thick short legs with round
feet, small triangular tail pointing up. White/light gray (#E8E8E8) body with a
lighter belly. Green chevron (V shape) on chest. Small dark gray (#2A2A2A) rounded
backpack with a green clasp. Neutral happy expression, weight on both feet.
1024x1024, transparent background, flat vector, clean outlines.
```

**Export:** 1024x1024, 512x512, 256x256, 128x128 (PNG, transparent)
**Usage:** App icon base, default avatar, profile placeholder

---

### P02 -- Walking

```
Same mascot character (bean body, big head, green eyes, blunt cat ears, backpack)
mid-stride walking pose. Left foot forward, right arm swinging naturally. Slight
forward lean showing determination. Cheerful focused expression. Small motion arc
behind trailing foot. Side 3/4 view. Green chevron on chest visible.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Walk tracker widget, background location active indicator

---

### P03 -- Capturing (Flag Plant)

```
Same mascot character triumphantly planting a flag into a glowing green circle on
the ground. Right arm raised high holding a triangular flag (bright green #00E676).
Left foot stepping onto a softly glowing green circle (the base). Eyes focused with
slight grin. The flag has a small chevron symbol on it. Backpack visible. Small green
particles rising from the base circle. Dynamic pose with energy.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Capture success share card, FTUE celebration, achievement

---

### P04 -- Victory Fist Pump

```
Same mascot character jumping with both fists raised overhead in celebration. Feet
off the ground with a small oval shadow below. Eyes squeezed shut with pure joy,
wide open smile. Tail pointing straight up. Small star sparkles around fists. Tiny
confetti pieces (green, gold, cyan) floating around. Peak of a jump, dynamic energy.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Achievement unlock, sticker reward, season champion

---

### P05 -- Defending (Arms Crossed)

```
Same mascot character in a wide defensive stance. Arms crossed firmly over chest,
covering the chevron. Slight frown with narrowed determined eyes. Feet planted wide.
A faint blue-purple shield shimmer (#7B8CDE) behind the character. Backpack visible
from behind. Protective, unwavering body language. Serious but not angry.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Fortify confirmation, defensive alert

---

### P06 -- Looking at Map

```
Same mascot character holding a translucent holographic map in front of face with
both mitten hands. The map glows cyan (#00E5FF) with faint grid lines and dot
markers. Eyes wide with wonder, mouth slightly open, ears perked forward. Light from
the map illuminates the character's face with a soft cyan glow. Slight head tilt.
Backpack visible.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** FTUE tutorial, loading state, explore feature

---

### P07 -- Waving

```
Same mascot character waving with right arm raised high, big friendly wave gesture
(mitten hand open). Left hand on hip. Wide open mouth smile. Warm, welcoming pose.
Slight lean toward the viewer. Ears perked up happily. Tail up.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Friend request, team join welcome, social share

---

### P08 -- Sitting Resting

```
Same mascot character sitting on the ground with legs stretched forward. Backpack
placed beside (not wearing it). Holding a small water bottle in left mitten hand.
Right hand giving thumbs up. Tired but content smile, slightly droopy eyes. Small
sweat drop on forehead. A sense of "good workout done."
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Session summary, walk complete, long session reward

---

### P09 -- Sneaking

```
Same mascot character crouched low in a sneaking pose. Tip-toeing on round feet.
Right hand shading eyes like a visor, peering ahead. Left arm back for balance.
Mischievous grin, one eye squinted. Body low to ground. Exaggerated cartoon stealth.
Playful spy energy.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Approaching enemy base, territory scouting

---

### P10 -- Sleeping

```
Same mascot character curled up in a ball sleeping peacefully. Eyes closed with a
content expression. Using the backpack as a small pillow. Three "Z" letters floating
above head in decreasing size (largest = 24pt equivalent). Tail curled around body.
Soft, cozy, peaceful. Small crescent moon in corner optional.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Off-hours (20:00-08:00), inactive player state

---

### P11 -- Trophy Celebration

```
Same mascot character standing on a small gold (#FFD740) podium marked "1" in dark
text. Holding a shiny gold trophy overhead with both mitten hands. Eyes sparkling
(star-shaped pupils). Wide ecstatic grin. Gold confetti pieces and small star
sparkles around. Tail maximum upward. The trophy has a small Terra chevron etched
on it. Peak celebration energy.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Season champion screen, trophy sticker, share card

---

### P12 -- Running (Sprint)

```
Same mascot character in full sprint. Both feet off the ground in dynamic run pose.
Arms pumping. Speed lines trailing behind. Determined/excited face with gritted-
smile. Ears swept back from wind. Cape-like motion blur on backpack straps.
Urgent, fast energy -- rushing to defend a base.
1024x1024, transparent background, flat vector.
```

**Export:** 1024x1024, 512x512
**Usage:** Rush notification, defend alert, countdown urgency

---

## Emotion Close-ups (Head Only)

For each: 512x512, transparent background. Taro's head from chin to ear tips, centered.

### E01 -- Happy
```
Close-up of mascot head. Round head, blunt cat ears (one tilted), big round eyes
with green irises and sparkle highlight dot, curved-up smile mouth, light gray
face. Happy, friendly, default expression. Clean flat vector, transparent bg.
512x512.
```

### E02 -- Excited
```
Same head, star-shaped pupils in wide open eyes, open grin showing excitement, both
ears vibrating/bouncing (motion lines on ears). Extreme joy. 512x512 transparent.
```

### E03 -- Determined
```
Same head, slightly narrowed eyes, flat focused mouth line, ears tilted forward.
Ready for action, competitive but not angry. 512x512 transparent.
```

### E04 -- Sad
```
Same head, droopy eyes with small teardrop, curved-down mouth, ears drooped to
sides. Lost a base, defeat. 512x512 transparent.
```

### E05 -- Surprised
```
Same head, maximum wide eyes with tiny dot pupils, open O-shaped mouth, ears
straight up. Shock, unexpected event. 512x512 transparent.
```

### E06 -- Mischievous
```
Same head, one eye squinted and one wide open, smirk on one side of mouth, one ear
up and one tilted sideways. Plotting something. Playful scheming. 512x512 transparent.
```

### E07 -- Proud
```
Same head, half-closed confident eyes, satisfied smirk, ears relaxed slightly back.
Self-assured, personal best achieved. 512x512 transparent.
```

### E08 -- Tired
```
Same head, half-closed droopy eyes with small bags, slight frown, ears drooped.
Long walk, needs rest. 512x512 transparent.
```

---

## File Naming Convention

```
taro-{pose_id}-{variant}.png
taro-p01-idle-green-1024.png
taro-p03-capture-red-512.png
taro-e04-sad-512.png
```

## Delivery Checklist

- [ ] 12 full-body poses at 1024px and 512px (24 files)
- [ ] 8 emotion close-ups at 512px (8 files)
- [ ] App icon composition at 1024px (1 file)
- [ ] 6 team-color variants of P01 (Standing Idle) at 512px (6 files)
- [ ] All files PNG with transparent background
- [ ] All files under 500KB each
- [ ] Consistent line weight across all poses
- [ ] Consistent character proportions across all poses
