/**
 * Capture Run Planner — plan a multi-base route.
 *
 * Pick bases to hit in order. Shows total walking distance, estimated time,
 * calories, and optimal route via Mapbox Directions API.
 * Like Strava route planning but for territory capture.
 */
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  FlatList,
  ActivityIndicator,
  ScrollView,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Constants from "expo-constants";
import { Base } from "../services/api";
import { distanceM } from "../utils/geo";

const MAPBOX_TOKEN = Constants.expoConfig?.extra?.mapboxToken as string;

interface Props {
  visible: boolean;
  bases: Base[];
  playerLat: number | null;
  playerLon: number | null;
  playerId: string | null;
  playerTeamId: string | null;
  onClose: () => void;
  onStartRun: (route: [number, number][], bases: Base[]) => void; // GeoJSON coords + ordered bases
}

interface RouteInfo {
  totalDistM: number;
  totalMins: number;
  calories: number;
  routeCoords: [number, number][];
}

export default function CaptureRunPlanner({
  visible,
  bases,
  playerLat,
  playerLon,
  playerId,
  playerTeamId,
  onClose,
  onStartRun,
}: Props) {
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<Base[]>([]);
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null);
  const [loading, setLoading] = useState(false);

  // Capturable bases sorted by distance
  const capturable = React.useMemo(() => {
    if (!playerLat || !playerLon) return [];
    const today = new Date().toISOString().slice(0, 10);
    return bases
      .filter(
        (b) =>
          b.captured_by !== playerId &&
          !(playerTeamId && b.team_id === playerTeamId) &&
          b.fortified_until !== today
      )
      .map((b) => ({
        ...b,
        _dist: distanceM(playerLat, playerLon, b.lat, b.lon),
      }))
      .sort((a, b) => a._dist - b._dist)
      .slice(0, 20);
  }, [bases, playerLat, playerLon, playerId, playerTeamId]);

  const toggleBase = (base: Base) => {
    setSelected((prev) => {
      const exists = prev.find((b) => b.id === base.id);
      if (exists) return prev.filter((b) => b.id !== base.id);
      if (prev.length >= 5) {
        Alert.alert("Maximum 5 bases per run");
        return prev;
      }
      return [...prev, base];
    });
  };

  // Fetch route when selection changes
  useEffect(() => {
    if (selected.length === 0 || !playerLat || !playerLon || !MAPBOX_TOKEN) {
      setRouteInfo(null);
      return;
    }
    let cancelled = false;
    setLoading(true);

    const fetchRoute = async () => {
      const coords = [
        `${playerLon},${playerLat}`,
        ...selected.map((b) => `${b.lon},${b.lat}`),
      ].join(";");
      try {
        const url =
          `https://api.mapbox.com/directions/v5/mapbox/walking/${coords}` +
          `?geometries=geojson&overview=full&access_token=${MAPBOX_TOKEN}`;
        const res = await fetch(url);
        const data = await res.json();
        if (cancelled) return;
        if (data.routes?.[0]) {
          const route = data.routes[0];
          setRouteInfo({
            totalDistM: Math.round(route.distance),
            totalMins: Math.round(route.duration / 60),
            calories: Math.round(route.distance * 0.04),
            routeCoords: route.geometry.coordinates,
          });
        }
      } catch {
        if (!cancelled) {
          // Fallback: straight-line estimate
          let total = 0;
          let prev = { lat: playerLat!, lon: playerLon! };
          for (const b of selected) {
            total += distanceM(prev.lat, prev.lon, b.lat, b.lon);
            prev = { lat: b.lat, lon: b.lon };
          }
          setRouteInfo({
            totalDistM: Math.round(total),
            totalMins: Math.round(total / 80),
            calories: Math.round(total * 0.04),
            routeCoords: [
              [playerLon!, playerLat!],
              ...selected.map((b): [number, number] => [b.lon, b.lat]),
            ],
          });
        }
      }
      setLoading(false);
    };
    fetchRoute();
    return () => { cancelled = true; };
  }, [selected, playerLat, playerLon]);

  if (!visible) return null;

  const totalPts = selected.reduce(
    (sum, b) => sum + (b.capture_bonus_pts ?? 50) + 25,
    0
  );

  const startDisabled = loading || !routeInfo;

  return (
    <View style={styles.sheet}>
      <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={12}>
        <Text style={styles.closeText}>✕</Text>
      </Pressable>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 40) }]}
      >
        <Text style={styles.title}>Plan a Capture Run</Text>
        <Text style={styles.sub}>
          Tap up to 5 bases to plan your route. We'll calculate the best walking path.
        </Text>

        {/* Route summary */}
        {selected.length > 0 && (
          <View style={styles.routeSummary}>
            {loading ? (
              <ActivityIndicator color="#4CAF50" />
            ) : routeInfo ? (
              <View style={styles.routeStats}>
                <View style={styles.routeStat}>
                  <Text style={styles.routeStatVal}>
                    {routeInfo.totalDistM >= 1000
                      ? `${(routeInfo.totalDistM / 1000).toFixed(1)} km`
                      : `${routeInfo.totalDistM}m`}
                  </Text>
                  <Text style={styles.routeStatLabel}>distance</Text>
                </View>
                <View style={styles.routeStatDiv} />
                <View style={styles.routeStat}>
                  <Text style={styles.routeStatVal}>{routeInfo.totalMins} min</Text>
                  <Text style={styles.routeStatLabel}>walk</Text>
                </View>
                <View style={styles.routeStatDiv} />
                <View style={styles.routeStat}>
                  <Text style={styles.routeStatVal}>{routeInfo.calories}</Text>
                  <Text style={styles.routeStatLabel}>cal</Text>
                </View>
                <View style={styles.routeStatDiv} />
                <View style={styles.routeStat}>
                  <Text style={[styles.routeStatVal, { color: "#FFD700" }]}>
                    +{totalPts}
                  </Text>
                  <Text style={styles.routeStatLabel}>pts</Text>
                </View>
              </View>
            ) : null}

            {/* Selected bases in order */}
            <View style={styles.selectedList}>
              {selected.map((b, i) => (
                <View key={b.id} style={styles.selectedRow}>
                  <View style={styles.selectedNum}>
                    <Text style={styles.selectedNumText}>{i + 1}</Text>
                  </View>
                  <Text style={styles.selectedName} numberOfLines={1}>
                    {b.name}
                  </Text>
                  <Text style={styles.selectedPts}>+{(b.capture_bonus_pts ?? 50) + 25}</Text>
                </View>
              ))}
            </View>

            <Pressable
              style={[styles.startBtn, startDisabled && styles.startBtnDisabled]}
              disabled={startDisabled}
              onPress={() => {
                if (routeInfo) {
                  onStartRun(routeInfo.routeCoords as [number, number][], selected);
                  onClose();
                }
              }}
            >
              <Text style={styles.startBtnText}>Start Run</Text>
            </Pressable>
          </View>
        )}

        {/* Available bases */}
        <Text style={styles.listHeader}>
          Nearby capturable bases ({capturable.length})
        </Text>
        <FlatList
          data={capturable}
          keyExtractor={(b) => b.id}
          scrollEnabled={false}
          renderItem={({ item: b }) => {
            const isSelected = selected.some((s) => s.id === b.id);
            const idx = selected.findIndex((s) => s.id === b.id);
            return (
              <Pressable
                style={[styles.baseRow, isSelected && styles.baseRowSelected]}
                onPress={() => toggleBase(b)}
              >
                {isSelected ? (
                  <View style={styles.checkCircle}>
                    <Text style={styles.checkText}>{idx + 1}</Text>
                  </View>
                ) : (
                  <View style={styles.emptyCircle} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.baseName}>{b.name}</Text>
                  <Text style={styles.baseMeta}>
                    {Math.round((b as any)._dist)}m · +{(b.capture_bonus_pts ?? 50) + 25} pts
                  </Text>
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <Text style={styles.empty}>No capturable bases nearby</Text>
          }
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#1A1A1A",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 20,
    paddingBottom: 0,
    maxHeight: "85%",
  },
  scrollContent: {
    paddingHorizontal: 20,
  },
  closeBtn: { position: "absolute", top: 16, right: 16, zIndex: 1 },
  closeText: { color: "#666", fontSize: 18, fontWeight: "600" },
  title: { color: "#FFF", fontSize: 20, fontWeight: "800", marginBottom: 4 },
  sub: { color: "#888", fontSize: 13, marginBottom: 16, lineHeight: 18 },
  routeSummary: {
    backgroundColor: "#111",
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#4CAF5033",
  },
  routeStats: { flexDirection: "row", marginBottom: 12 },
  routeStat: { flex: 1, alignItems: "center" },
  routeStatVal: { color: "#FFF", fontSize: 16, fontWeight: "800" },
  routeStatLabel: { color: "#666", fontSize: 10, marginTop: 2 },
  routeStatDiv: { width: 1, height: 28, backgroundColor: "#333" },
  selectedList: { gap: 6, marginBottom: 12 },
  selectedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  selectedNum: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#4CAF50",
    alignItems: "center",
    justifyContent: "center",
  },
  selectedNumText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  selectedName: { flex: 1, color: "#CCC", fontSize: 14 },
  selectedPts: { color: "#FFD700", fontSize: 13, fontWeight: "700" },
  startBtn: {
    backgroundColor: "#4CAF50",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  startBtnDisabled: {
    opacity: 0.4,
  },
  startBtnText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  listHeader: {
    color: "#888",
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  baseRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#222",
    gap: 10,
  },
  baseRowSelected: {
    backgroundColor: "#0A2A0A",
    borderRadius: 8,
  },
  emptyCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "#444",
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#4CAF50",
    alignItems: "center",
    justifyContent: "center",
  },
  checkText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  baseName: { color: "#FFF", fontSize: 14, fontWeight: "600" },
  baseMeta: { color: "#888", fontSize: 12, marginTop: 2 },
  empty: { color: "#555", textAlign: "center", paddingVertical: 20 },
});
