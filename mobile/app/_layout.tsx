import React, { useEffect, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { Stack, router } from "expo-router";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import { supabase } from "../src/services/supabase";
import { useGameStore } from "../src/store/useGameStore";
import { playersApi, clearAuthCache } from "../src/services/api";
import Constants from "expo-constants";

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


const FALLBACK_CITY: string =
  (Constants.expoConfig?.extra?.defaultCityId as string | undefined) ?? "palo-alto-ca";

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

type InitPhase = "splash" | "permission" | "loading" | "ready";

export default function RootLayout() {
  const setPlayer = useGameStore((s) => s.setPlayer);
  const [phase, setPhase] = useState<InitPhase>("splash");

  // Splash phase — show branding for 1.5s then check permission
  useEffect(() => {
    const timer = setTimeout(async () => {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status === "granted") {
        // Already granted — skip permission screen
        setPhase("loading");
      } else {
        setPhase("permission");
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  // Loading phase — run init
  useEffect(() => {
    if (phase !== "loading") return;

    const init = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          playersApi.getMe().then(setPlayer).catch(() => {});
        } else {
          const { data: anonData } = await supabase.auth.signInAnonymously();
          if (anonData.session) {
            const cityId = await detectCityId();
            await playersApi.bootstrap(cityId).catch(() => {});
            playersApi.getMe().then(setPlayer).catch(() => {});
          }
        }
      } catch (e) {
        console.error("App init failed:", e);
      }
      setPhase("ready");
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
  }, [phase]);

  const handlePermissionGrant = async () => {
    await detectCityId(); // This triggers the OS permission dialog
    setPhase("loading");
  };

  const handlePermissionSkip = () => {
    setPhase("loading");
  };

  // ── Splash screen ────────────────────────────────────────────────────────
  if (phase === "splash") {
    return (
      <View style={splashStyles.container}>
        <StatusBar style="light" />
        <Text style={splashStyles.logo}>TERRA</Text>
        <Text style={splashStyles.tagline}>Capture. Hold. Dominate.</Text>
      </View>
    );
  }

  // ── Permission explanation screen ────────────────────────────────────────
  if (phase === "permission") {
    return (
      <View style={permStyles.container}>
        <StatusBar style="light" />
        <Text style={permStyles.icon}>📍</Text>
        <Text style={permStyles.title}>Location Access</Text>
        <Text style={permStyles.body}>
          Terra uses your location to show bases near you on the map and verify
          you're physically present when capturing territory.
        </Text>
        <Text style={permStyles.detail}>
          Your location is only used while the app is open. We never track your
          movement history or share your position with other players.
        </Text>
        <Pressable style={permStyles.allowBtn} onPress={handlePermissionGrant}>
          <Text style={permStyles.allowText}>Enable Location</Text>
        </Pressable>
        <Pressable style={permStyles.skipBtn} onPress={handlePermissionSkip}>
          <Text style={permStyles.skipText}>Skip for now</Text>
        </Pressable>
      </View>
    );
  }

  // ── Loading screen ───────────────────────────────────────────────────────
  if (phase === "loading") {
    return (
      <View style={splashStyles.container}>
        <StatusBar style="light" />
        <Text style={splashStyles.logo}>TERRA</Text>
        <ActivityIndicator color="#00E676" size="large" style={{ marginTop: 24 }} />
      </View>
    );
  }

  // ── Ready — show the app ────────────────────────────────────────────────
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false }} />
    </GestureHandlerRootView>
  );
}

const splashStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0D0D0D",
    alignItems: "center",
    justifyContent: "center",
  },
  logo: {
    color: "#FFFFFF",
    fontSize: 56,
    fontWeight: "900",
    letterSpacing: 10,
  },
  tagline: {
    color: "#555",
    fontSize: 14,
    letterSpacing: 2,
    marginTop: 8,
  },
});

const permStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0D0D0D",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  icon: { fontSize: 48, marginBottom: 16 },
  title: {
    color: "#FFFFFF",
    fontSize: 24,
    fontWeight: "800",
    marginBottom: 12,
  },
  body: {
    color: "#CCCCCC",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 12,
  },
  detail: {
    color: "#777",
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
    marginBottom: 32,
  },
  allowBtn: {
    backgroundColor: "#00E676",
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 48,
    marginBottom: 12,
  },
  allowText: {
    color: "#000",
    fontSize: 17,
    fontWeight: "700",
  },
  skipBtn: {
    paddingVertical: 12,
  },
  skipText: {
    color: "#666",
    fontSize: 14,
  },
});
