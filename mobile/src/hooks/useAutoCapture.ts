/**
 * Auto-capture / visit hook.
 *
 * AUTO-CAPTURE (premium only):
 *   Fires POST /capture/start when entering 30m of a capturable base. No tap.
 *
 * AUTO-VISIT (premium only):
 *   Automatically starts the visit clock on range entry for blocked bases.
 *
 * VISIT TICKING (all players):
 *   Once a visit is registered — either automatically (premium) or via
 *   triggerVisit() (free, manual tap) — awards 1 pt every hour while the
 *   same team/player holds the base. Ownership change expels all visitors.
 *
 * Returns:
 *   triggerVisit(base) — call when a free player taps "Visit"
 *   activeVisitIds     — set of baseIds currently being visited (for UI)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Vibration } from "react-native";
import { captureApi, visitApi, playersApi, basesApi, Base, Player } from "../services/api";
import { distanceM } from "../utils/geo";
import { useGameStore } from "../store/useGameStore";

const CAPTURE_RADIUS_M    = 30;
const CAPTURE_COOLDOWN_MS = 15_000;
const VISIT_INTERVAL_MS   = 60 * 60 * 1000; // 1 pt per hour

interface VisitEntry {
  enteredAt:  number;
  lastAward:  number;
  capturedBy: string | null;
  teamId:     string | null;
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
  useEffect(() => { playerRef.current = player; }, [player]);
  useEffect(() => { basesRef.current  = bases;  }, [bases]);

  const lastCapAttempt = useRef<Map<string, number>>(new Map());
  const visitState     = useRef<Map<string, VisitEntry>>(new Map());
  const [activeVisitIds, setActiveVisitIds] = useState<Set<string>>(new Set());

  const startVisit = useCallback((base: Base) => {
    if (visitState.current.has(base.id)) return;
    const now = Date.now();
    visitState.current.set(base.id, {
      enteredAt:  now,
      lastAward:  now,
      capturedBy: base.captured_by,
      teamId:     base.team_id,
    });
    setActiveVisitIds((prev) => new Set([...prev, base.id]));
  }, []);

  // Manual trigger for free players — called from BasePanelSheet "Visit" button
  const triggerVisit = useCallback((base: Base) => {
    startVisit(base);
  }, [startVisit]);

  useEffect(() => {
    const p        = playerRef.current;
    const allBases = basesRef.current;

    if (!p?.ftue_completed || userLat == null || userLon == null) return;

    const now   = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const hour  = new Date().getHours();
    const inCaptureWindow = hour >= 8 && hour < 20;

    for (const base of allBases) {
      const dist    = distanceM(userLat, userLon, base.lat, base.lon);
      const inRange = dist <= CAPTURE_RADIUS_M;

      const isCapturable = (
        inCaptureWindow &&
        base.captured_by !== p.id &&
        !(p.team_id && base.team_id === p.team_id) &&
        !(base.captured_at && base.captured_at.slice(0, 10) === today) &&
        base.fortified_until !== today
      );

      const isVisitable = (
        (p.team_id && base.team_id === p.team_id) ||
        base.fortified_until === today ||
        (base.captured_at && base.captured_at.slice(0, 10) === today)
      );

      // ── AUTO-CAPTURE (premium only) ────────────────────────────────────────
      if (p.is_premium && inRange && isCapturable) {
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
              basesApi.list(p.city_id, userLat, userLon)
                .then((r) => useGameStore.getState().setBases(r.bases))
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
        } else if (now - existing.lastAward >= VISIT_INTERVAL_MS) {
          existing.lastAward = now;
          visitApi.claim(base.id, userLat, userLon)
            .then(() => {
              playersApi.getMe().then(setPlayer).catch(() => {});
            })
            .catch(() => {
              existing.lastAward = existing.lastAward - VISIT_INTERVAL_MS;
            });
        }
      }
    }
  }, [userLat, userLon]);

  return { triggerVisit, activeVisitIds };
}
