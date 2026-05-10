---
name: store-submission
description: "Generate a complete App Store and Play Store submission checklist — build artifacts, store metadata, screenshots, privacy disclosures, age rating, review notes, and rollout plan. Run before any production submission."
argument-hint: "[version | dry-run]"
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, AskUserQuestion
agent: mobile-release-specialist
---

# Store Submission

Walk through every gate that stands between a tagged release and a live install
on App Store and Play Store. This is the single source of truth for what's
required; if anything is missing, the submission waits.

**Output:** `production/releases/submission-[version]-[date].md`

---

## Phase 1: Parse Arguments

**Argument:** `$ARGUMENTS` (blank or `dry-run` = ask user via AskUserQuestion)

If the argument is a version (`1.4.0`), use it. If `dry-run`, generate the
checklist without committing to a date. If blank:

- "What version are you preparing to submit?"
- Options: "[next minor]", "[next patch]", "Custom version", "Dry run"

---

## Phase 2: Build and Artifact Validation

Confirm:

- [ ] `eas.json` `production` profile builds successfully on iOS and Android
- [ ] Runtime version matches across iOS, Android, and EAS Update channel
- [ ] Native dependencies match between platforms (no iOS-only or Android-only
      regressions in this release)
- [ ] App icon, splash, and adaptive icon present at all required sizes
- [ ] Bundle identifier and Android package name match the store records
- [ ] Version code (Android) is monotonically incremented
- [ ] Build number (iOS) is monotonically incremented
- [ ] Source map / dSYM uploaded to Sentry (or equivalent)

---

## Phase 3: App Store Connect (iOS)

- [ ] App version and build selected in App Store Connect
- [ ] What's New text drafted (≤ 4000 chars, localized for every shipped locale)
- [ ] Promotional text drafted (≤ 170 chars)
- [ ] Keywords reviewed (≤ 100 chars total, no competitor names, no irrelevant
      terms)
- [ ] Screenshots present for every required device class (6.7", 6.5", 5.5"
      iPhone; 12.9" iPad if iPad-supported)
- [ ] Screenshots match the actual build (no fake content, no in-development UI)
- [ ] App preview video (optional) drafted or skipped with note
- [ ] Privacy Nutrition Label reviewed against `docs/privacy/data-inventory.md`
- [ ] Age rating questionnaire reviewed (location-based games trigger specific
      questions)
- [ ] Review notes drafted — include test account, demo flow, and explanation of
      any feature that needs context (location, fitness, monetization)
- [ ] Export compliance answered (encryption usage)
- [ ] Content rights confirmed
- [ ] Routing app coverage file uploaded (only if relevant)
- [ ] In-app purchases reviewed (if any)
- [ ] Phased release setting chosen
- [ ] Auto-release vs. manual release decided

---

## Phase 4: Play Console (Android)

- [ ] App bundle (.aab) uploaded to the right track (Internal → Closed → Open →
      Production)
- [ ] Release notes drafted (≤ 500 chars per locale, localized)
- [ ] Store listing screenshots present at required sizes (phone, 7" tablet,
      10" tablet)
- [ ] Feature graphic present (1024×500)
- [ ] Data Safety form reviewed against `docs/privacy/data-inventory.md`
- [ ] Content rating questionnaire reviewed
- [ ] Target audience and content reviewed
- [ ] Permissions justification drafted (ACCESS_FINE_LOCATION,
      ACCESS_COARSE_LOCATION, POST_NOTIFICATIONS)
- [ ] Pre-launch report reviewed (any crashes, ANRs, accessibility flags)
- [ ] Staged rollout percentage decided
- [ ] Managed publishing reviewed

---

## Phase 5: Cross-Cutting

- [ ] Privacy policy URL is live and matches the disclosed practices
- [ ] Terms of Service URL is live (if applicable)
- [ ] Support URL is live and monitored
- [ ] Marketing URL is live (or App Store equivalent)
- [ ] Backend version is deployed and compatible with this client
- [ ] Feature flags reviewed — anything off in production that should be on?
- [ ] Crash reporting (Sentry/Crashlytics) wired up and verified on the build
- [ ] Analytics events reviewed against `analytics-event-spec`
- [ ] On-call rotation knows the launch window
- [ ] Rollback plan documented (OTA revert, native revert, server kill switch)

---

## Phase 6: Generate the Submission Document

Write to `production/releases/submission-[version]-[date].md` with:

- Header: version, target submission date, target release date, owner
- Build matrix: iOS build, Android build, runtime version, EAS Update channel
- Phase 2–5 checklists
- A list of every item still open as a blocker
- Sign-offs: producer, release-manager, mobile-release-specialist,
  privacy-engineer, security-engineer

If anything is unchecked, print:

> "Submission has [N] open blockers. Resolve before submitting."

If everything is checked, print:

> "Submission is green. Last gate is producer go/no-go."
