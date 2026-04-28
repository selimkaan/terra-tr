/**
 * Auto-capture / auto-visit hook for premium players.
 *
 * Auto-capture: fires POST /capture/start automatically when the player
 *   enters the 30m radius of a capturable base. No tap required.
 *
 * Auto-visit: tracks dwell time inside a held base's radius and fires
 *   POST /visit/claim after 5 continuous minutes. No tap required.
 *
 * Both features are no-ops for free players and during FTUE.
 */
import { useEffect, useRef } from "react";
import { Alert, Vibration } from "react-native";
import { captureApi, visitApi, playersApi, basesApi, Base, Player } from "../services/api";
import { distanceM } from "../utils/geo";
import { useGameStore } from "../store/useGameStore";

const CAPTURE_RADIUS_M = 30;
const VISIT_DWELL_MS   = 5 * 60 * 1000; // 5 minutes
const CAPTURE_COOLDOWN_MS = 15_000;      // min gap between auto-capture attempts per base

export function useAutoCapture() {
  const player  = useGameStore((s) => s.player);
  const bases   = useGameStore((s) => s.bases);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);
  const setPlayer = useGameStore((s) => s.setPlayer);

  // Refs so the GPS effect always reads latest values without re-subscribing
  const playerRef = useRef<Player | null>(player);
  const basesRef  = useRef<Base[]>(bases);
  useEffect(() => { playerRef.current = player; }, [player]);
  useEffect(() => { basesRef.current  = bases;  }, [bases]);

  // Per-base state — persists across GPS ticks, resets on app restart
  const lastAttempt  = useRef<Map<string, number>>(new Map()); // baseId → timestamp of last auto-capture attempt
  const dwellStart   = useRef<Map<string, number>>(new Map()); // baseId → timestamp when player entered radius
  const visitedToday = useRef<Set<string>>(new Set());         // baseIds claimed this session

  useEffect(() => {
    const p = playerRef.current;
    const allBases = basesRef.current;

    // Only active for premium players who have completed FTUE
    if (!p?.is_premium || !p.ftue_completed || userLat == null || userLon == null) return;

    const now   = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    const hour  = new Date().getHours();
    const inCaptureWindow = hour >= 8 && hour < 20;

    for (const base of allBases) {
      const dist    = distanceM(userLat, userLon, base.lat, base.lon);
      const inRange = dist <= CAPTURE_RADIUS_M;

      // ── AUTO-CAPTURE ──────────────────────────────────────────────────────
      if (inRange && inCaptureWindow) {
        const capturable = (
          base.captured_by !== p.id &&
          !(p.team_id && base.team_id === p.team_id) &&
          !(base.captured_at && base.captured_at.slice(0, 10) === today) &&
          base.fortified_until !== today
        );
        if (capturable) {
          const lastTry = lastAttempt.current.get(base.id) ?? 0;
          if (now - lastTry > CAPTURE_COOLDOWN_MS) {
            lastAttempt.current.set(base.id, now);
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
              .catch(() => {
                // Backend is the authority — silently drop rejections (window,
                // token, ownership, fortification). The cooldown prevents spam.
              });
          }
        }
      }

      // ── AUTO-VISIT ────────────────────────────────────────────────────────
      const isOwnBase = (
        (p.team_id  && base.team_id    === p.team_id) ||
        (!p.team_id && base.captured_by === p.id)
      );

      if (inRange && isOwnBase && !visitedToday.current.has(base.id)) {
        if (!dwellStart.current.has(base.id)) {
          // Just entered the radius — start the dwell clock
          dwellStart.current.set(base.id, now);
        } else {
          const dwell = now - dwellStart.current.get(base.id)!;
          if (dwell >= VISIT_DWELL_MS) {
            // Mark immediately so parallel GPS ticks don't double-fire
            visitedToday.current.add(base.id);
            visitApi.claim(base.id, userLat, userLon)
              .then((res) => {
                if (res.points_awarded > 0) {
                  Vibration.vibrate(200);
                  Alert.alert(
                    "Visit bonus!",
                    `${base.name} +${res.points_awarded} pts`,
                    [{ text: "OK" }],
                  );
                  playersApi.getMe().then(setPlayer).catch(() => {});
                }
              })
              .catch(() => {
                // Allow retry if the claim failed (e.g. daily cap already hit)
                visitedToday.current.delete(base.id);
              });
          }
        }
      } else if (!inRange) {
        // Left the radius — reset dwell clock so it restarts if they come back
        dwellStart.current.delete(base.id);
      }
    }
  }, [userLat, userLon]);
}
