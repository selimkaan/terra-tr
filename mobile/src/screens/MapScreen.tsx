/**
 * MapScreen — primary game view.
 * Full Mapbox map in dev build. Fallback list view in Expo Go.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, Text, Pressable, Alert, FlatList, Vibration } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import Constants from "expo-constants";
import { useGameStore } from "../store/useGameStore";
import { basesApi, captureApi, playersApi, Base } from "../services/api";
import { distanceM } from "../utils/geo";
import { useLocation } from "../hooks/useLocation";
import { useAutoCapture } from "../hooks/useAutoCapture";
import { usePushToken } from "../hooks/usePushToken";
import { supabase } from "../services/supabase";
import BasePanelSheet from "../components/BasePanelSheet";
import FtueOverlay from "../components/FtueOverlay";
import TutorialModal from "../components/TutorialModal";
import SeasonInfoSheet from "../components/SeasonInfoSheet";

const EXPLAINER_SEEN_KEY = "terra_explainer_seen";

// Mapbox only available in dev builds — lazy require so Expo Go doesn't crash
let MapboxGL: any = null;
try {
  MapboxGL = require("@rnmapbox/maps").default;
  MapboxGL.setAccessToken(Constants.expoConfig?.extra?.mapboxToken as string);
} catch {
  // Running in Expo Go — use fallback
}

const NEUTRAL_COLOR = "#555555";

function friendlyError(msg: string): string {
  if (/gps inconsistency|location changed too quickly/i.test(msg))
    return "Your location jumped too fast — wait a moment and try again.";
  if (/capture token|no.?token/i.test(msg))
    return "No capture tokens left — they refill at midnight.";
  return msg;
}
const CORRIDOR_RADIUS = 1000;

function distM(a: Base, b: Base): number {
  return distanceM(a.lat, a.lon, b.lat, b.lon);
}

function corridorMult(size: number): number {
  return size >= 4 ? 2.00 : size === 3 ? 1.60 : size === 2 ? 1.25 : 1.0;
}

function daysLeftInSeason(): number {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 86_400_000));
}

export default function MapScreen() {
  const player = useGameStore((s) => s.player);
  const bases = useGameStore((s) => s.bases);
  const setBases = useGameStore((s) => s.setBases);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);
  const gpsAccuracy = useGameStore((s) => s.gpsAccuracy);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const ftueStep = useGameStore((s) => s.ftueStep);
  const setFtueStep = useGameStore((s) => s.setFtueStep);

  const [selectedBase, setSelectedBase] = useState<Base | null>(null);
  const [tutorialVisible, setTutorialVisible] = useState(false);
  const [seasonInfoVisible, setSeasonInfoVisible] = useState(false);
  const seasonDaysLeft = daysLeftInSeason();
  const [risingVisible, setRisingVisible] = useState(false);
  const [risingBases, setRisingBases] = useState<Base[]>([]);
  const [tokenCountdown, setTokenCountdown] = useState("");
  const hasFetchedBases = useRef(false);
  const latRef = useRef(userLat);
  const lonRef = useRef(userLon);
  const realtimeDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { latRef.current = userLat; }, [userLat]);
  useEffect(() => { lonRef.current = userLon; }, [userLon]);

  // Show explainer once on first launch
  useEffect(() => {
    AsyncStorage.getItem(EXPLAINER_SEEN_KEY).then((val) => {
      if (!val) router.push("/explainer");
    });
  }, []);

  useLocation(player?.city_id ?? undefined);
  const { triggerVisit, activeVisitIds } = useAutoCapture();
  usePushToken();

  const cityId = player?.city_id ?? "palo-alto-ca";

  // Real-time base ownership updates — refreshes map when any capture/fortify happens
  useEffect(() => {
    const channel = supabase
      .channel("base_ownership_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "base_ownership" }, () => {
        if (realtimeDebounce.current) clearTimeout(realtimeDebounce.current);
        realtimeDebounce.current = setTimeout(() => {
          const lat = latRef.current ?? 37.4419;
          const lon = lonRef.current ?? -122.1430;
          basesApi.list(cityId, lat, lon)
            .then((r) => useGameStore.getState().setBases(r.bases))
            .catch(() => {});
        }, 500);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [cityId]);

  // Token refill countdown — tokens reset at 16:00 UTC daily
  useEffect(() => {
    const update = () => {
      if (player?.is_premium) { setTokenCountdown(""); return; }
      const now = new Date();
      const next = new Date();
      next.setUTCHours(16, 0, 0, 0);
      if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
      const diffMs = next.getTime() - now.getTime();
      const h = Math.floor(diffMs / 3_600_000);
      const m = Math.floor((diffMs % 3_600_000) / 60_000);
      setTokenCountdown(`${h}h ${m}m`);
    };
    update();
    const t = setInterval(update, 60_000);
    return () => clearInterval(t);
  }, [player?.is_premium]);

  // Fetch bases on mount, then refresh every 30s so enemy captures update live.
  // Uses refs so the interval always reads the latest GPS coords, not the mount-time snapshot.
  useEffect(() => {
    const fetchBases = () => {
      const lat = latRef.current ?? 37.4419;
      const lon = lonRef.current ?? -122.1430;
      basesApi.list(cityId, lat, lon).then((res) => setBases(res.bases)).catch((err) => {
        console.error("[MapScreen] bases fetch failed:", err?.message ?? err);
      });
    };
    if (!hasFetchedBases.current) {
      hasFetchedBases.current = true;
      fetchBases();
    }
    const interval = setInterval(fetchBases, 300_000); // 5min fallback; realtime handles fast updates
    return () => clearInterval(interval);
  }, []);

  const handleStartCapture = useCallback(async (base: Base) => {
    if (!userLat || !userLon) return;
    try {
      const res = await captureApi.start(base.id, userLat, userLon);
      setSelectedBase(null);
      Vibration.vibrate([0, 80, 60, 120]); // success pulse
      // Show post-first-capture celebration if not yet completed
      const currentStep = useGameStore.getState().ftueStep;
      if (currentStep < 4 && !useGameStore.getState().player?.ftue_completed) setFtueStep(4);
      const bonusMsg = res.points_awarded > 0
        ? `+${res.points_awarded} capture bonus!`
        : "Ownership transferred — bonus already claimed today.";
      Alert.alert("Base Captured!", bonusMsg, [{ text: "Nice!" }]);
      // Refresh bases and player stats in parallel so HUD updates immediately
      basesApi.list(cityId, userLat, userLon)
        .then((r) => useGameStore.getState().setBases(r.bases))
        .catch(() => {});
      playersApi.getMe().then(setPlayer).catch(() => {});
    } catch (e: any) {
      Vibration.vibrate(300); // error buzz
      Alert.alert("Cannot capture", friendlyError(e.message));
    }
  }, [userLat, userLon]);

  const handleFortify = useCallback(async (base: Base) => {
    if (!userLat || !userLon) return;
    try {
      const res = await captureApi.fortify(base.id, userLat, userLon);
      setSelectedBase(null);
      const isOwnCapture = base.captured_by === player?.id;
      const msg = res.points_awarded > 0
        ? isOwnCapture
          ? `Base fortified! +${res.points_awarded} pts`
          : `Teammate's base secured! +${res.points_awarded} pts`
        : "Base fortified — no one can capture it today.";
      Alert.alert("Fortified!", msg, [{ text: "Done" }]);
      basesApi.list(cityId, userLat, userLon)
        .then((r) => useGameStore.getState().setBases(r.bases))
        .catch(() => {});
      playersApi.getMe().then(setPlayer).catch(() => {});
    } catch (e: any) {
      Alert.alert("Cannot fortify", friendlyError(e.message));
    }
  }, [userLat, userLon]);

  // Count bases belonging to this player (team bases or solo captures)
  const myBases = React.useMemo(
    () => player?.team_id
      ? bases.filter((b) => b.team_id === player.team_id).length
      : bases.filter((b) => b.captured_by === player?.id).length,
    [bases, player?.team_id, player?.id],
  );

  // All-teams corridor map: base_id → {mult, size, color, baseNames, teamName}
  // Used for map visuals and the corridor info sheet (all teams visible).
  // Solo players (no team_id) are grouped by captured_by so they also earn corridor bonuses.
  // Single BFS pass for ALL groups — teamCorridorMap is derived from this below.
  const allTeamsCorridorMap = React.useMemo(() => {
    const result = new Map<string, { mult: number; size: number; color: string; baseNames: string[]; teamName: string | null }>();
    const byGroup = new Map<string, Base[]>();
    for (const b of bases) {
      const key = b.team_id ?? (b.captured_by ? `solo:${b.captured_by}` : null);
      if (!key) continue;
      const arr = byGroup.get(key) ?? [];
      arr.push(b);
      byGroup.set(key, arr);
    }
    for (const [, groupBases] of byGroup) {
      const visited = new Set<string>();
      for (const base of groupBases) {
        if (visited.has(base.id)) continue;
        const component: Base[] = [base];
        visited.add(base.id);
        const queue: Base[] = [base];
        while (queue.length) {
          const cur = queue.shift()!;
          for (const other of groupBases) {
            if (!visited.has(other.id) && distM(cur, other) <= CORRIDOR_RADIUS) {
              visited.add(other.id);
              component.push(other);
              queue.push(other);
            }
          }
        }
        const mult = corridorMult(component.length);
        const color = component[0].team_color ?? "#AAAAAA";
        const teamName = component[0].team_name ?? null;
        const baseNames = component.map((b) => b.name);
        for (const b of component) {
          result.set(b.id, { mult, size: component.length, color, baseNames, teamName });
        }
      }
    }
    return result;
  }, [bases]);

  // Derived: player's own corridor info (O(n) filter from allTeamsCorridorMap, no BFS)
  const teamCorridorMap = React.useMemo(() => {
    if (!player) return new Map<string, { mult: number; size: number }>();
    const playerBases = player.team_id
      ? bases.filter((b) => b.team_id === player.team_id)
      : bases.filter((b) => b.captured_by === player.id);
    const result = new Map<string, { mult: number; size: number }>();
    for (const b of playerBases) {
      const data = allTeamsCorridorMap.get(b.id);
      result.set(b.id, data ? { mult: data.mult, size: data.size } : { mult: 1.0, size: 1 });
    }
    return result;
  }, [allTeamsCorridorMap, bases, player?.team_id, player?.id]);

  // Individual pts/hr: (base_rate × corridor_mult + consecutive_days) per own base.
  // Matches server formula: ROUND(SUM(r_mult * 2 + consecutive_days))
  const ptsPerHour = React.useMemo(() => {
    if (!player) return 0;
    const playerBases = bases.filter((b) => b.captured_by === player.id);
    if (playerBases.length === 0) return 0;
    const total = playerBases.reduce((sum, b) => {
      const mult = teamCorridorMap.get(b.id)?.mult ?? 1.0;
      return sum + (mult * 2 + (b.consecutive_days ?? 0));
    }, 0);
    return Math.round(total);
  }, [bases, player?.id, teamCorridorMap]);

  // Build corridor edges shared by both the line and zone GeoJSON memos.
  // Returns { lineFeatures, zoneFeatures } so we only iterate O(n²) once.
  const corridorFeatures = React.useMemo(() => {
    const lineFeatures: any[] = [];
    const zoneFeatures: any[] = [];

    // Rectangle polygon between two lat/lon points representing the corridor territory.
    // halfWidthM controls how wide the band is in meters on each side of the centre line.
    // Conflicts between teams are resolved visually: zones use low opacity so both
    // teams' colors show through simultaneously in overlapping areas. Game-logic BFS
    // is already team-isolated, so no explicit conflict detection is needed.
    const HALF_WIDTH_M = 55;
    const makeBand = (
      lat1: number, lon1: number,
      lat2: number, lon2: number,
    ): number[][] => {
      const avgLat = (lat1 + lat2) / 2;
      const hwLat = HALF_WIDTH_M / 111320;
      const hwLon = HALF_WIDTH_M / (111320 * Math.cos((avgLat * Math.PI) / 180));
      const dx = lon2 - lon1;
      const dy = lat2 - lat1;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len === 0) return [];
      const pnx = (-dy / len) * hwLon;
      const pny = (dx / len) * hwLat;
      return [
        [lon1 + pnx, lat1 + pny],
        [lon2 + pnx, lat2 + pny],
        [lon2 - pnx, lat2 - pny],
        [lon1 - pnx, lat1 - pny],
        [lon1 + pnx, lat1 + pny],
      ];
    };

    // Team corridors — all teams
    const byTeam = new Map<string, Base[]>();
    for (const b of bases) {
      if (!b.team_id) continue;
      const arr = byTeam.get(b.team_id) ?? [];
      arr.push(b);
      byTeam.set(b.team_id, arr);
    }
    for (const [, teamBases] of byTeam) {
      for (let i = 0; i < teamBases.length; i++) {
        for (let j = i + 1; j < teamBases.length; j++) {
          const a = teamBases[i], bx = teamBases[j];
          if (distM(a, bx) <= CORRIDOR_RADIUS) {
            const size = allTeamsCorridorMap.get(a.id)?.size ?? 2;
            const color = a.team_color ?? "#4CAF50";
            lineFeatures.push({
              type: "Feature",
              id: `corridor-${a.id}-${bx.id}`,
              geometry: { type: "LineString", coordinates: [[a.lon, a.lat], [bx.lon, bx.lat]] },
              properties: { color, component_size: size },
            });
            const ring = makeBand(a.lat, a.lon, bx.lat, bx.lon);
            if (ring.length) {
              zoneFeatures.push({
                type: "Feature",
                id: `zone-${a.id}-${bx.id}`,
                geometry: { type: "Polygon", coordinates: [ring] },
                properties: { color, component_size: size },
              });
            }
          }
        }
      }
    }

    // Solo player corridors
    if (!player?.team_id && player?.id) {
      const solo = bases.filter((b) => b.captured_by === player.id);
      for (let i = 0; i < solo.length; i++) {
        for (let j = i + 1; j < solo.length; j++) {
          const a = solo[i], bx = solo[j];
          if (distM(a, bx) <= CORRIDOR_RADIUS) {
            const size = teamCorridorMap.get(a.id)?.size ?? 2;
            const soloColor = player?.color ?? "#4CAF50";
            lineFeatures.push({
              type: "Feature",
              id: `corridor-solo-${i}-${j}`,
              geometry: { type: "LineString", coordinates: [[a.lon, a.lat], [bx.lon, bx.lat]] },
              properties: { color: soloColor, component_size: size },
            });
            const ring = makeBand(a.lat, a.lon, bx.lat, bx.lon);
            if (ring.length) {
              zoneFeatures.push({
                type: "Feature",
                id: `zone-solo-${i}-${j}`,
                geometry: { type: "Polygon", coordinates: [ring] },
                properties: { color: soloColor, component_size: size },
              });
            }
          }
        }
      }
    }

    return {
      lines: { type: "FeatureCollection" as const, features: lineFeatures },
      zones: { type: "FeatureCollection" as const, features: zoneFeatures },
    };
  }, [bases, player?.team_id, player?.id, player?.color, allTeamsCorridorMap, teamCorridorMap]);

  const geoJsonCorridors = corridorFeatures.lines;
  const geoJsonCorridorZones = corridorFeatures.zones;

  // Zig-zag defensive perimeter rings for fortified bases.
  // Each ring is a closed sawtooth LineString orbiting the base — reads as a
  // barricade without obscuring the circle color underneath.
  // Inner radius 24m / outer radius 38m gives clear teeth at street-level zoom.
  const geoJsonFortified = React.useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const TEETH = 10;
    const INNER_M = 24;
    const OUTER_M = 38;

    const features = bases
      .filter((b) => b.fortified_until === todayStr)
      .map((b) => {
        const cosLat = Math.cos((b.lat * Math.PI) / 180);
        const pts: number[][] = [];
        for (let i = 0; i <= TEETH * 2; i++) {
          const angle = (i / (TEETH * 2)) * 2 * Math.PI - Math.PI / 2;
          const r = i % 2 === 0 ? OUTER_M : INNER_M;
          pts.push([
            b.lon + (r * Math.cos(angle)) / (111320 * cosLat),
            b.lat + (r * Math.sin(angle)) / 111320,
          ]);
        }
        pts.push(pts[0]); // close ring
        return {
          type: "Feature" as const,
          id: `fortified-${b.id}`,
          geometry: { type: "LineString" as const, coordinates: pts },
          properties: {},
        };
      });

    return { type: "FeatureCollection" as const, features };
  }, [bases]);

  const hudTokens = (
    <View style={styles.hud}>
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Tokens</Text>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={[styles.hudValue, player?.is_premium && { color: "#FFD700" }]}>
            {player?.is_premium ? "∞" : `${player?.capture_tokens ?? 0}/5`}
          </Text>
          {!player?.is_premium && tokenCountdown ? (
            <Text style={styles.hudCountdown}>reset in {tokenCountdown}</Text>
          ) : null}
        </View>
      </View>
      <View style={styles.hudDivider} />
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Earning</Text>
        <Text style={styles.hudValue}>{ptsPerHour} pts/hr</Text>
      </View>
      <View style={styles.hudDivider} />
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Captured</Text>
        <Text style={styles.hudValue}>{myBases}</Text>
      </View>
      <View style={styles.hudDivider} />
      <Pressable style={styles.hudRow} onPress={() => setSeasonInfoVisible(true)} hitSlop={4}>
        <Text style={[styles.hudLabel, styles.hudLabelTappable]}>Season ›</Text>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.hudValue}>{player?.season_points ?? 0} pts</Text>
          <Text style={[styles.hudCountdown, seasonDaysLeft <= 3 && { color: "#E74C3C" }]}>
            {seasonDaysLeft === 0 ? "Resets today" : `${seasonDaysLeft}d left`}
          </Text>
        </View>
      </Pressable>
    </View>
  );

  const tutorialButton = (
    <Pressable style={styles.tutorialBtn} onPress={() => setTutorialVisible(true)} hitSlop={8}>
      <Text style={styles.tutorialBtnText}>?</Text>
    </Pressable>
  );

  const handleOpenRising = () => {
    // Filter from already-loaded bases in store — no network call needed
    const rising = bases
      .filter((b) =>
        b.captured_by &&
        b.captured_by !== player?.id &&
        !(player?.team_id && b.team_id === player.team_id)
      )
      .sort((a, b) => (b.capture_bonus_pts ?? 0) - (a.capture_bonus_pts ?? 0))
      .slice(0, 10);
    setRisingBases(rising);
    setRisingVisible(true);
  };

  const risingButton = (
    <Pressable style={styles.risingBtn} onPress={handleOpenRising} hitSlop={8}>
      <Text style={styles.risingBtnText}>🎯</Text>
    </Pressable>
  );

  const risingSheet = risingVisible && (
    <View style={styles.risingSheet}>
      <View style={styles.risingHeader}>
        <Text style={styles.risingTitle}>Rising Targets</Text>
        <Pressable onPress={() => setRisingVisible(false)} hitSlop={12}>
          <Text style={styles.risingClose}>✕</Text>
        </Pressable>
      </View>
      <Text style={styles.risingSub}>Enemy-held · highest bounty first</Text>
      <FlatList
        data={risingBases}
        keyExtractor={(b) => b.id}
        style={{ maxHeight: 280 }}
        renderItem={({ item: b }) => (
          <Pressable
            style={styles.risingRow}
            onPress={() => { setRisingVisible(false); setSelectedBase(b); }}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.risingName}>{b.name}</Text>
              <Text style={styles.risingMeta}>{b.type}</Text>
            </View>
            <Text style={styles.risingBonus}>+{b.capture_bonus_pts} pts</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.risingEmpty}>No enemy-held bases — you're dominating</Text>}
      />
    </View>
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
        {selectedBase && (
          <BasePanelSheet
            base={selectedBase}
            onClose={() => setSelectedBase(null)}
            onCapture={() => handleStartCapture(selectedBase)}
            onFortify={() => handleFortify(selectedBase)}
            onVisit={() => triggerVisit(selectedBase)}
            playerLat={userLat}
            playerLon={userLon}
            gpsAccuracy={gpsAccuracy}
            playerTeamId={player?.team_id ?? null}
            playerId={player?.id ?? null}
            isPremium={player?.is_premium ?? false}
            captureTokens={player?.capture_tokens ?? 0}
            isVisiting={activeVisitIds.has(selectedBase.id)}
            corridorInfo={selectedBase ? allTeamsCorridorMap.get(selectedBase.id) : undefined}
          />
        )}
        <View style={styles.devBanner}>
          <Text style={styles.devBannerText}>
            Map view requires a dev build — use the list above to test captures
          </Text>
        </View>
        {risingButton}
        {risingSheet}
        <TutorialModal visible={tutorialVisible} onClose={() => setTutorialVisible(false)} />
        <SeasonInfoSheet
          visible={seasonInfoVisible}
          daysLeft={seasonDaysLeft}
          seasonPoints={player?.season_points ?? 0}
          onClose={() => setSeasonInfoVisible(false)}
        />
      </View>
    );
  }

  // ── Full Mapbox map (dev build) ──────────────────────────────────────────
  const corridorBaseIds = React.useMemo(
    () => new Set(Array.from(allTeamsCorridorMap.keys())),
    [allTeamsCorridorMap],
  );

  const geoJsonBases = React.useMemo(() => ({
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
        in_corridor: corridorBaseIds.has(b.id),
        corridor_size: allTeamsCorridorMap.get(b.id)?.size ?? 0,
      },
    })),
  }), [bases, corridorBaseIds, allTeamsCorridorMap]);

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

        {/* Corridor territory zones — 2D filled bands rendered below everything else.
            Low opacity so overlapping teams both show through (natural contested-area look).
            Band is 110m wide (55m each side), representing the walkable territory strip. */}
        <MapboxGL.ShapeSource id="corridor-zones-source" shape={geoJsonCorridorZones}>
          <MapboxGL.FillLayer
            id="corridor-zones-fill"
            style={{
              fillColor: ["get", "color"],
              fillOpacity: ["case",
                [">=", ["get", "component_size"], 4], 0.18,
                ["==", ["get", "component_size"], 3], 0.13,
                0.08,
              ],
            }}
          />
        </MapboxGL.ShapeSource>

        {/* Fortified base zig-zag rings — sawtooth perimeter, ice-blue, above zone fill. */}
        <MapboxGL.ShapeSource id="fortified-source" shape={geoJsonFortified}>
          <MapboxGL.LineLayer
            id="fortified-zigzag"
            style={{
              lineColor: "#7B8CDE",
              lineWidth: ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 1.8, 17, 2.5],
              lineOpacity: ["interpolate", ["linear"], ["zoom"], 11, 0.5, 13, 0.85, 17, 1.0],
              lineCap: "butt",
              lineJoin: "miter",
            }}
          />
        </MapboxGL.ShapeSource>

        {/* Corridor spine lines — rendered above the zone fill, below base circles.
            Width and glow scale with component_size: ×1.1 thin, ×1.2 medium, ×1.35 thick. */}
        <MapboxGL.ShapeSource id="corridors-source" shape={geoJsonCorridors}>
          {/* Outer glow — wider, low opacity, same team color */}
          <MapboxGL.LineLayer
            id="corridors-glow"
            style={{
              lineColor: ["get", "color"],
              lineWidth: ["case", [">=", ["get", "component_size"], 4], 20, ["==", ["get", "component_size"], 3], 14, 9],
              lineOpacity: ["case", [">=", ["get", "component_size"], 4], 0.25, ["==", ["get", "component_size"], 3], 0.2, 0.14],
              lineCap: "round",
            }}
          />
          {/* Core line — solid, thicker for stronger corridors */}
          <MapboxGL.LineLayer
            id="corridors-line"
            style={{
              lineColor: ["get", "color"],
              lineWidth: ["case", [">=", ["get", "component_size"], 4], 4, ["==", ["get", "component_size"], 3], 3, 2],
              lineOpacity: ["case", [">=", ["get", "component_size"], 4], 1.0, ["==", ["get", "component_size"], 3], 0.9, 0.75],
              lineCap: "round",
            }}
          />
        </MapboxGL.ShapeSource>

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
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 4, 13, 14, 15, 22, 17, 28],
              circleColor: "#FFD700",
              circleOpacity: 0.3,
            }}
          />
          {/* Corridor membership ring — color/size matches corridor tier */}
          <MapboxGL.CircleLayer
            id="bases-corridor-ring"
            filter={["==", ["get", "in_corridor"], true]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 3, 13, 13, 15, 20, 17, 26],
              circleColor: ["case", [">=", ["get", "corridor_size"], 4], "#FFD700", ["==", ["get", "corridor_size"], 3], "#FF9800", "#FFFFFF"],
              circleOpacity: ["case", [">=", ["get", "corridor_size"], 4], 0.25, ["==", ["get", "corridor_size"], 3], 0.2, 0.15],
              circleStrokeWidth: ["interpolate", ["linear"], ["zoom"], 10, 0.5, 14, 1.5, 16, 2],
              circleStrokeColor: ["case", [">=", ["get", "corridor_size"], 4], "#FFD700", ["==", ["get", "corridor_size"], 3], "#FF9800", "#FFFFFF"],
              circleStrokeOpacity: ["case", [">=", ["get", "corridor_size"], 4], 0.8, ["==", ["get", "corridor_size"], 3], 0.7, 0.5],
            }}
          />
          <MapboxGL.CircleLayer
            id="bases-fill"
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 2, 13, 10, 15, 16, 17, 20],
              circleColor: ["get", "color"],
              circleOpacity: 0.85,
              circleStrokeWidth: ["interpolate", ["linear"], ["zoom"], 10, 0.5, 14, 1.5, 16, 2],
              circleStrokeColor: "#FFFFFF",
              circleStrokeOpacity: 0.4,
            }}
          />
        </MapboxGL.ShapeSource>
      </MapboxGL.MapView>

      {hudTokens}

      {selectedBase && (
        <BasePanelSheet
          base={selectedBase}
          onClose={() => setSelectedBase(null)}
          onCapture={() => handleStartCapture(selectedBase)}
          onFortify={() => handleFortify(selectedBase)}
          onVisit={() => triggerVisit(selectedBase)}
          playerLat={userLat}
          playerLon={userLon}
          gpsAccuracy={gpsAccuracy}
          playerTeamId={player?.team_id ?? null}
          playerId={player?.id ?? null}
          isPremium={player?.is_premium ?? false}
          captureTokens={player?.capture_tokens ?? 0}
          isVisiting={activeVisitIds.has(selectedBase.id)}
          corridorInfo={allTeamsCorridorMap.get(selectedBase.id)}
        />
      )}
      {!player?.ftue_completed && ftueStep < 5 && <FtueOverlay />}
      {anonBanner}
      {tutorialButton}
      <TutorialModal visible={tutorialVisible} onClose={() => setTutorialVisible(false)} />
      <SeasonInfoSheet
        visible={seasonInfoVisible}
        daysLeft={seasonDaysLeft}
        seasonPoints={player?.season_points ?? 0}
        onClose={() => setSeasonInfoVisible(false)}
      />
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
  hudLabelTappable: { color: "#AAAAAA" },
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
  hudCountdown: { color: "#666", fontSize: 9, marginTop: 1 },
  risingBtn: {
    position: "absolute",
    bottom: 32,
    left: 58,
    backgroundColor: "rgba(0,0,0,0.7)",
    borderRadius: 20,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#333",
  },
  risingBtnText: { fontSize: 18 },
  risingSheet: {
    position: "absolute",
    bottom: 0, left: 0, right: 0,
    backgroundColor: "#1A1A1A",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 40,
  },
  risingHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  risingTitle: { color: "#FFF", fontSize: 18, fontWeight: "700" },
  risingClose: { color: "#666", fontSize: 18 },
  risingSub: { color: "#666", fontSize: 12, marginBottom: 12 },
  risingRow: {
    flexDirection: "row", alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#222",
  },
  risingName: { color: "#FFF", fontSize: 15, fontWeight: "600" },
  risingMeta: { color: "#666", fontSize: 12, marginTop: 2 },
  risingBonus: { color: "#FFD700", fontSize: 16, fontWeight: "700" },
  risingEmpty: { color: "#555", textAlign: "center", paddingVertical: 20 },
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
