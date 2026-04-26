/**
 * Capture loop hook.
 * Sends heartbeats every 5s during an active capture session.
 * Reads accelerometer to determine if player is walking.
 *
 * IMPORTANT: lat/lon are stored in refs so the heartbeat interval is
 * created once per session and never reset by GPS updates.
 */
import { useEffect, useRef } from "react";
import { Accelerometer } from "expo-sensors";
import { useGameStore } from "../store/useGameStore";
import { captureApi } from "../services/api";

const HEARTBEAT_INTERVAL_MS = 5000;
const MOTION_THRESHOLD = 0.12;

export function useCaptureLoop() {
  const activeCapture = useGameStore((s) => s.activeCapture);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);
  const updateCaptureProgress = useGameStore((s) => s.updateCaptureProgress);
  const setIsMoving = useGameStore((s) => s.setIsMoving);

  // Keep refs fresh so the interval closure always reads current values
  const isMovingRef = useRef(false);
  const latRef = useRef(userLat);
  const lonRef = useRef(userLon);

  useEffect(() => { latRef.current = userLat; }, [userLat]);
  useEffect(() => { lonRef.current = userLon; }, [userLon]);

  // Accelerometer — runs whenever a capture is active
  useEffect(() => {
    if (!activeCapture) return;

    Accelerometer.setUpdateInterval(200);
    let lastMag = 0;
    const sub = Accelerometer.addListener(({ x, y, z }) => {
      const mag = Math.sqrt(x * x + y * y + z * z);
      const delta = Math.abs(mag - lastMag);
      lastMag = mag;
      const moving = delta > MOTION_THRESHOLD;
      isMovingRef.current = moving;
      setIsMoving(moving);
    });

    return () => sub.remove();
  }, [!!activeCapture]);

  // Heartbeat loop — only recreated when the session ID changes, not on GPS updates
  useEffect(() => {
    if (!activeCapture) return;

    const sendHeartbeat = async () => {
      if (latRef.current === null || lonRef.current === null) return;
      try {
        const res = await captureApi.heartbeat(
          activeCapture.sessionId,
          latRef.current,
          lonRef.current,
          isMovingRef.current
        );
        updateCaptureProgress(res.cumulative_walk_secs, res.status);
      } catch (err) {
        console.warn("Heartbeat failed:", err);
      }
    };

    // Fire once immediately so we don't wait 5s for first update
    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [activeCapture?.sessionId]);
}
