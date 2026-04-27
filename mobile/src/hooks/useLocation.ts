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

export function useLocation(cityId: string | undefined) {
  const setUserLocation = useGameStore((s) => s.setUserLocation);
  const player = useGameStore((s) => s.player);
  const team = useGameStore((s) => s.team);
  const lastBroadcast = useRef(0);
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

    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return;

      sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          distanceInterval: 5,  // update every 5m moved
          timeInterval: 2000,
        },
        (loc) => {
          const { latitude, longitude, accuracy } = loc.coords;
          if (accuracy && accuracy > MIN_ACCURACY_M) return;  // low accuracy — skip

          setUserLocation(latitude, longitude);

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
    };
  }, [player?.id]);
}
