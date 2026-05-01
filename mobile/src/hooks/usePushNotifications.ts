/**
 * Register for push notifications and send token to backend.
 * Called once after authentication.
 */
import { useEffect } from "react";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { playersApi } from "../services/api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export function usePushNotifications(playerId: string | undefined) {
  useEffect(() => {
    if (!playerId) return;

    (async () => {
      const { status: existing } = await Notifications.getPermissionsAsync();
      let finalStatus = existing;

      if (existing !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== "granted") return;

      const token = (await Notifications.getExpoPushTokenAsync()).data;

      try {
        await fetch(`${process.env.EXPO_PUBLIC_API_URL}/v1/players/me/push-token?token=${encodeURIComponent(token)}`, {
          method: "POST",
        });
      } catch (e) {
        console.warn("Failed to register push token:", e);
      }

      if (Platform.OS === "android") {
        Notifications.setNotificationChannelAsync("default", {
          name: "default",
          importance: Notifications.AndroidImportance.MAX,
        });
      }
    })();
  }, [playerId]);
}
