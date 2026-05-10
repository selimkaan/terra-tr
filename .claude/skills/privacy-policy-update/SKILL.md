---
name: privacy-policy-update
description: "Diff the data inventory against the current privacy policy, surface what changed, and draft the policy update — including App Store Privacy Nutrition Labels and Play Data Safety entries. Run whenever a feature changes what data is collected, how it's used, or how long it's kept."
argument-hint: "[feature-name | release-version | full]"
user-invocable: true
allowed-tools: Read, Glob, Grep, Write, AskUserQuestion
agent: privacy-engineer
---

# Privacy Policy Update

Detects a drift between the project's data inventory and its public privacy
policy, then drafts the update so the policy, the store disclosures, and the
code agree.

A privacy policy that doesn't match the code is the bug; the code is the
authority. This skill enforces that.

**Output:**
- `docs/privacy/policy-draft-[date].md` (the proposed new policy)
- `docs/privacy/diff-[date].md` (what changed and why)
- `docs/privacy/store-disclosure-draft-[date].md` (App Store + Play updates)

---

## Phase 1: Parse Arguments

**Argument:** `$ARGUMENTS` (blank = ask user via AskUserQuestion)

- **`feature: [name]`** — diff just the entries linked to that feature
- **`release: [version]`** — diff every change that landed since the last
  shipped policy version
- **`full`** — full re-audit of the inventory vs. the policy
- **No argument** — `AskUserQuestion`:
  - "What's the scope of this policy update?"
  - Options: "Single feature", "Current release", "Full audit"

---

## Phase 2: Load the Inputs

Read:

- `docs/privacy/data-inventory.md` — current source of truth
- `docs/privacy/policy.md` (or wherever the live policy lives) — current public
  text and its last-updated date
- `docs/privacy/store-disclosures.md` — current App Store nutrition label and
  Play Data Safety entries
- For `release` mode: `git log --since=<last-policy-date> -- docs/privacy/`
  to identify changed inventory rows

If any of these files don't exist, prompt the user to confirm the location or
to create them.

---

## Phase 3: Diff and Classify

For each row in the data inventory, classify against the live policy:

| Status | Meaning |
|---|---|
| **NEW** | Inventory has it, policy does not |
| **REMOVED** | Policy has it, inventory does not (we stopped collecting) |
| **CHANGED** | Both have it, but legal basis / retention / sharing changed |
| **STABLE** | No change |

Group by category — Identity, Location, Behavior, Device, Communications.

For every NEW or CHANGED row, surface:

- Feature that introduced it
- Legal basis under GDPR
- Whether minors are in scope
- Whether it's shared with third parties (and which)
- Whether it appears in App Store Privacy Nutrition Label data types
- Whether it appears in Play Data Safety form

---

## Phase 4: Draft the Policy Update

Open the existing policy, apply edits in plain English. For each change:

- Section heading (or new heading)
- Old text (or "—")
- New text
- One-sentence reason

Keep the writing readable. No copy-paste legalese.

If the change introduces a sensitive category (location history, contacts,
health, sensor data), flag it explicitly:

> "This change adds [sensitive category]. Both Apple and Google require
> additional disclosure and may scrutinize on review. Coordinate with
> mobile-release-specialist before submission."

---

## Phase 5: Draft the Store Disclosures

For each NEW or CHANGED row, generate the corresponding edits:

**App Store Privacy Nutrition Label**
- Data type, purpose, linked-to-user, used-for-tracking

**Play Data Safety**
- Data type, collected/shared, purpose, optional/required, security practices

Output to `docs/privacy/store-disclosure-draft-[date].md` with copy-paste
ready text for App Store Connect and Play Console.

---

## Phase 6: Save and Hand Off

Write all three files. Print a summary:

```
Privacy policy update drafted.

  NEW entries: [N]
  CHANGED entries: [N]
  REMOVED entries: [N]

  Policy draft: docs/privacy/policy-draft-[date].md
  Diff: docs/privacy/diff-[date].md
  Store disclosure: docs/privacy/store-disclosure-draft-[date].md

  Required reviewers:
    - privacy-engineer (you)
    - technical-director
    - mobile-release-specialist (for store disclosures)
    - external counsel (if jurisdictional ambiguity)

  Do not publish until reviewed and a deletion path exists for every NEW field.
```
