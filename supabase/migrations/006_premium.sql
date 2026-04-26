-- Migration: 006
-- Description: Add premium subscription flag to players

ALTER TABLE players
  ADD COLUMN IF NOT EXISTS is_premium BOOLEAN NOT NULL DEFAULT FALSE;
