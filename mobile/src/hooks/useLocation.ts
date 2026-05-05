/**
 * Location hook — foreground + background GPS tracking.
 *
 * Foreground: High-accuracy watchPosition (5m / 2s) for the map.
 * Background: Lower-frequency updates (20m / 60s) for visit ticking and auto-capture.
 *
 * Also broadcasts to Supabase Realtime presence channel for squad visibility.
 */
import { useEffect, useRef } from "react";
import * as Location from "expo-location";
import { AppState, AppStateStatus } from "react-native";
import { RealtimeChannel } from "@supabase/supabase-js";
import { useGameStore } from "../store/useGameStore";
import { supabase } from "../services/supabase";
import {
  BACKGROUND_LOCATION_TASK,
  BG_DISTANCE_INTERVAL_M,
  BG_TIME_INTERVAL_MS,
} from "../tasks/backgroundLocation";

const MIN_ACCURACY_M = 200;
const BROADCAST_INTERVAL_MS = 3000;
const MIN_STORE_DIST_M = 10;

export function useLocation(cityId: string | undefined) {
  const setUserLocation = useGameStore((s) => s.setUserLocation);
  const setHeading = useGameStore((s) => s.setHeading);
  const player = useGameStore((s) => s.player);
  const team = useGameStore((s) => s.team);
  const lastBroadcast = useRef(0);
  const lastStored = useRef<{ lat: number; lon: number } | null>(null);
  const squadChannel = useRef<RealtimeChannel | null>(null);
  const playerRef = useRef(player);
  const bgStarted = useRef(false);
  useEffect(() => { playerRef.current = player; }, [player]);

  // Subscribe to squad presence channel when team changes.
  useEffect(() => {
    if (!team?.id) {
      squadChannel.current = null;
      return;
    }
    const ch = supabase.channel(`squad:${team.id}`);
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") squadChannel.current = ch;
    });
    return () => {
      squadChannel.current = null;
      supabase.removeChannel(ch);
    };
  }, [team?.id]);

  // Start background location when app goes to background, stop when foreground
  useEffect(() => {
    const handleAppState = async (state: AppStateStatus) => {
      if (state === "background" && !bgStarted.current) {
        const hasStarted = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => false);
        if (!hasStarted) {
          await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: BG_DISTANCE_INTERVAL_M,
            timeInterval: BG_TIME_INTERVAL_MS,
            showsBackgroundLocationIndicator: true,
            foregroundService: {
              notificationTitle: "Terra is tracking your location",
              notificationBody: "Earning pts/hr on visited bases",
              notificationColor: "#4CAF50",
            },
          }).catch(() => {});
        }
        bgStarted.current = true;
      } else if (state === "active" && bgStarted.current) {
        // Stop background tracking when returning to foreground to avoid
        // dual GPS drain (foreground watcher + background task running simultaneously)
        bgStarted.current = false;
        Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK)
          .then((started) => { if (started) Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK); })
          .catch(() => {});
      }
    };

    const sub = AppState.addEventListener("change", handleAppState);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let headingSub: Location.LocationSubscription | null = null;

    (async () => {
      // Request foreground first (required before "always" on both platforms)
      const { status: fgStatus } = await Location.requestForegroundPermissionsAsync();
      if (fgStatus !== "granted") return;

      // Request "always" permission for background tracking.
      // On iOS this shows "Allow While Using → Change to Always" prompt.
      // On Android 10+ this shows a separate background permission dialog.
      const { status: bgStatus } = await Location.requestBackgroundPermissionsAsync();
      if (bgStatus !== "granted") {
        // Background denied — foreground-only is still functional, just no
        // passive earning or auto-actions when the screen is off.
        if (__DEV__) console.log("[Location] Background permission denied — foreground only");
      }

      // Compass heading subscription
      headingSub = await Location.watchHeadingAsync((h) => {
        if (h.trueHeading >= 0) setHeading(h.trueHeading);
        else if (h.magHeading >= 0) setHeading(h.magHeading);
      });

      // Foreground high-accuracy tracking
      sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          distanceInterval: 5,
          timeInterval: 2000,
        },
        (loc) => {
          const { latitude, longitude, accuracy } = loc.coords;
          if (accuracy && accuracy > MIN_ACCURACY_M) return;

          const prev = lastStored.current;
          const moved = prev
            ? Math.sqrt((latitude - prev.lat) ** 2 + (longitude - prev.lon) ** 2) * 111320
            : Infinity;
          if (moved >= MIN_STORE_DIST_M) {
            lastStored.current = { lat: latitude, lon: longitude };
            setUserLocation(latitude, longitude, accuracy ?? undefined);
          }

          // Broadcast to squad channel (throttled)
          const now = Date.now();
          if (now - lastBroadcast.current > BROADCAST_INTERVAL_MS && squadChannel.current) {
            lastBroadcast.current = now;
            squadChannel.current.track({
              player_id: playerRef.current?.id,
              username: playerRef.current?.username,
              lat: latitude,
              lon: longitude,
            });
          }
        }
      );
    })();

    return () => {
      sub?.remove();
      headingSub?.remove();
    };
  }, [player?.id]);

  // Cleanup background tracking on unmount (player logged out)
  useEffect(() => {
    return () => {
      Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK)
        .then((started) => {
          if (started) Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
        })
        .catch(() => {});
    };
  }, []);
}
