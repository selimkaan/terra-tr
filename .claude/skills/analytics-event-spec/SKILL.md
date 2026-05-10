---
name: analytics-event-spec
description: "Define the schema for an analytics event before any code is instrumented — name, trigger, properties, types, PII review, and downstream usage. Run before adding any new tracking call so the event is reviewed once instead of debugged forever."
argument-hint: "[event-name | feature-name]"
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, AskUserQuestion
agent: analytics-engineer
---

# Analytics Event Spec

Locks the schema for an analytics event before instrumentation. Every event we
add lives forever; specifying it once saves a year of debugging dashboards
that mean different things to different people.

**Output:** `docs/analytics/events/[event-name].md`
**Side effect:** appends to `docs/analytics/event-registry.md`

---

## Phase 1: Parse Arguments

**Argument:** `$ARGUMENTS` (blank = ask user via AskUserQuestion)

If the argument is an event name (`base_captured`), use it directly. If it's a
feature name (`capture-loop`), enumerate the events the feature needs. If
blank:

- "What's the scope of this analytics spec?"
- Options:
  - "Single event"
  - "Feature (multiple events)"
  - "Audit existing event"

---

## Phase 2: Gather Context

Read once:

- `docs/analytics/event-registry.md` — confirm the event name doesn't already
  exist or collide
- `docs/privacy/data-inventory.md` — every analytics property must be in or get
  added to the inventory
- `CLAUDE.md` — pull product context for the event narrative

Ask the user for missing inputs:

- "What action triggers this event?"
- "What downstream question does this event answer?" (if you can't name one,
  the event shouldn't ship)
- "Does any property contain user input or location? Flag for privacy review."

---

## Phase 3: Author the Spec

Use this structure:

````markdown
# Event: [event_name]
**Owner**: analytics-engineer
**Date**: [date]
**Status**: draft / approved / shipped / deprecated

## Why this event exists

One paragraph. What business or product question does it answer?

## Trigger

Where in the code does it fire? When in the user flow? Once per occurrence,
not on retries.

## Properties

| Name | Type | Required | Source | Example | Notes |
|------|------|----------|--------|---------|-------|
| `base_id` | string | yes | server | `b_xT41` | UUID; never a name |
| `corridor_size` | int | yes | server | `4` | bases connected at capture time |
| `capture_latency_ms` | int | yes | client | `820` | tap → server ack |
| `device_platform` | string | yes | client | `ios` | `ios` or `android` |
| `app_version` | string | yes | client | `1.4.0` | semver |

## Identity

- User identifier: [auth.uid() | anonymous_id | both]
- Session identifier: [...]

## PII Review

- Does this event contain location? — yes / no — if yes, what precision?
- Does this event contain user-typed text? — yes / no — if yes, what handling?
- Decision: approved by privacy-engineer on [date]

## Sampling

Always vs. sampled. If sampled, the rate and the bias.

## Retention

How long is this event retained in raw form? In aggregate?

## Dashboards / Reports

Where is this event consumed? List the dashboards or queries that depend on it.
Changing this event without updating those is a regression.

## Downstream Schema Constraints

- Property names: snake_case
- Property values: never PII unless explicitly approved above
- Forward-compatible: new properties may be added; existing properties may not
  be renamed or repurposed without a deprecation cycle
````

---

## Phase 4: Update the Registry

Append a row to `docs/analytics/event-registry.md`:

```
| event_name | owner | status | first_shipped | spec |
|---|---|---|---|---|
| base_captured | analytics-engineer | draft | — | docs/analytics/events/base_captured.md |
```

---

## Phase 5: Save and Hand Off

Write the spec. Print:

> "Event spec drafted. Required reviewers: privacy-engineer (PII), the agent
> implementing the trigger ([gameplay-programmer / fastapi-specialist / ...]).
> Move status from `draft` to `approved` only after both sign off."

If multiple events were specified (feature mode), list them all and suggest
batching the review.
