/**
 * Background GPS hook.
 * - Tracks foreground location and pushes to game store.
 * - Broadcasts to Supabase Realtime presence channel for squad visibility.
 * - Handles poor signal gracefully (low accuracy → use last known).
 */
import { useEffect, useRef } from "react";
import * as Location from "expo-location";
import { useGameStore } from "../store/useGameStore";
import { supabase } from "../services/supabase";

const MIN_ACCURACY_M = 200;  // accept up to 200m accuracy for map display (GPS is poor indoors)
const BROADCAST_INTERVAL_MS = 3000;

export function useLocation(cityId: string | undefined) {
  const setUserLocation = useGameStore((s) => s.setUserLocation);
  const player = useGameStore((s) => s.player);
  const team = useGameStore((s) => s.team);
  const lastBroadcast = useRef(0);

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

          // Broadcast to squad channel (throttled)
          const now = Date.now();
          if (now - lastBroadcast.current > BROADCAST_INTERVAL_MS && team?.id) {
            lastBroadcast.current = now;
            supabase.channel(`squad:${team.id}`).track({
              player_id: player?.id,
              username: player?.username,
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
  }, [team?.id, player?.id]);
}
