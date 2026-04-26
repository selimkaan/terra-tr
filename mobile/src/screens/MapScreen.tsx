/**
 * MapScreen — primary game view.
 * Full Mapbox map in dev build. Fallback list view in Expo Go.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, Text, Pressable, Alert, FlatList, Platform } from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import { useGameStore } from "../store/useGameStore";
import { basesApi, captureApi, Base } from "../services/api";
import { useLocation } from "../hooks/useLocation";
import { useCaptureLoop } from "../hooks/useCaptureLoop";
import BasePanelSheet from "../components/BasePanelSheet";
import CaptureOverlay from "../components/CaptureOverlay";
import FtueOverlay from "../components/FtueOverlay";
import TutorialModal from "../components/TutorialModal";

// Mapbox only available in dev builds — lazy require so Expo Go doesn't crash
let MapboxGL: any = null;
try {
  MapboxGL = require("@rnmapbox/maps").default;
  MapboxGL.setAccessToken(Constants.expoConfig?.extra?.mapboxToken as string);
} catch {
  // Running in Expo Go — use fallback
}

const NEUTRAL_COLOR = "#555555";

export default function MapScreen() {
  const player = useGameStore((s) => s.player);
  const bases = useGameStore((s) => s.bases);
  const setBases = useGameStore((s) => s.setBases);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);
  const activeCapture = useGameStore((s) => s.activeCapture);
  const ftueStep = useGameStore((s) => s.ftueStep);

  const [selectedBase, setSelectedBase] = useState<Base | null>(null);
  const [tutorialVisible, setTutorialVisible] = useState(false);
  const hasFetchedBases = useRef(false);

  useLocation(player?.city_id ?? undefined);
  useCaptureLoop();

  const cityId = player?.city_id ?? "palo-alto-ca";

  // Fetch bases on mount using city center fallback
  useEffect(() => {
    if (hasFetchedBases.current) return;
    hasFetchedBases.current = true;
    basesApi.list(cityId, 37.4419, -122.1430)
      .then((res) => setBases(res.bases))
      .catch(() => {});
  }, []);

  const handleStartCapture = useCallback(async (base: Base) => {
    if (!userLat || !userLon) return;
    const { startCapture, updateBase } = useGameStore.getState();
    try {
      const res = await captureApi.start(base.id, userLat, userLon);
      setSelectedBase(null);
      if (res.completed) {
        // Instant capture — no overlay needed, just show result
        Alert.alert(
          "Base Captured!",
          `+${res.points_awarded} pts${res.was_stronghold ? "\nStronghold bonus!" : ""}`,
          [{ text: "Nice!" }]
        );
        // Refresh the captured base so its colour updates on the map
        basesApi.list(cityId, userLat, userLon)
          .then((r) => useGameStore.getState().setBases(r.bases))
          .catch(() => {});
      } else {
        startCapture(res as any, base.id);
      }
    } catch (e: any) {
      Alert.alert("Cannot start capture", e.message);
    }
  }, [userLat, userLon]);

  const teamBases = player?.team_id
    ? bases.filter((b) => b.team_id === player.team_id).length
    : 0;
  const ptsPerHour = teamBases * 10;

  const hudTokens = (
    <View style={styles.hud}>
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Tokens</Text>
        <Text style={[styles.hudValue, player?.is_premium && { color: "#FFD700" }]}>
          {player?.is_premium ? "∞" : `${player?.capture_tokens ?? 0}/5`}
        </Text>
      </View>
      <View style={styles.hudDivider} />
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Earning</Text>
        <Text style={styles.hudValue}>{ptsPerHour} pts/hr</Text>
      </View>
      <View style={styles.hudDivider} />
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Captured</Text>
        <Text style={styles.hudValue}>{teamBases}</Text>
      </View>
      <View style={styles.hudDivider} />
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Season</Text>
        <Text style={styles.hudValue}>{player?.season_points ?? 0} pts</Text>
      </View>
    </View>
  );

  const tutorialButton = (
    <Pressable style={styles.tutorialBtn} onPress={() => setTutorialVisible(true)} hitSlop={8}>
      <Text style={styles.tutorialBtnText}>?</Text>
    </Pressable>
  );

  const anonBanner = !player?.username && (
    <View style={styles.anonBanner}>
      <Text style={styles.anonBannerText}>Your progress isn't saved. </Text>
      <Pressable onPress={() => router.push("/login")}>
        <Text style={styles.anonBannerLink}>Create an account →</Text>
      </Pressable>
    </View>
  );

  // ── Expo Go fallback: base list ──────────────────────────────────────────
  if (!MapboxGL) {
    return (
      <View style={styles.container}>
        <Text style={styles.fallbackTitle}>Nearby Bases</Text>
        <Text style={styles.fallbackSub}>
          {userLat ? "Showing all Palo Alto bases" : "Enable location to sort by distance"}
        </Text>
        <FlatList
          data={bases}
          keyExtractor={(b) => b.id}
          contentContainerStyle={{ paddingBottom: 24 }}
          renderItem={({ item: b }) => (
            <Pressable style={styles.baseRow} onPress={() => setSelectedBase(b)}>
              <View style={[styles.dot, { backgroundColor: b.team_color ?? NEUTRAL_COLOR }]} />
              <View style={styles.baseInfo}>
                <Text style={styles.baseName}>
                  {b.name}{b.is_stronghold ? " ⭐" : ""}
                </Text>
                <Text style={styles.baseMeta}>
                  {b.team_name ?? "Neutral"} · {b.type}
                </Text>
              </View>
              {b.lock_expires_at && new Date(b.lock_expires_at) > new Date() && (
                <Text style={styles.locked}>🔒</Text>
              )}
            </Pressable>
          )}
          ListEmptyComponent={
            <Text style={styles.empty}>
              {player?.city_id ? "Loading bases..." : "No city selected"}
            </Text>
          }
        />
        {hudTokens}
        {tutorialButton}
        {selectedBase && !activeCapture && (
          <BasePanelSheet
            base={selectedBase}
            onClose={() => setSelectedBase(null)}
            onCapture={() => handleStartCapture(selectedBase)}
            playerLat={userLat}
            playerLon={userLon}
            playerTeamId={player?.team_id ?? null}
          />
        )}
        {activeCapture && <CaptureOverlay />}
        <View style={styles.devBanner}>
          <Text style={styles.devBannerText}>
            Map view requires a dev build — use the list above to test captures
          </Text>
        </View>
        <TutorialModal visible={tutorialVisible} onClose={() => setTutorialVisible(false)} />
      </View>
    );
  }

  // ── Full Mapbox map (dev build) ──────────────────────────────────────────
  const geoJsonBases = {
    type: "FeatureCollection" as const,
    features: bases.map((b) => ({
      type: "Feature" as const,
      id: b.id,
      geometry: { type: "Point" as const, coordinates: [b.lon, b.lat] },
      properties: {
        id: b.id,
        name: b.name,
        color: b.team_color ?? NEUTRAL_COLOR,
        is_stronghold: b.is_stronghold,
      },
    })),
  };

  return (
    <View style={styles.container}>
      <MapboxGL.MapView
        style={styles.map}
        styleURL="mapbox://styles/mapbox/dark-v11"
        logoEnabled={false}
        attributionEnabled={false}
      >
        <MapboxGL.Camera
          centerCoordinate={[userLon ?? -122.1430, userLat ?? 37.4419]}
          zoomLevel={14}
          animationMode="flyTo"
          animationDuration={0}
        />
        <MapboxGL.UserLocation visible animated />
        <MapboxGL.ShapeSource
          id="bases-source"
          shape={geoJsonBases}
          onPress={(e: any) => {
            const feature = e.features[0];
            if (feature) {
              const b = bases.find((x) => x.id === feature.properties?.id);
              if (b) setSelectedBase(b);
            }
          }}
        >
          <MapboxGL.CircleLayer
            id="bases-stronghold-ring"
            filter={["==", ["get", "is_stronghold"], true]}
            style={{ circleRadius: 28, circleColor: "#FFD700", circleOpacity: 0.3 }}
          />
          <MapboxGL.CircleLayer
            id="bases-fill"
            style={{
              circleRadius: 20,
              circleColor: ["get", "color"],
              circleOpacity: 0.85,
              circleStrokeWidth: 2,
              circleStrokeColor: "#FFFFFF",
              circleStrokeOpacity: 0.4,
            }}
          />
        </MapboxGL.ShapeSource>
      </MapboxGL.MapView>

      {hudTokens}
      {tutorialButton}

      {selectedBase && !activeCapture && (
        <BasePanelSheet
          base={selectedBase}
          onClose={() => setSelectedBase(null)}
          onCapture={() => handleStartCapture(selectedBase)}
          playerLat={userLat}
          playerLon={userLon}
          playerTeamId={player?.team_id ?? null}
        />
      )}
      {activeCapture && <CaptureOverlay />}
      {!player?.ftue_completed && ftueStep < 4 && (
        <FtueOverlay bases={bases} userLat={userLat} userLon={userLon} />
      )}
      {anonBanner}
      <TutorialModal visible={tutorialVisible} onClose={() => setTutorialVisible(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D", paddingTop: 56 },
  map: { flex: 1 },
  hud: {
    position: "absolute",
    top: 56,
    right: 16,
    backgroundColor: "rgba(0,0,0,0.8)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minWidth: 130,
    borderWidth: 1,
    borderColor: "#222",
  },
  hudRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 3,
  },
  hudLabel: { color: "#888", fontSize: 11, fontWeight: "500" },
  hudValue: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  hudDivider: { height: 1, backgroundColor: "#1E1E1E", marginVertical: 2 },
  tutorialBtn: {
    position: "absolute",
    bottom: 32,
    left: 16,
    backgroundColor: "rgba(0,0,0,0.7)",
    borderRadius: 20,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#333",
  },
  tutorialBtnText: { color: "#AAAAAA", fontSize: 16, fontWeight: "700" },
  fallbackTitle: { color: "#FFF", fontSize: 22, fontWeight: "800", paddingHorizontal: 20, marginBottom: 4 },
  fallbackSub: { color: "#666", fontSize: 13, paddingHorizontal: 20, marginBottom: 16 },
  baseRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#1A1A1A",
    gap: 12,
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  baseInfo: { flex: 1 },
  baseName: { color: "#FFF", fontSize: 15, fontWeight: "600" },
  baseMeta: { color: "#888", fontSize: 13, marginTop: 2 },
  locked: { fontSize: 16 },
  empty: { color: "#555", textAlign: "center", marginTop: 48, fontSize: 15 },
  devBanner: {
    backgroundColor: "#1A1A00",
    padding: 10,
    alignItems: "center",
  },
  devBannerText: { color: "#888", fontSize: 12 },
  anonBanner: {
    position: "absolute",
    bottom: 24,
    left: 16,
    right: 16,
    backgroundColor: "rgba(0,0,0,0.75)",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#333",
  },
  anonBannerText: { color: "#AAAAAA", fontSize: 13 },
  anonBannerLink: { color: "#4CAF50", fontSize: 13, fontWeight: "600" },
});
