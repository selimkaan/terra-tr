/**
 * Walk tracker — Strava-like session tracking.
 *
 * Tracks: GPS breadcrumb trail, distance, time, pace, bases captured/fortified.
 * Accumulates while the app is in foreground.
 * Exposes trail coordinates for map rendering and session summary.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useGameStore } from "../store/useGameStore";
import { distanceM } from "../utils/geo";

export interface WalkSession {
  distanceM: number;
  durationSecs: number;
  avgPaceMinKm: number;
  captureCount: number;
  fortifyCount: number;
  ptsEarned: number;
  startedAt: number;
  trail: [number, number][]; // [lon, lat] pairs for GeoJSON
}

// Min distance between trail points (meters) — prevents clutter from GPS jitter
const TRAIL_MIN_GAP_M = 8;

export function useWalkTracker() {
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);

  const prevLat = useRef<number | null>(null);
  const prevLon = useRef<number | null>(null);
  const totalDist = useRef(0);
  const startTime = useRef(Date.now());
  const captureCount = useRef(0);
  const fortifyCount = useRef(0);
  const ptsEarned = useRef(0);
  const trailRef = useRef<[number, number][]>([]);
  const lastTrailLat = useRef<number | null>(null);
  const lastTrailLon = useRef<number | null>(null);

  // State version of trail for React rendering — updated every 5 points to avoid excess re-renders
  const [trail, setTrail] = useState<[number, number][]>([]);
  const trailUpdateCounter = useRef(0);

  // Reactive live distance — updated alongside the ref so consumers re-render
  const [liveDistM, setLiveDistM] = useState(0);

  useEffect(() => {
    if (userLat == null || userLon == null) return;

    // Accumulate distance
    if (prevLat.current != null && prevLon.current != null) {
      const d = distanceM(prevLat.current, prevLon.current, userLat, userLon);
      if (d >= 2 && d <= 500) {
        totalDist.current += d;
        setLiveDistM(Math.round(totalDist.current));
      }
    }
    prevLat.current = userLat;
    prevLon.current = userLon;

    // Add to trail breadcrumb (only if moved enough from last trail point)
    if (lastTrailLat.current == null || lastTrailLon.current == null) {
      trailRef.current.push([userLon, userLat]);
      lastTrailLat.current = userLat;
      lastTrailLon.current = userLon;
      setTrail([...trailRef.current]);
    } else {
      const gap = distanceM(lastTrailLat.current, lastTrailLon.current, userLat, userLon);
      if (gap >= TRAIL_MIN_GAP_M) {
        trailRef.current.push([userLon, userLat]);
        lastTrailLat.current = userLat;
        lastTrailLon.current = userLon;
        trailUpdateCounter.current += 1;
        // Batch trail state updates — every 5 new points
        if (trailUpdateCounter.current % 5 === 0) {
          setTrail([...trailRef.current]);
        }
      }
    }
  }, [userLat, userLon]);

  const recordCapture = useCallback((pts: number) => {
    captureCount.current += 1;
    ptsEarned.current += pts;
  }, []);

  const recordFortify = useCallback((pts: number) => {
    fortifyCount.current += 1;
    ptsEarned.current += pts;
  }, []);

  const getSession = useCallback((): WalkSession => {
    const durationSecs = Math.round((Date.now() - startTime.current) / 1000);
    const distKm = totalDist.current / 1000;
    const durationMin = durationSecs / 60;
    const avgPace = distKm > 0.01 ? durationMin / distKm : 0;

    return {
      distanceM: Math.round(totalDist.current),
      durationSecs,
      avgPaceMinKm: Math.round(avgPace * 10) / 10,
      captureCount: captureCount.current,
      fortifyCount: fortifyCount.current,
      ptsEarned: ptsEarned.current,
      startedAt: startTime.current,
      trail: [...trailRef.current],
    };
  }, []);

  const resetSession = useCallback(() => {
    totalDist.current = 0;
    startTime.current = Date.now();
    captureCount.current = 0;
    fortifyCount.current = 0;
    ptsEarned.current = 0;
    prevLat.current = null;
    prevLon.current = null;
    trailRef.current = [];
    lastTrailLat.current = null;
    lastTrailLon.current = null;
    trailUpdateCounter.current = 0;
    setTrail([]);
    setLiveDistM(0);
  }, []);

  // Live duration — recalculated on demand (not reactive, only used in getSession)
  const liveDurationSecs = Math.round((Date.now() - startTime.current) / 1000);

  return {
    getSession,
    resetSession,
    recordCapture,
    recordFortify,
    trail,           // for map rendering
    liveDistM,       // for live stats bar
    liveDurationSecs,
  };
}
