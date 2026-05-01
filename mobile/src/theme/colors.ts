/**
 * Terra — Color System
 *
 * "Tactical Neon" — dark war-room aesthetic with vivid neon accents.
 * Every color has a specific semantic meaning. No more #4CAF50 for everything.
 */

// ── Core brand ──────────────────────────────────────────────────────────────
export const BRAND_GREEN     = "#00E676";  // Primary — captures, owned territory, success
export const BRAND_GREEN_DIM = "#00C853";  // Pressed/secondary state of green
export const BRAND_GREEN_BG  = "#003D1A";  // Dark green surface (cards, banners)

// ── Accent palette ──────────────────────────────────────────────────────────
export const GOLD            = "#FFD740";  // Points, rewards, streaks, trophies
export const GOLD_DIM        = "#FFC400";  // Secondary gold
export const GOLD_BG         = "#1A1400";  // Dark gold surface

export const CYAN            = "#00E5FF";  // Navigation, info, corridors
export const CYAN_DIM        = "#00B8D4";
export const CYAN_BG         = "#001A20";

export const ORANGE          = "#FF9100";  // KOTH, rising targets, warnings
export const ORANGE_BG       = "#1A0E00";

export const RED             = "#FF1744";  // Danger — base lost, enemies, threats
export const RED_DIM         = "#D50000";
export const RED_BG          = "#1A0A0A";

export const PURPLE          = "#E040FB";  // Visit, special, premium
export const PURPLE_DIM      = "#AA00FF";
export const PURPLE_BG       = "#1A0020";

// ── Surfaces ────────────────────────────────────────────────────────────────
export const BG_PRIMARY      = "#0A0A0A";  // App background
export const BG_CARD         = "#121212";  // Card surfaces
export const BG_ELEVATED     = "#1A1A1A";  // Elevated surfaces (sheets, modals)
export const BG_INPUT        = "#0F0F0F";  // Input fields
export const BORDER          = "#2A2A2A";  // Default border
export const BORDER_LIGHT    = "#333333";  // Lighter border for emphasis
export const DIVIDER         = "#1E1E1E";  // Dividers in lists

// ── Text ────────────────────────────────────────────────────────────────────
export const TEXT_PRIMARY    = "#FFFFFF";
export const TEXT_SECONDARY  = "#B0B0B0";  // Was #888/#AAA — brighter for readability
export const TEXT_TERTIARY   = "#707070";  // Was #555/#666 — still muted but readable
export const TEXT_MUTED      = "#4A4A4A";  // Hints, disabled

// ── Semantic ────────────────────────────────────────────────────────────────
export const SUCCESS         = BRAND_GREEN;
export const WARNING         = ORANGE;
export const ERROR           = RED;
export const INFO            = CYAN;

// ── Gradients (as [start, end] for LinearGradient or as a middle-stop for shadows) ──
export const GRADIENT_GREEN  = [BRAND_GREEN, "#00C853"] as const;
export const GRADIENT_GOLD   = ["#FFD740", "#FFC400"] as const;
export const GRADIENT_CYAN   = ["#00E5FF", "#00B8D4"] as const;
export const GRADIENT_RED    = ["#FF1744", "#D50000"] as const;

// ── Neutral base color (uncaptured/unowned) ─────────────────────────────────
export const NEUTRAL         = "#555555";

// ── Fortification ───────────────────────────────────────────────────────────
export const FORTIFY_BLUE    = "#7B8CDE";
export const FORTIFY_BG      = "#0A0A1A";
