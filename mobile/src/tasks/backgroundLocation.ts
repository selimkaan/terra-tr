/**
 * Background location task — runs when the app is in the background.
 *
 * This is critical for a walking game:
 *   - Visit ticking continues earning pts/hr while phone is in pocket
 *   - Defender sprint alerts work even if the player backgrounded the app
 *   - Auto-capture/fortify (premium) fires without the screen being on
 *
 * Architecture:
 *   - Task is defined at module scope (before any component mounts) per Expo requirement
 *   - useLocation.ts starts the background updates after requesting "always" permission
 *   - The task handler writes to Zustand store (which useAutoCapture already watches)
 *   - Squad broadcast is throttled to avoid burning battery on BLE/network
 */
import * as TaskManager from "expo-task-manager";
import * as Location from "expo-location";
import { useGameStore } from "../store/useGameStore";

export const BACKGROUND_LOCATION_TASK = "terra-background-location";

// Min distance moved before the OS delivers an update (meters).
// 20m is a good balance: captures need 30m proximity, so 20m gives us a
// heads-up that we're approaching a base without draining battery on 5m updates.
export const BG_DISTANCE_INTERVAL_M = 20;

// How often background updates arrive if the player is stationary (ms).
// 60s keeps the visit timer accurate to ±1 min without excessive wake-ups.
export const BG_TIME_INTERVAL_MS = 60_000;

TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }: TaskManager.TaskManagerTaskBody<unknown>) => {
  if (error) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  if (!locations || locations.length === 0) return;

  // Use the most recent location in the batch
  const loc = locations[locations.length - 1];
  const { latitude, longitude, accuracy } = loc.coords;

  // Skip very inaccurate readings (>200m is noise)
  if (accuracy && accuracy > 200) return;

  // Push to Zustand — useAutoCapture's interval tick reads from here
  useGameStore.getState().setUserLocation(latitude, longitude, accuracy ?? undefined);
});
