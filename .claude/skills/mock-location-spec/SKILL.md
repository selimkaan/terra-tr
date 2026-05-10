---
name: mock-location-spec
description: "Generate a synthetic location scenario for the QA harness — a deterministic sequence of coordinates and timestamps that drives the location module without leaving a desk. Use to reproduce capture flows, anti-spoofing detection, district transitions, and edge cases."
argument-hint: "[scenario-name]"
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, AskUserQuestion
agent: gps-location-specialist
---

# Mock Location Spec

Author a deterministic location-replay scenario for the synthetic harness. The
output is a JSON file the harness can stream into the location module in dev
builds, plus a markdown spec that documents intent, expected outcome, and
pass/fail criteria.

QA needs to reproduce the capture loop, the team-join check, anti-spoofing
trips, and tunnel re-acquisition without putting on shoes. This skill produces
the script.

**Output:**
- `tools/synthetic-location/scenarios/[scenario-slug].json` (the replay file)
- `tools/synthetic-location/scenarios/[scenario-slug].md` (the spec)

---

## Phase 1: Parse Arguments

**Argument:** `$ARGUMENTS` (blank = ask user via AskUserQuestion)

If the argument is a name (e.g. `capture-at-park-base`), use it as the scenario
slug. If blank, `AskUserQuestion`:

- "What scenario do you want to script?"
- Options:
  - "Successful capture (walk to base, capture, walk away)"
  - "Defender retake (capture, attacker arrives, defender sprints back)"
  - "Anti-spoofing trip (impossible speed)"
  - "Tunnel re-acquisition (lose fix, regain fix at new location)"
  - "Custom — describe in next prompt"

---

## Phase 2: Gather Inputs

Read:

- `CLAUDE.md` — current radii (capture 30m, team join 1.5km, district 5km)
- `design/design-decisions.md` §4 — anti-spoofing thresholds
- `assets/data/bases/*.json` (or wherever bases live) — pick a real base for the
  scenario if the scenario mentions one

Ask the user for missing inputs:

- "Anchor location? (city, neighborhood, or specific coords)"
- "Time of day? (Affects 08:00–20:00 capture window)"
- "Real device or simulator?"

---

## Phase 3: Author the Scenario

The replay file is a JSON array of location samples. Each entry:

```json
{
  "t": "2026-05-03T09:00:00Z",
  "lat": 41.0085,
  "lng": 28.9802,
  "accuracy_m": 8,
  "speed_mps": 1.4,
  "bearing_deg": 92,
  "altitude_m": 32,
  "is_mock": false,
  "note": "approaching base from south"
}
```

Rules:

- Timestamps are monotonic — no duplicates, no rewinds, no DST surprises
- Spacing matches realistic device behavior — typical 1–5s in foreground, 10–30s
  in background-balanced mode
- Speed is in m/s (walking ~1.4, running ~3, vehicle ~10+); use this to tag
  whether the device should pass anti-spoofing
- `accuracy_m` should occasionally degrade — perfect accuracy throughout is itself
  an anti-pattern (real GPS isn't that good)
- For anti-spoofing scenarios, the spec must call out which sample triggers the
  detection and why (impossible speed, mock provider flag, jailbreak indicator)

---

## Phase 4: Author the Markdown Spec

```markdown
# Scenario: [scenario-slug]
**Author**: /mock-location-spec
**Date**: [date]
**Anchor**: [city / coords]
**Duration**: [seconds]
**Sample count**: [N]

## Intent

One paragraph: what behavior in the app are we exercising?

## Pre-conditions

- App state, permission state, account state, base ownership state

## Replay

Embed or reference the JSON file. Highlight the key samples (capture moment,
detection moment, recovery moment) by index.

## Expected Outcome

For each milestone, what should the app show / log / record?

- t=0:30 → user enters 30m radius → capture button enabled
- t=0:45 → tap capture → server returns success
- t=1:00 → user leaves radius → owner indicator updated

## Anti-Spoofing Expectations (if applicable)

- Sample [index] should trip detection [name]
- Server should reject capture with code [code]

## Pass / Fail

The scenario passes when every Expected Outcome is observed. List the explicit
gates QA should check.
```

---

## Phase 5: Save and Hand Off

Write both files. Confirm by listing them. Suggest:

> "Add this scenario to `/location-test-plan` outputs and run it against the
> next build via `tools/synthetic-location/run.sh [scenario-slug]`."
