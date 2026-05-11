/**
 * Registers the device for Expo push notifications and saves the token to the backend.
 * Also handles notification tap responses for deep navigation.
 * Call this once after the player is authenticated.
 * No-ops on simulator (Expo push requires a physical device).
 */
import { useEffect } from "react";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { router } from "expo-router";

let Device: { isDevice: boolean } | null = null;
try {
  Device = require("expo-device");
} catch {
  // Native module not yet linked — requires a dev build rebuild
}
import { playersApi } from "../services/api";
import { useGameStore } from "../store/useGameStore";

// Configure how notifications appear when the app is in the foreground.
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
    if (!Device?.isDevice) return;

    (async () => {
      const { status: existing } = await Notifications.getPermissionsAsync();
      let finalStatus = existing;

      if (existing !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== "granted") return;

      // projectId is REQUIRED in Expo SDK 54+ for getExpoPushTokenAsync.
      // Without it, the call throws on standalone builds.
      const projectId = Constants.expoConfig?.extra?.eas?.projectId;
      const tokenData = await Notifications.getExpoPushTokenAsync({
        projectId: projectId ?? undefined,
      });
      const token = tokenData.data;

      await playersApi.savePushToken(token).catch(() => {});

      // Android: create notification channel for high-priority alerts
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("game-alerts", {
          name: "Game Alerts",
          importance: Notifications.AndroidImportance.HIGH,
          sound: "default",
          vibrationPattern: [0, 80, 60, 120],
        });
        await Notifications.setNotificationChannelAsync("morning-summary", {
          name: "Morning Summary",
          importance: Notifications.AndroidImportance.DEFAULT,
          sound: "default",
        });
      }
    })();
  }, [player?.id]);

  // Handle notification tap — navigate to the relevant screen
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data as Record<string, unknown>;
        if (data?.base_name || data?.base_id) {
          // Base-related notification — navigate to map (home tab)
          router.replace("/");
        }
      }
    );
    return () => subscription.remove();
  }, []);
}
