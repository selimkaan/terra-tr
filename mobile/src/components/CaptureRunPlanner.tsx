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
  Modal,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Constants from "expo-constants";
import { Base } from "../services/api";
import { distanceM } from "../utils/geo";
import * as C from "../theme/colors";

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
  const [optimized, setOptimized] = useState(true);  // optimize route order by default
  const [optimizedOrder, setOptimizedOrder] = useState<Base[]>([]);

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

  // Fetch route — uses Optimization API when optimized=true (finds shortest walking order)
  useEffect(() => {
    if (selected.length === 0 || !playerLat || !playerLon || !MAPBOX_TOKEN) {
      setRouteInfo(null);
      setOptimizedOrder([]);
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
        if (optimized && selected.length >= 2) {
          // Optimization API — finds best waypoint order
          const url =
            `https://api.mapbox.com/optimized-trips/v1/mapbox/walking/${coords}` +
            `?roundtrip=false&source=first&geometries=geojson&overview=full` +
            `&access_token=${MAPBOX_TOKEN}`;
          const res = await fetch(url);
          const data = await res.json();
          if (cancelled) return;
          if (data.code === "Ok" && data.trips?.[0]) {
            const trip = data.trips[0];
            // Reorder selected bases by optimized waypoint order
            // waypoints[0] is the player position (source), rest are bases
            const waypointOrder = data.waypoints
              .slice(1)  // skip player position
              .sort((a: any, b: any) => a.waypoint_index - b.waypoint_index)
              .map((_: any, i: number) => {
                // Find which original base maps to this optimized position
                const wp = data.waypoints.find((w: any) => w.waypoint_index === i + 1);
                return wp ? selected[data.waypoints.indexOf(wp) - 1] : selected[i];
              });
            // Simpler: just sort by the trips_index
            const reordered = data.waypoints
              .filter((_: any, i: number) => i > 0)
              .sort((a: any, b: any) => a.trips_index - b.trips_index)
              .map((wp: any) => {
                const origIdx = data.waypoints.indexOf(wp) - 1;
                return selected[origIdx];
              })
              .filter(Boolean);
            setOptimizedOrder(reordered.length === selected.length ? reordered : selected);
            setRouteInfo({
              totalDistM: Math.round(trip.distance),
              totalMins: Math.round(trip.duration / 60),
              calories: Math.round(trip.distance * 0.04),
              routeCoords: trip.geometry.coordinates,
            });
          } else {
            // Optimization API failed — fall back to Directions API
            throw new Error("Optimization unavailable");
          }
        } else {
          // Directions API — keeps user's chosen order
          const url =
            `https://api.mapbox.com/directions/v5/mapbox/walking/${coords}` +
            `?geometries=geojson&overview=full&access_token=${MAPBOX_TOKEN}`;
          const res = await fetch(url);
          const data = await res.json();
          if (cancelled) return;
          if (data.routes?.[0]) {
            const route = data.routes[0];
            setOptimizedOrder(selected);
            setRouteInfo({
              totalDistM: Math.round(route.distance),
              totalMins: Math.round(route.duration / 60),
              calories: Math.round(route.distance * 0.04),
              routeCoords: route.geometry.coordinates,
            });
          }
        }
      } catch {
        if (!cancelled) {
          let total = 0;
          let prev = { lat: playerLat!, lon: playerLon! };
          for (const b of selected) {
            total += distanceM(prev.lat, prev.lon, b.lat, b.lon);
            prev = { lat: b.lat, lon: b.lon };
          }
          setOptimizedOrder(selected);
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
  }, [selected, playerLat, playerLon, optimized]);

  const totalPts = selected.reduce((sum, b) => {
    const base = (b.capture_bonus_pts ?? 50) + 25 + (b.is_stronghold ? 20 : 0);
    const mult = b.is_koth ? 2 : b.is_lucky ? 3 : 1;
    return sum + base * mult + (b.bounty_bonus ?? 0);
  }, 0);

  const startDisabled = loading || !routeInfo;

  if (!visible) return null;

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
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
          Tap up to 5 bases. We'll find the shortest walking route.
        </Text>

        {/* Optimize toggle */}
        {selected.length >= 2 && (
          <Pressable
            style={[styles.optimizeToggle, optimized && styles.optimizeToggleActive]}
            onPress={() => setOptimized((v) => !v)}
          >
            <Text style={[styles.optimizeText, optimized && styles.optimizeTextActive]}>
              {optimized ? "Route optimized — shortest path" : "Tap to optimize route order"}
            </Text>
          </Pressable>
        )}

        {/* Route summary */}
        {selected.length > 0 && (
          <View style={styles.routeSummary}>
            {loading ? (
              <ActivityIndicator color={C.BRAND_GREEN} />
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
                  <Text style={[styles.routeStatVal, { color: C.GOLD }]}>
                    +{totalPts}
                  </Text>
                  <Text style={styles.routeStatLabel}>pts</Text>
                </View>
              </View>
            ) : null}

            {/* Selected bases in optimized order */}
            <View style={styles.selectedList}>
              {(optimized && optimizedOrder.length > 0 ? optimizedOrder : selected).map((b, i) => (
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
                  const orderedBases = optimized && optimizedOrder.length > 0 ? optimizedOrder : selected;
                  onStartRun(routeInfo.routeCoords as [number, number][], orderedBases);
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
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  sheet: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: C.BG_ELEVATED,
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
  closeText: { color: C.TEXT_TERTIARY, fontSize: 18, fontWeight: "600" },
  title: { color: C.TEXT_PRIMARY, fontSize: 20, fontWeight: "800", marginBottom: 4 },
  sub: { color: C.TEXT_SECONDARY, fontSize: 13, marginBottom: 12, lineHeight: 18 },
  optimizeToggle: {
    backgroundColor: C.BG_CARD,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.BORDER,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 12,
    alignItems: "center",
  },
  optimizeToggleActive: {
    borderColor: C.BRAND_GREEN + "66",
    backgroundColor: C.BRAND_GREEN_BG,
  },
  optimizeText: { color: C.TEXT_TERTIARY, fontSize: 13, fontWeight: "600" },
  optimizeTextActive: { color: C.BRAND_GREEN },
  routeSummary: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: C.BRAND_GREEN + "33",
  },
  routeStats: { flexDirection: "row", marginBottom: 12 },
  routeStat: { flex: 1, alignItems: "center" },
  routeStatVal: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "800" },
  routeStatLabel: { color: C.TEXT_TERTIARY, fontSize: 10, marginTop: 2 },
  routeStatDiv: { width: 1, height: 28, backgroundColor: C.BORDER_LIGHT },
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
    backgroundColor: C.BRAND_GREEN,
    alignItems: "center",
    justifyContent: "center",
  },
  selectedNumText: { color: C.TEXT_PRIMARY, fontSize: 12, fontWeight: "700" },
  selectedName: { flex: 1, color: C.TEXT_PRIMARY, fontSize: 14 },
  selectedPts: { color: C.GOLD, fontSize: 13, fontWeight: "700" },
  startBtn: {
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  startBtnDisabled: {
    opacity: 0.4,
  },
  startBtnText: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700" },
  listHeader: {
    color: C.TEXT_SECONDARY,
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
    backgroundColor: C.BRAND_GREEN_BG,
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
    backgroundColor: C.BRAND_GREEN,
    alignItems: "center",
    justifyContent: "center",
  },
  checkText: { color: C.TEXT_PRIMARY, fontSize: 12, fontWeight: "700" },
  baseName: { color: C.TEXT_PRIMARY, fontSize: 14, fontWeight: "600" },
  baseMeta: { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  empty: { color: C.NEUTRAL, textAlign: "center", paddingVertical: 20 },
});
