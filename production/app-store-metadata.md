# Terra — App Store Metadata

## App Name
Terra

## Subtitle (30 chars max)
GPS Territory War Game

## Category
Primary: Games > Strategy
Secondary: Health & Fitness

## Age Rating
12+ (Infrequent/Mild Competitive Scenarios)
- No gambling, horror, profanity, or mature themes
- Location data collected (declared in privacy labels)

---

## App Description (4000 chars max)

**Walk to win. Every step counts.**

Terra turns your real neighborhood into a competitive territory war. Real city landmarks — parks, trails, plazas — become bases you capture by physically walking to them. Hold territory, build corridors, and dominate your district.

**HOW IT WORKS**

Walk within 100 meters of any base and tap Capture. It's yours until someone else takes it. Every base you hold earns passive points every hour. Connect nearby bases to form corridors and multiply your earnings up to 2x.

**COMPETE WITH YOUR NEIGHBORHOOD**

Create or join a team of up to 5 players. Coordinate captures, defend your territory, and climb the district leaderboard. Every month the slate resets — the top team earns the District Champions trophy.

**KEY FEATURES**

- Capture real-world bases by walking to them
- Earn passive points every hour for bases you hold
- Build corridors by connecting nearby bases for bonus multipliers
- Fortify your bases daily to protect them from attackers
- Create teams, chat with teammates, and coordinate strategy
- Monthly seasons with fresh leaderboards and trophies
- Stronghold system — hold a base for 7 days for a visual upgrade
- Visit any held base to earn bonus points
- King of the Hill and Lucky Base special events
- Detailed corridor analytics (Premium)
- Daily intelligence reports (Premium)

**DESIGNED FOR WALKING**

Terra is built for the way you already move. Your morning walk, your lunchtime stroll, your evening route — they all become strategic opportunities. No running required. No step counting. Just be physically present.

**PRIVACY FIRST**

Your location is only used while the app is open. We never track your movement history or share your position with other players. No ads. No data selling.

Download Terra and start capturing your neighborhood today.

---

## Keywords (100 chars max)
territory,GPS,capture,walk,team,strategy,outdoor,fitness,location,game,neighborhood,compete

## Promotional Text (170 chars, can be updated without review)
New: Corridor Analytics for Premium players — see per-base earnings, growth projections, and rising targets in your daily intelligence report.

---

## What's New (Release Notes for this version)
- Capture and fortify are now fully server-authoritative — no client-side date manipulation possible
- Premium corridor analytics: per-base earnings breakdown, "grow your corridor" projections
- Premium daily intelligence report: pts/hr, district rank, at-risk bases, top enemy targets
- Password visibility toggle on login and signup
- Pull-to-refresh on all screens
- Real-time notification badges (no more polling)
- Splash screen with location permission explanation
- Stronghold badge visible to all players
- Age gate (13+) on all account creation flows
- Username change in Settings
- Auto city detection and creation for new locations
- 50+ bug fixes and security hardening

---

## Privacy Policy URL
https://playaterra.app/privacy

## Support URL
https://playaterra.app/support

## Marketing URL (optional)
https://playaterra.app

---

## App Store Privacy Labels

### Data Linked to You
| Data Type | Purpose |
|-----------|---------|
| Precise Location | App Functionality |
| User ID | App Functionality |
| Gameplay Content | App Functionality |

### Data Not Linked to You
| Data Type | Purpose |
|-----------|---------|
| Device ID (push token) | App Functionality |

### Data NOT Collected
- Contact Info (no email, phone, address)
- Financial Info
- Health & Fitness Data
- Browsing History
- Search History
- Contacts
- Diagnostics (unless Sentry is enabled)
- Advertising Data

---

## Screenshots Needed (per device size)

### iPhone 6.7" (iPhone 15 Pro Max) — Required
1. Map view with bases, corridors, and team colors
2. Base capture panel showing points breakdown
3. Team screen with members and join code
4. Leaderboard showing district standings
5. Corridor analytics sheet (premium)
6. Morning intelligence report notification

### iPhone 6.1" (iPhone 15) — Required
Same 6 screenshots adapted to smaller screen

### iPad Pro 12.9" — Optional (if supporting tablet)
Not applicable — `supportsTablet: false` in config

---

## Review Notes for Apple
- This app requires physical location access to function — it is a GPS-based territory capture game
- The app uses foreground-only location permission (never background)
- Test account: username `reviewer` password `terra2026` (pre-created on the test server)
- The map shows real geographic locations; the reviewer may need to simulate GPS coordinates to see bases
- Push notifications require a physical device (not available on simulator)
- Premium features can be tested by setting is_premium=true on the test account via admin API
