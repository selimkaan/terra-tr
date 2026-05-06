import React, { useEffect } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Stack, router } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import { supabase } from "../src/services/supabase";
import { useGameStore } from "../src/store/useGameStore";
import { playersApi, clearAuthCache } from "../src/services/api";

export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <View style={errStyles.container}>
      <Text style={errStyles.icon}>:(</Text>
      <Text style={errStyles.title}>Something went wrong</Text>
      <Text style={errStyles.message}>{error.message}</Text>
      <Pressable style={errStyles.button} onPress={retry}>
        <Text style={errStyles.buttonText}>Try Again</Text>
      </Pressable>
    </View>
  );
}

const errStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D", alignItems: "center", justifyContent: "center", padding: 32 },
  icon: { fontSize: 48, color: "#666", marginBottom: 16 },
  title: { color: "#FFF", fontSize: 22, fontWeight: "700", marginBottom: 8 },
  message: { color: "#888", fontSize: 14, textAlign: "center", marginBottom: 24, lineHeight: 20 },
  button: { backgroundColor: "#4CAF50", borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
  buttonText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
});

// Register background task at module scope — must happen before any component mounts.
import "../src/tasks/backgroundLocation";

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
      clearAuthCache();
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
