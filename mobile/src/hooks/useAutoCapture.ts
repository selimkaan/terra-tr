/**
 * Auto-capture / visit hook.
 *
 * AUTO-CAPTURE (premium only):
 *   Fires POST /capture/start when entering 100m of a capturable base. No tap needed.
 *
 * AUTO-FORTIFY (premium only):
 *   Fires POST /capture/fortify when entering 100m of an unfertified own/teammate base.
 *   No tap needed.
 *
 * AUTO-VISIT (premium only):
 *   Automatically starts the visit clock when entering 100m of a visitable base.
 *   Awards +10 pts immediately on first visit, then +3 pts/hr passively until base changes hands.
 *
 * MANUAL CAPTURE / FORTIFY / VISIT (free players):
 *   All actions require a tap. triggerVisit(base) is called from the Visit button.
 *
 * Ownership change expels all visitors regardless of tier.
 *
 * Returns:
 *   triggerVisit(base) — call when a free player taps "Visit"
 *   activeVisitIds     — set of baseIds currently being visited (for UI)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Vibration } from "react-native";
import { captureApi, visitApi, playersApi, basesApi, Base, type Player } from "../services/api";
import { distanceM } from "../utils/geo";
import { useGameStore } from "../store/useGameStore";

const CAPTURE_RADIUS_M    = 100;
const CAPTURE_COOLDOWN_MS = 15_000;
const VISIT_INTERVAL_MS   = 60 * 60 * 1000; // 3 pts per hour

interface VisitEntry {
  enteredAt:  number;
  lastAward:  number;
  capturedBy: string | null;
  teamId:     string | null;
}

/** Pure eligibility check — shared between interval tick and GPS-update handler. */
function getBaseEligibility(
  base: Base,
  player: Player,
  today: string,
  inCaptureWindow: boolean,
) {
  const isCapturable =
    inCaptureWindow &&
    base.captured_by !== player.id &&
    !(player.team_id && base.team_id === player.team_id) &&
    // KOTH bases use 1hr cooldown (server-enforced), not same-day protection
    (base.is_koth || base.fortified_until !== today);

  const isFortifiable =
    base.captured_by != null &&
    !base.is_koth && // KOTH bases cannot be fortified
    (base.captured_by === player.id ||
      (player.team_id != null && base.team_id === player.team_id)) &&
    base.fortified_until !== today;

  const isVisitable = base.captured_by != null && !isCapturable;

  return { isCapturable, isFortifiable, isVisitable };
}

