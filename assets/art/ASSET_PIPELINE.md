# Terra Art Asset Pipeline

## Directory Structure

```
assets/art/
  mascot/
    poses/          # P01-P12 full-body poses (1024px + 512px PNG, transparent)
    emotions/       # E01-E08 head close-ups (512px PNG, transparent)
    variants/       # Team color variants of P01 (512px each)
  stickers/         # S01-S39 sticker badges (512px + 128px PNG, transparent)
  store/
    screenshots/    # SS-01 to SS-06 App Store screenshots (1290x2796)
    feature-graphic/ # Play Store feature graphic (1024x500)
  icon/             # Final app icon compositions (1024px)
```

## File Naming

- Poses: `taro-p01-idle-1024.png`, `taro-p03-capture-512.png`
- Emotions: `taro-e01-happy-512.png`
- Variants: `taro-p01-idle-red-512.png`
- Stickers: `sticker-s01-first-blood-512.png`, `sticker-s01-first-blood-128.png`
- Screenshots: `ss-01-hero-1290x2796.png`

## How to Add New Art

1. Generate using prompts in `design/asset-spec-mascot.md`
2. Export at specified sizes with transparent background
3. Drop into the correct directory above
4. For app icon: replace `mobile/assets/icon.png` (1024x1024)
5. For splash: replace `mobile/assets/splash.png` (1284x2778)
6. For stickers: copy 512px versions to `mobile/assets/stickers/` for bundling

## Current Status

- [x] Placeholder icon.png (branded T with base dots)
- [x] Placeholder splash.png (T + wordmark)
- [x] Placeholder adaptive-icon.png (T on transparent)
- [ ] Taro mascot poses (12 poses)
- [ ] Taro emotion close-ups (8 expressions)
- [ ] Taro team color variants (6 colors)
- [ ] Sticker badges (39 stickers)
- [ ] App Store screenshots (6 compositions)
- [ ] Play Store feature graphic (1 composition)
