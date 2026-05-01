import { useEffect } from "react";
import { Stack, router } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import { supabase } from "../src/services/supabase";
import { useGameStore } from "../src/store/useGameStore";
import { playersApi } from "../src/services/api";
import { usePushNotifications } from "../src/hooks/usePushNotifications";

const FALLBACK_CITY = "palo-alto-ca";

async function detectCityId(): Promise<string> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") return FALLBACK_CITY;
    const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    const result = await playersApi.nearestCity(loc.coords.latitude, loc.coords.longitude);
    return result.city_id;
  } catch {
    return FALLBACK_CITY;
  }
}

export default function RootLayout() {
  const setPlayer = useGameStore((s) => s.setPlayer);
  const player = useGameStore((s) => s.player);
  usePushNotifications(player?.id);

  useEffect(() => {
    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        // Returning user — load their saved player
        playersApi.getMe().then(setPlayer).catch(() => {});
      } else {
        // No account yet — detect city then bootstrap anonymously
        const { data: anonData } = await supabase.auth.signInAnonymously();
        if (anonData.session) {
          const cityId = await detectCityId();
          await playersApi.bootstrap(cityId).catch(() => {});
          playersApi.getMe().then(setPlayer).catch(() => {});
        }
      }
    };

    init();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        playersApi.getMe().then(setPlayer).catch(() => {});
      } else {
        setPlayer(null);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false }} />
    </GestureHandlerRootView>
  );
}
