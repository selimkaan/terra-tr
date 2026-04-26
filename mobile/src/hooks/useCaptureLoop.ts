/**
 * Capture loop hook.
 * Sends heartbeats every 5s during an active capture session.
 * Reads accelerometer to determine if player is walking.
 */
import { useEffect, useRef } from "react";
import { Accelerometer } from "expo-sensors";
import { useGameStore } from "../store/useGameStore";
import { captureApi } from "../services/api";

const HEARTBEAT_INTERVAL_MS = 5000;
const MOTION_THRESHOLD = 0.12;  // accelerometer delta magnitude above which = moving

export function useCaptureLoop() {
  const activeCapture = useGameStore((s) => s.activeCapture);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);
  const updateCaptureProgress = useGameStore((s) => s.updateCaptureProgress);
  const endCapture = useGameStore((s) => s.endCapture);

  const isMovingRef = useRef(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Accelerometer subscription
  useEffect(() => {
    if (!activeCapture) return;

    Accelerometer.setUpdateInterval(200);
    let lastMag = 0;
    const sub = Accelerometer.addListener(({ x, y, z }) => {
      const mag = Math.sqrt(x * x + y * y + z * z);
      const delta = Math.abs(mag - lastMag);
      lastMag = mag;
      isMovingRef.current = delta > MOTION_THRESHOLD;
    });

    return () => sub.remove();
  }, [!!activeCapture]);

  // Heartbeat loop
  useEffect(() => {
    if (!activeCapture || userLat === null || userLon === null) return;

    const sendHeartbeat = async () => {
      try {
        const res = await captureApi.heartbeat(
          activeCapture.sessionId,
          userLat,
          userLon,
          isMovingRef.current
        );
        updateCaptureProgress(res.cumulative_walk_secs, res.status);
      } catch (err) {
        // Network error during capture — keep going, server will expire if gap > 10s
        console.warn("Heartbeat failed:", err);
      }
    };

    intervalRef.current = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [activeCapture?.sessionId, userLat, userLon]);
}
