/**
 * Background GPS hook.
 * - Tracks foreground location and pushes to game store.
 * - Broadcasts to Supabase Realtime presence channel for squad visibility.
 * - Handles poor signal gracefully (low accuracy → use last known).
 */
import { useEffect, useRef } from "react";
import * as Location from "expo-location";
import { RealtimeChannel } from "@supabase/supabase-js";
import { useGameStore } from "../store/useGameStore";
import { supabase } from "../services/supabase";

const MIN_ACCURACY_M = 200;  // accept up to 200m accuracy for map display (GPS is poor indoors)
const BROADCAST_INTERVAL_MS = 3000;
const MIN_STORE_DIST_M = 10; // skip Zustand update if moved < 10m (reduces noise re-renders)

export function useLocation(cityId: string | undefined) {
  const setUserLocation = useGameStore((s) => s.setUserLocation);
  const setHeading = useGameStore((s) => s.setHeading);
  const player = useGameStore((s) => s.player);
  const team = useGameStore((s) => s.team);
  const lastBroadcast = useRef(0);
  const lastStored = useRef<{ lat: number; lon: number } | null>(null);
  const squadChannel = useRef<RealtimeChannel | null>(null);
  // Ref so the location callback always reads the latest player without re-subscribing
  const playerRef = useRef(player);
  useEffect(() => { playerRef.current = player; }, [player]);

  // Subscribe to squad presence channel when team changes.
  // Stored in a ref so the location callback can track without re-subscribing each call.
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

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let headingSub: Location.LocationSubscription | null = null;

    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return;

      // Compass heading subscription
      headingSub = await Location.watchHeadingAsync((h) => {
        if (h.trueHeading >= 0) setHeading(h.trueHeading);
        else if (h.magHeading >= 0) setHeading(h.magHeading);
      });

      sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          distanceInterval: 5,  // update every 5m moved
          timeInterval: 2000,
        },
        (loc) => {
          const { latitude, longitude, accuracy } = loc.coords;
          if (accuracy && accuracy > MIN_ACCURACY_M) return;  // low accuracy — skip

          // Skip store update if position barely changed (reduces re-renders from GPS noise)
          const prev = lastStored.current;
          const moved = prev
            ? Math.sqrt((latitude - prev.lat) ** 2 + (longitude - prev.lon) ** 2) * 111320
            : Infinity;
          if (moved >= MIN_STORE_DIST_M) {
            lastStored.current = { lat: latitude, lon: longitude };
            setUserLocation(latitude, longitude, accuracy ?? undefined);
          }

          // Broadcast to squad channel (throttled, only if already subscribed)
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
}
