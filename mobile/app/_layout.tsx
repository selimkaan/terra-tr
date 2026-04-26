import { useEffect } from "react";
import { Stack, router } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import { supabase } from "../src/services/supabase";
import { useGameStore } from "../src/store/useGameStore";
import { playersApi } from "../src/services/api";
import { usePushNotifications } from "../src/hooks/usePushNotifications";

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
        // No account yet — anonymous session so they can play immediately
        const { data: anonData } = await supabase.auth.signInAnonymously();
        if (anonData.session) {
          await playersApi.bootstrap("palo-alto-ca").catch(() => {});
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