export function useAutoCapture(): {
  triggerVisit: (base: Base) => void;
  activeVisitIds: Set<string>;
} {
  const player    = useGameStore((s) => s.player);
  const bases     = useGameStore((s) => s.bases);
  const userLat   = useGameStore((s) => s.userLat);
  const userLon   = useGameStore((s) => s.userLon);
  const setPlayer = useGameStore((s) => s.setPlayer);

  const playerRef = useRef<Player | null>(player);
  const basesRef  = useRef<Base[]>(bases);
  const latRef    = useRef<number | null>(userLat);
  const lonRef    = useRef<number | null>(userLon);
  useEffect(() => { playerRef.current = player;  }, [player]);
  useEffect(() => { basesRef.current  = bases;   }, [bases]);
  useEffect(() => { latRef.current    = userLat; }, [userLat]);
  useEffect(() => { lonRef.current    = userLon; }, [userLon]);

  const lastCapAttempt     = useRef<Map<string, number>>(new Map());
  const lastFortifyAttempt = useRef<Map<string, number>>(new Map());
  const visitState         = useRef<Map<string, VisitEntry>>(new Map());
  const [activeVisitIds, setActiveVisitIds] = useState<Set<string>>(new Set());

  // immediate=true seeds lastAward in the past so the interval tick fires the
  // first +10 claim right away (used by premium auto-visit). immediate=false
  // means the caller already made the first claim explicitly (manual visit),
  // so the tick should wait a full interval before the next +3 — avoids a
  // double-claim race and the resulting 429 retry spam.
  const startVisit = useCallback((base: Base, immediate: boolean = true) => {
    if (visitState.current.has(base.id)) return;
    const now = Date.now();
    visitState.current.set(base.id, {
      enteredAt:  now,
      lastAward:  immediate ? now - VISIT_INTERVAL_MS : now,
      capturedBy: base.captured_by,
      teamId:     base.team_id,
    });
    setActiveVisitIds((prev) => new Set([...prev, base.id]));
  }, []);

  // Manual trigger — called from the "Visit" button AFTER the UI has made the
  // first claim and confirmed it, so the tick only handles subsequent +3 ticks.
  const triggerVisit = useCallback((base: Base) => {
    startVisit(base, false);
  }, [startVisit]);

  // Run the proximity loop on a 10s interval instead of every GPS update (~2s).
  // Coords are read from refs so the interval never needs to re-register.
  useEffect(() => {
    const tick = () => {
      const p        = playerRef.current;
      const allBases = basesRef.current;
      const userLat  = latRef.current;
      const userLon  = lonRef.current;

      if (!p?.ftue_completed || userLat == null || userLon == null) return;

      const now   = Date.now();
      const d = new Date();
      const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const hour  = new Date().getHours();
      const inCaptureWindow = hour >= 8 && hour < 20;

      for (const base of allBases) {
        const dist    = distanceM(userLat, userLon, base.lat, base.lon);
        const inRange = dist <= CAPTURE_RADIUS_M;

      const { isCapturable, isFortifiable, isVisitable } = getBaseEligibility(base, p, today, inCaptureWindow);

      // ── AUTO-CAPTURE (premium only; tokens are 5/day flat for everyone,
      //    so skip when empty — ghost bases stay token-free) ──────────────────
      if (p.is_premium && inRange && isCapturable && ((p.capture_tokens ?? 0) > 0 || base.is_ghost)) {
        const lastTry = lastCapAttempt.current.get(base.id) ?? 0;
        if (now - lastTry > CAPTURE_COOLDOWN_MS) {
          lastCapAttempt.current.set(base.id, now);
          captureApi.start(base.id, userLat, userLon)
            .then((res) => {
              Vibration.vibrate([0, 80, 60, 120]);
              const msg = res.points_awarded > 0
                ? `+${res.points_awarded} pts`
                : "Ownership transferred — bonus already claimed today.";
              Alert.alert(`${base.name} captured!`, msg, [{ text: "Nice!" }]);
              playersApi.getMe().then(setPlayer).catch(() => {});
              basesApi.list(p.city_id ?? null, userLat, userLon)
                .then((r) => useGameStore.getState().mergeBases(r.bases))
                .catch(() => {});
            })
            .catch(() => {});
        }
      }

      // ── AUTO-FORTIFY (premium only) ───────────────────────────────────────
      if (p.is_premium && inRange && isFortifiable) {
        const lastTry = lastFortifyAttempt.current.get(base.id) ?? 0;
        if (now - lastTry > CAPTURE_COOLDOWN_MS) {
          lastFortifyAttempt.current.set(base.id, now);
          captureApi.fortify(base.id, userLat, userLon)
            .then(() => {
              basesApi.list(p.city_id ?? null, userLat, userLon)
                .then((r) => useGameStore.getState().mergeBases(r.bases))
                .catch(() => {});
            })
            .catch(() => {});
        }
      }

      // ── AUTO-START VISIT (premium only) ───────────────────────────────────
      if (p.is_premium && inRange && isVisitable) {
        startVisit(base);
      }

      // ── VISIT TICKING (all players) ───────────────────────────────────────
      // Visits earn +3 pts/hr WHILE IN RANGE (the server enforces proximity on
      // every claim — locked design). Out of range: skip silently and resume
      // when the player walks back; claiming anyway would just 400 and the
      // retry would spam the API every 10s.
      const existing = visitState.current.get(base.id);
      if (existing) {
        const ownerChanged =
          existing.capturedBy !== base.captured_by ||
          existing.teamId     !== base.team_id;

        if (ownerChanged) {
          // New capturer expelled all visitors
          visitState.current.delete(base.id);
          setActiveVisitIds((prev) => {
            const next = new Set(prev);
            next.delete(base.id);
            return next;
          });
        } else if (inRange && now - existing.lastAward >= VISIT_INTERVAL_MS) {
          const prevLastAward = existing.lastAward;
          existing.lastAward = now;
          if (userLat != null && userLon != null) {
            visitApi.claim(base.id, userLat, userLon)
              .then(() => {
                playersApi.getMe().then(setPlayer).catch(() => {});
              })
              .catch(() => {
                existing.lastAward = prevLastAward; // restore original, don't subtract
              });
          } else {
            // No GPS available — retry on next tick
            existing.lastAward = prevLastAward;
          }
        }
      }
    }; // end for

    }; // end tick

    tick(); // run immediately on mount
    const id = setInterval(tick, 10_000); // fallback timer for visit ticking
    return () => clearInterval(id);
  }, []);

  // Run tick immediately on every GPS update — no 10s wait for auto-actions
  useEffect(() => {
    if (userLat == null || userLon == null) return;
    // Update refs first so tick reads fresh values
    latRef.current = userLat;
    lonRef.current = userLon;
    // Small delay to let bases ref also update
    const t = setTimeout(() => {
      const p = playerRef.current;
      if (p?.is_premium && p?.ftue_completed) {
        // Re-run the full tick for premium auto-actions
        const allBases = basesRef.current;
        const now = Date.now();
        const d = new Date();
        const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const hour = d.getHours();
        const inCaptureWindow = hour >= 8 && hour < 20;

        for (const base of allBases) {
          const dist = distanceM(userLat, userLon, base.lat, base.lon);
          if (dist > CAPTURE_RADIUS_M) continue;

          const { isCapturable, isFortifiable, isVisitable } = getBaseEligibility(base, p, today, inCaptureWindow);

          if (isCapturable && ((p.capture_tokens ?? 0) > 0 || base.is_ghost)) {
            const lastTry = lastCapAttempt.current.get(base.id) ?? 0;
            if (now - lastTry > CAPTURE_COOLDOWN_MS) {
              lastCapAttempt.current.set(base.id, now);
              captureApi.start(base.id, userLat, userLon)
                .then((res) => {
                  Vibration.vibrate([0, 80, 60, 120]);
                  Alert.alert(`${base.name} captured!`, `+${res.points_awarded} pts`, [{ text: "Nice!" }]);
                  playersApi.getMe().then(setPlayer).catch(() => {});
                  basesApi.list(p.city_id ?? null, userLat, userLon)
                    .then((r) => useGameStore.getState().mergeBases(r.bases))
                    .catch(() => {});
                })
                .catch(() => {});
            }
          }

          if (isFortifiable) {
            const lastTry = lastFortifyAttempt.current.get(base.id) ?? 0;
            if (now - lastTry > CAPTURE_COOLDOWN_MS) {
              lastFortifyAttempt.current.set(base.id, now);
              captureApi.fortify(base.id, userLat, userLon)
                .then(() => {
                  basesApi.list(p.city_id ?? null, userLat, userLon)
                    .then((r) => useGameStore.getState().mergeBases(r.bases))
                    .catch(() => {});
                })
                .catch(() => {});
            }
          }

          if (isVisitable) {
            startVisit(base);
          }
        }
      }
    }, 100);
    return () => clearTimeout(t);
  }, [userLat, userLon]);

  return { triggerVisit, activeVisitIds };
}
