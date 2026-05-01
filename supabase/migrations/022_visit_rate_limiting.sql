-- Migration 022: add rate-limiting columns to visit_bonuses
-- last_claimed_at — timestamp of the most recent hourly award for this (player, base, day)
-- claim_count     — how many hourly awards have been given this day for this (player, base)
-- These allow the server to enforce:
--   1. Min 55 min between awards for the same player+base
--   2. Max 3 unique bases visited per player per day

ALTER TABLE visit_bonuses
  ADD COLUMN IF NOT EXISTS last_claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS claim_count     INT         NOT NULL DEFAULT 1;
