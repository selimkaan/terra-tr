/**
 * Registers the device for Expo push notifications and saves the token to the backend.
 * Call this once after the player is authenticated.
 * No-ops on simulator (Expo push requires a physical device).
 */
import { useEffect } from "react";
import * as Notifications from "expo-notifications";

let Device: { isDevice: boolean } | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  Device = require("expo-device");
} catch {
  // Native module not yet linked — requires a dev build rebuild
}
import { playersApi } from "../services/api";
import { useGameStore } from "../store/useGameStore";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export function usePushToken() {
  const player = useGameStore((s) => s.player);

  useEffect(() => {
    if (!player?.id) return;
    if (!Device?.isDevice) return; // simulator or native module not linked

    (async () => {
      const { status: existing } = await Notifications.getPermissionsAsync();
      let finalStatus = existing;

      if (existing !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== "granted") return;

      const tokenData = await Notifications.getExpoPushTokenAsync();
      const token = tokenData.data;

      await playersApi.savePushToken(token).catch(() => {});
    })();
  }, [player?.id]);
}
