/**
 * MapScreen — primary game view.
 * Full Mapbox map in dev build. Fallback list view in Expo Go.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View, Text, Pressable, Alert, FlatList, Vibration, Modal, ActivityIndicator, Linking } from "react-native";
import * as Location from "expo-location";
import * as C from "../theme/colors";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import Constants from "expo-constants";
import { useGameStore } from "../store/useGameStore";
import { basesApi, captureApi, playersApi, Base, leaderboardApi, notificationsApi, visitApi } from "../services/api";
import { distanceM } from "../utils/geo";
import { bearing, arrowChar } from "../utils/bearing";
import { useLocation } from "../hooks/useLocation";
import { useAutoCapture } from "../hooks/useAutoCapture";
import { usePushToken } from "../hooks/usePushToken";
import { useSounds } from "../hooks/useSounds";
import { supabase } from "../services/supabase";
import BasePanelSheet from "../components/BasePanelSheet";
import FtueOverlay from "../components/FtueOverlay";
import TutorialModal from "../components/TutorialModal";
import SeasonInfoSheet from "../components/SeasonInfoSheet";
import ActivityFeed from "../components/ActivityFeed";
import ShareCard, { ShareMoment } from "../components/ShareCard";
import CaptureRunPlanner from "../components/CaptureRunPlanner";
import type { CorridorBaseDetail } from "../components/CorridorInfoSheet";

const EXPLAINER_SEEN_KEY = "terra_explainer_seen";
const MAPBOX_TOKEN = Constants.expoConfig?.extra?.mapboxToken as string;

// Mapbox only available in dev builds — lazy require so Expo Go doesn't crash
let MapboxGL: any = null;
try {
  const token = Constants.expoConfig?.extra?.mapboxToken;
  if (!token) throw new Error("No Mapbox token");
  MapboxGL = require("@rnmapbox/maps").default;
  MapboxGL.setAccessToken(token);
} catch {
  // Running in Expo Go — use fallback
}

const NEUTRAL_COLOR = C.NEUTRAL;

function friendlyError(msg: string): string {
  if (/gps inconsistency|location changed too quickly/i.test(msg))
    return "Your location jumped too fast — wait a moment and try again.";
  if (/capture token|no.?token/i.test(msg))
    return "No capture tokens left — they refill at midnight.";
  if (/only allowed between/i.test(msg))
    return "Captures are open 08:00–20:00. Scout your targets now and strike in the morning!";
  if (/captured today|protected until midnight/i.test(msg))
    return "This base was captured today — it's protected until midnight.";
  return msg;
}
const CORRIDOR_RADIUS = 1000;

function distM(a: Base, b: Base): number {
  return distanceM(a.lat, a.lon, b.lat, b.lon);
}

function corridorMult(size: number): number {
  // Must match server: team_corridor_multipliers / solo_corridor_multipliers (migration 054)
  return size >= 5 ? 2.00 : size === 4 ? 1.75 : size === 3 ? 1.50 : size === 2 ? 1.25 : 1.0;
}

function daysLeftInSeason(): number {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 86_400_000));
}

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const player = useGameStore((s) => s.player);
  const bases = useGameStore((s) => s.bases);
  const mergeBases = useGameStore((s) => s.mergeBases);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);
  const gpsAccuracy = useGameStore((s) => s.gpsAccuracy);
  const heading = useGameStore((s) => s.heading);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const ftueStep = useGameStore((s) => s.ftueStep);
  const setFtueStep = useGameStore((s) => s.setFtueStep);

  const [selectedBase, setSelectedBase] = useState<Base | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [shareMoment, setShareMoment] = useState<ShareMoment | null>(null);
  const [tutorialVisible, setTutorialVisible] = useState(false);
  const [seasonInfoVisible, setSeasonInfoVisible] = useState(false);
  const [activityVisible, setActivityVisible] = useState(false);
  const [lostBaseIds, setLostBaseIds] = useState<Set<string>>(new Set());
  const prevOwnedBaseIds = useRef<Set<string>>(new Set());
  // baseId -> epoch ms when this player last lost it (for the 2h revenge window)
  const lostBaseAtRef = useRef<Map<string, number>>(new Map());
  const REVENGE_WINDOW_MS = 2 * 60 * 60 * 1000;

  // Live view of the selected base: the tapped snapshot goes stale when realtime
  // flips ownership, leaving Capture/Fortify buttons wrongly enabled. Re-derive
  // from the current bases list each render so the panel always reflects truth.
  const liveSelectedBase = React.useMemo(
    () => (selectedBase ? bases.find((b) => b.id === selectedBase.id) ?? selectedBase : null),
    [selectedBase, bases],
  );

  // Revenge-eligible if this player/team lost THIS base within the last 2h and
  // it's now held by someone else — mirrors the server's do_capture revenge check.
  const canRevengeSelected = React.useMemo(() => {
    if (!liveSelectedBase || !player) return false;
    const isOwned =
      liveSelectedBase.captured_by === player.id ||
      (player.team_id != null && liveSelectedBase.team_id === player.team_id);
    if (isOwned || !liveSelectedBase.captured_by) return false;
    const lostAt = lostBaseAtRef.current.get(liveSelectedBase.id);
    return lostAt != null && Date.now() - lostAt < REVENGE_WINDOW_MS;
  }, [liveSelectedBase, player?.id, player?.team_id]);
  const [playerRank, setPlayerRank] = useState(0);
  const seasonDaysLeft = daysLeftInSeason();
  const [risingVisible, setRisingVisible] = useState(false);
  const [risingBases, setRisingBases] = useState<Base[]>([]);
  const [tokenCountdown, setTokenCountdown] = useState("");
  const [navTarget, setNavTarget] = useState<Base | null>(null);
  const [navRoute, setNavRoute] = useState<any>(null);
  const [navInfo, setNavInfo] = useState<{
    distM: number;
    walkMins: number;
    eta: string;
    calories: number;
    steps: { instruction: string; distM: number; street: string }[];
    nextStep: string;
  } | null>(null);
  const [walkRadiusGeoJson, setWalkRadiusGeoJson] = useState<any>(null);

  // Central clear function — removes all nav/route state
  const clearNav = useCallback(() => {
    setNavTarget(null);
    setNavRoute(null);
    setNavInfo(null);
    setCaptureRunRoute(null);
    setNavMode3D(false);
  }, []);
  const hasFetchedBases = useRef(false);
  const latRef = useRef(userLat);
  const lonRef = useRef(userLon);
  const realtimeDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { latRef.current = userLat; }, [userLat]);
  useEffect(() => { lonRef.current = userLon; }, [userLon]);

  // Show explainer once on first launch, then start FTUE guided capture
  useEffect(() => {
    AsyncStorage.getItem(EXPLAINER_SEEN_KEY).then((val) => {
      if (!val) {
        router.push("/explainer");
      } else if (!player?.ftue_completed && ftueStep === 0) {
        // Explainer seen but FTUE not done — start guided capture
        setFtueStep(1);
      }
    });
  }, [player?.ftue_completed]);

  useLocation(player?.city_id ?? undefined);
  const { triggerVisit, activeVisitIds } = useAutoCapture();
  const [plannerVisible, setPlannerVisible] = useState(false);
  const [captureRunRoute, setCaptureRunRoute] = useState<[number, number][] | null>(null);
  const [navMode3D, setNavMode3D] = useState(false);
  const [unreadBadge, setUnreadBadge] = useState(0);
  usePushToken();
  const { playCapture, playFortify, playBaseLost } = useSounds();

  const cityId = player?.city_id ?? null;

  // Real-time base ownership updates — refreshes map when any capture/fortify happens.
  // Use a unique channel name per cityId to avoid "cannot add callbacks after subscribe" error
  // when Supabase reuses the channel name during rapid re-subscriptions.
  useEffect(() => {
    const channelName = `base_ownership_${cityId ?? "global"}_${Date.now()}`;
    const channel = supabase
      .channel(channelName)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "base_ownership",
        ...(cityId ? { filter: `city_id=eq.${cityId}` } : {}),
      }, () => {
        if (realtimeDebounce.current) clearTimeout(realtimeDebounce.current);
        realtimeDebounce.current = setTimeout(() => {
          const lat = latRef.current;
          const lon = lonRef.current;
          if (lat == null || lon == null) return;
          basesApi.list(cityId, lat, lon)
            .then((r) => useGameStore.getState().mergeBases(r.bases))
            .catch(() => {});
        }, 500);
      })
      .subscribe();
    return () => {
      if (realtimeDebounce.current) clearTimeout(realtimeDebounce.current);
      supabase.removeChannel(channel);
    };
  }, [cityId]);

  // Token refill countdown — tokens reset at local midnight (5/day for everyone)
  useEffect(() => {
    const update = () => {
      const now = new Date();
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0); // next local midnight
      const diffMs = midnight.getTime() - now.getTime();
      const h = Math.floor(diffMs / 3_600_000);
      const m = Math.floor((diffMs % 3_600_000) / 60_000);
      setTokenCountdown(`${h}h ${m}m`);
    };
    update();
    const t = setInterval(update, 60_000);
    return () => clearInterval(t);
  }, []);

  // Realtime subscription for unread notification count — replaces 30s polling.
  // One initial fetch + listen for INSERT/UPDATE on the notifications table.
  useEffect(() => {
    if (!player?.id) return;

    // Initial fetch
    notificationsApi.unreadCount()
      .then((r) => setUnreadBadge(r.count))
      .catch(() => {});

    // Subscribe to changes on the player's notifications
    const channel = supabase
      .channel(`notifications_${player.id}_${Date.now()}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "notifications",
        filter: `player_id=eq.${player.id}`,
      }, () => {
        // Re-fetch count on any insert/update/delete
        notificationsApi.unreadCount()
          .then((r) => setUnreadBadge(r.count))
          .catch(() => {});
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [player?.id]);

  // Detect bases that were owned in the previous render cycle but are no longer owned.
  // Highlights them with a red pulse for 10 seconds so the player immediately knows
  // what was taken since their last session.
  useEffect(() => {
    if (!player) return;
    const currentOwned = new Set(
      bases
        .filter(
          (b) =>
            b.captured_by === player.id ||
            (player.team_id && b.team_id === player.team_id),
        )
        .map((b) => b.id),
    );

    // Only flag losses when we already had a previous snapshot (not on first load).
    if (prevOwnedBaseIds.current.size > 0) {
      const lost = new Set<string>();
      for (const id of prevOwnedBaseIds.current) {
        if (!currentOwned.has(id)) lost.add(id);
      }
      if (lost.size > 0) {
        setLostBaseIds(lost);
        // Record loss time so the base panel can offer a Recapture button during
        // the server's 2-hour revenge window (the game's core defender mechanic).
        const now = Date.now();
        for (const id of lost) lostBaseAtRef.current.set(id, now);
        playBaseLost();
        setTimeout(() => setLostBaseIds(new Set()), 10000);
      }
    }

    prevOwnedBaseIds.current = currentOwned;
  }, [bases, player?.id, player?.team_id]);

  // Auto-detect city change on first GPS fix and periodically (every 10min).
  // Retries on failure; only marks done after confirming city is correct.
  const lastCityCheck = useRef(0);
  const CITY_CHECK_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
  useEffect(() => {
    if (!player?.id || !userLat || !userLon) return;
    const now = Date.now();
    if (now - lastCityCheck.current < CITY_CHECK_INTERVAL_MS) return;
    playersApi.nearestCity(userLat, userLon)
      .then((r) => {
        if (r.city_id && r.city_id !== player.city_id) {
          playersApi.updateCity(r.city_id)
            .then(() => {
              lastCityCheck.current = Date.now(); // mark done only after success
              playersApi.getMe().then(setPlayer).catch(() => {});
            })
            .catch(() => {}); // updateCity failed — will retry next GPS update
        } else {
          lastCityCheck.current = Date.now(); // city unchanged — mark done
        }
      })
      .catch(() => {}); // geocoding failed — will retry next GPS update
  }, [player?.id, userLat, userLon]);

  // Fetch bases on mount and when GPS first resolves, then refresh every 5min.
  // Uses refs so the interval always reads the latest GPS coords, not the mount-time snapshot.
  const hasCoords = userLat != null && userLon != null;
  const [basesGenerating, setBasesGenerating] = useState(false);
  useEffect(() => {
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let pollMs = 300_000;
    const setPoll = (ms: number) => {
      if (pollMs === ms && pollInterval) return;
      pollMs = ms;
      if (pollInterval) clearInterval(pollInterval);
      pollInterval = setInterval(fetchBases, ms);
    };
    const fetchBases = () => {
      const lat = latRef.current;
      const lon = lonRef.current;
      if (lat == null || lon == null) return;
      basesApi.list(cityId, lat, lon).then((res: any) => {
        // Merge — never wipe bases already discovered this session
        mergeBases(res.bases);
        const generating = res.generating === true;
        setBasesGenerating(generating);
        // While the server is generating this region (or its neighbors),
        // poll fast so new bases stream in; otherwise refresh every 5 min.
        setPoll(generating ? 10_000 : 300_000);
      }).catch((err: any) => {
        if (__DEV__) console.error("[MapScreen] bases fetch failed:", err?.message ?? err);
      });
    };
    hasFetchedBases.current = true;
    fetchBases();
    pollInterval = setInterval(fetchBases, pollMs);
    return () => { if (pollInterval) clearInterval(pollInterval); };
  }, [cityId, hasCoords]);

  const handleStartCapture = useCallback(async (base: Base) => {
    if (!userLat || !userLon || actionLoading) return;
    setActionLoading(true);
    try {
      const res = await captureApi.start(base.id, userLat, userLon);
      setSelectedBase(null);
      Vibration.vibrate([0, 80, 60, 120]); // success pulse
      playCapture();
      // Show post-first-capture celebration if not yet completed
      const currentStep = useGameStore.getState().ftueStep;
      const isFirstCapture = currentStep < 4 && !useGameStore.getState().player?.ftue_completed;
      if (isFirstCapture) {
        // First capture — skip the Alert, the FTUE celebration overlay handles it
        setFtueStep(4);
      } else {
        // Normal capture — show alert with next target suggestion
        const dailyBonusMsg = (res.daily_bonus ?? 0) > 0 ? ` (+${res.daily_bonus} daily bonus!)` : "";
        const bonusMsg = res.points_awarded > 0
          ? `+${res.points_awarded} capture bonus!${dailyBonusMsg}`
          : "Ownership transferred — bonus already claimed today.";
        const updatedBases = useGameStore.getState().bases;
        const todayStr = new Date().toLocaleDateString("en-CA"); // local date (matches server + BasePanelSheet)
        const p = useGameStore.getState().player;
        const nextTarget = updatedBases
          .filter(
            (b) =>
              b.id !== base.id &&
              b.captured_by !== p?.id &&
              !(p?.team_id && b.team_id === p.team_id) &&
              b.fortified_until !== todayStr
          )
          .map((b) => ({ ...b, _dist: distanceM(userLat!, userLon!, b.lat, b.lon) }))
          .sort((a, b) => a._dist - b._dist)[0];
        const suggestion = nextTarget
          ? `\n\nNearest target: ${nextTarget.name} — ${Math.round(nextTarget._dist)}m away`
          : "";
        Alert.alert("Base Captured!", bonusMsg + suggestion, [{ text: "Nice!" }]);
      }
      // Check for shareable moments — only for non-first captures (first capture uses FTUE overlay)
      const currentPlayer = useGameStore.getState().player;
      const totalCaptures = ((currentPlayer as any)?.all_time_captures ?? 0) + 1;
      if (totalCaptures === 100) {
        setShareMoment({
          type: "milestone_captures",
          title: "100 Captures!",
          subtitle: "A force to be reckoned with.",
          stat: "100 bases captured",
        });
      }
      // Refresh bases and player stats in parallel so HUD updates immediately
      basesApi.list(cityId, userLat, userLon)
        .then((r) => useGameStore.getState().mergeBases(r.bases))
        .catch(() => {});
      playersApi.getMe().then(setPlayer).catch(() => {});
    } catch (e: any) {
      Vibration.vibrate(300); // error buzz
      Alert.alert("Cannot capture", friendlyError(e.message));
    } finally {
      setActionLoading(false);
    }
  }, [userLat, userLon, actionLoading]);

  // Claim the visit on the server FIRST, then report the real result — the old
  // flow showed "+10 pts!" optimistically and lied whenever the server rejected
  // (daily cap of 3, out of range, base flipped, speed gate).
  const visitInFlight = useRef<Set<string>>(new Set());
  const handleVisit = useCallback(async (base: Base) => {
    if (!userLat || !userLon) return;
    if (activeVisitIds.has(base.id)) { triggerVisit(base); return; }
    // Synchronous in-flight guard — rapid double-taps fired the claim twice
    // before state updated, producing a success alert then an error alert.
    if (visitInFlight.current.has(base.id)) return;
    visitInFlight.current.add(base.id);
    try {
      const res = await visitApi.claim(base.id, userLat, userLon);
      triggerVisit(base); // start tracking for subsequent +3/hr ticks
      Alert.alert("Visit registered!", `+${res.points_awarded} pts. You'll earn +3 pts/hr while you stay within 100m.`);
      playersApi.getMe().then(setPlayer).catch(() => {});
    } catch (e: any) {
      Alert.alert("Can't visit yet", friendlyError(e.message));
    } finally {
      visitInFlight.current.delete(base.id);
    }
  }, [userLat, userLon, activeVisitIds, triggerVisit]);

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
      playFortify();
      basesApi.list(cityId, userLat, userLon)
        .then((r) => useGameStore.getState().mergeBases(r.bases))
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

  // Share-worthy transitions — stronghold earned, corridor formed/expanded.
  // These card types existed in ShareCard but were never triggered.
  const prevStrongholdIds = useRef<Set<string>>(new Set());
  const prevMaxCorridor = useRef(0);
  const shareInit = useRef(false);
  useEffect(() => {
    if (!player) return;
    const own = bases.filter(
      (b) => b.captured_by === player.id || (player.team_id && b.team_id === player.team_id),
    );
    const strongholds = new Set(own.filter((b) => b.is_stronghold).map((b) => b.id));
    let maxCorridor = 0;
    for (const b of own) {
      const size = teamCorridorMap.get(b.id)?.size ?? 1;
      if (size > maxCorridor) maxCorridor = size;
    }

    if (shareInit.current) {
      let moment: ShareMoment | null = null;
      for (const id of strongholds) {
        if (!prevStrongholdIds.current.has(id)) {
          const b = own.find((x) => x.id === id);
          moment = {
            type: "stronghold",
            title: "Stronghold Earned! ⭐",
            subtitle: `${b?.name ?? "Your base"} — held 7 days straight.`,
            stat: "7-day hold",
            baseName: b?.name,
          };
          break;
        }
      }
      if (!moment && maxCorridor >= 2 && maxCorridor > prevMaxCorridor.current) {
        moment = {
          type: "corridor_formed",
          title: maxCorridor === 2 ? "Corridor Formed!" : "Corridor Expanded!",
          subtitle: `${maxCorridor} connected bases earning ×${corridorMult(maxCorridor).toFixed(2)} passive points.`,
          stat: `${maxCorridor} bases linked`,
        };
      }
      if (moment) setShareMoment(moment);
    }

    prevStrongholdIds.current = strongholds;
    prevMaxCorridor.current = maxCorridor;
    shareInit.current = true;
  }, [bases, player?.id, player?.team_id, teamCorridorMap]);

  // Individual pts/hr: (base_rate × corridor_mult + consecutive_days) per own base.
  // Matches server formula: ROUND(SUM(r_mult * 2 + consecutive_days))
  const ptsPerHour = React.useMemo(() => {
    if (!player) return 0;
    const playerBases = bases.filter((b) => b.captured_by === player.id);
    if (playerBases.length === 0) return 0;
    const total = playerBases.reduce((sum, b) => {
      const mult = teamCorridorMap.get(b.id)?.mult ?? 1.0;
      return sum + (mult * 2 + Math.min(b.consecutive_days ?? 0, 7));
    }, 0);
    return Math.round(total);
  }, [bases, player?.id, teamCorridorMap]);

  // Premium corridor analytics: per-base details + "what if" for the selected base's corridor
  const corridorAnalytics = React.useMemo(() => {
    if (!player?.is_premium || !selectedBase) return null;
    const ci = allTeamsCorridorMap.get(selectedBase.id);
    if (!ci) return null;

    // Find all bases in this corridor
    const corridorBases = bases.filter((b) => {
      const info = allTeamsCorridorMap.get(b.id);
      return info && info.baseNames === ci.baseNames; // same reference = same component
    });

    // Per-base details
    const baseDetails: CorridorBaseDetail[] = corridorBases.map((b) => ({
      name: b.name,
      consecutiveDays: b.consecutive_days ?? 0,
      ptsPerHour: Math.round(ci.mult * 2 + Math.min(b.consecutive_days ?? 0, 7)),
      isStronghold: b.is_stronghold ?? false,
      isFortified: b.fortified_until === todayStr(),
    }));

    // "What if" — what multiplier would the corridor be at size+1?
    const whatIfMult = corridorMult(ci.size + 1);

    // Count capturable bases within 1km of any corridor base (not already in the corridor)
    const corridorIds = new Set(corridorBases.map((b) => b.id));
    let nearbyTargets = 0;
    for (const b of bases) {
      if (corridorIds.has(b.id)) continue;
      // Skip bases we already own (team match OR personal capture)
      if (player.team_id && b.team_id === player.team_id) continue;
      if (b.captured_by === player.id) continue;
      for (const cb of corridorBases) {
        if (distanceM(b.lat, b.lon, cb.lat, cb.lon) <= CORRIDOR_RADIUS) {
          nearbyTargets++;
          break;
        }
      }
    }

    return { baseDetails, whatIfMult, nearbyTargets };
  }, [allTeamsCorridorMap, bases, selectedBase?.id, player?.is_premium]);

  function todayStr(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }


  // Fetch player rank from personal leaderboard — refresh when season_points change.
  useEffect(() => {
    if (!player?.id || !userLat || !userLon || !player.city_id) return;
    leaderboardApi.players(player.city_id, userLat, userLon, "district")
      .then((res) => {
        const idx = res.players.findIndex((p) => p.id === player.id);
        setPlayerRank(idx >= 0 ? idx + 1 : 0);
      })
      .catch(() => {});
  }, [player?.season_points, player?.id, userLat, userLon]);

  // ── Walking navigation route ──────────────────────────────────────────
  // Fetch Mapbox Directions API with turn-by-turn steps
  useEffect(() => {
    if (!navTarget || !userLat || !userLon || !MAPBOX_TOKEN) {
      setNavRoute(null);
      setNavInfo(null);
      return;
    }
    let cancelled = false;
    const fetchRoute = async () => {
      try {
        const url =
          `https://api.mapbox.com/directions/v5/mapbox/walking/` +
          `${userLon},${userLat};${navTarget.lon},${navTarget.lat}` +
          `?geometries=geojson&overview=full&steps=true&access_token=${MAPBOX_TOKEN}`;
        const res = await fetch(url);
        const data = await res.json();
        if (cancelled) return;
        if (data.routes && data.routes.length > 0) {
          const route = data.routes[0];
          const walkMins = Math.round(route.duration / 60);

          // ETA
          const eta = new Date(Date.now() + route.duration * 1000);
          const etaStr = eta.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

          // Calories: ~0.04 cal/m walking (rough average)
          const calories = Math.round(route.distance * 0.04);

          // Turn-by-turn steps
          const leg = route.legs[0];
          const steps = (leg?.steps ?? [])
            .filter((s: any) => s.maneuver?.instruction)
            .map((s: any) => ({
              instruction: s.maneuver.instruction,
              distM: Math.round(s.distance),
              street: s.name || "",
            }));

          setNavRoute({
            type: "Feature" as const,
            geometry: route.geometry,
            properties: {},
          });
          setNavInfo({
            distM: Math.round(route.distance),
            walkMins,
            eta: etaStr,
            calories,
            steps,
            nextStep: steps[0]?.instruction ?? "Head toward the base",
          });
        }
      } catch {
        if (!cancelled) {
          setNavRoute({
            type: "Feature" as const,
            geometry: {
              type: "LineString",
              coordinates: [[userLon, userLat], [navTarget.lon, navTarget.lat]],
            },
            properties: {},
          });
          const d = distanceM(userLat, userLon, navTarget.lat, navTarget.lon);
          const walkMins = Math.round(d / 80);
          const eta = new Date(Date.now() + walkMins * 60000);
          setNavInfo({
            distM: Math.round(d),
            walkMins,
            eta: eta.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
            calories: Math.round(d * 0.04),
            steps: [],
            nextStep: "Head toward the base",
          });
        }
      }
    };
    fetchRoute();
    return () => { cancelled = true; };
  }, [navTarget?.id, userLat, userLon]);

  // ── Walking radius isochrone — shows 5/10 min walkable area ──────────
  useEffect(() => {
    if (!userLat || !userLon || !MAPBOX_TOKEN) { setWalkRadiusGeoJson(null); return; }
    let cancelled = false;
    const fetchIsochrone = async () => {
      try {
        const url =
          `https://api.mapbox.com/isochrone/v1/mapbox/walking/` +
          `${userLon},${userLat}?contours_minutes=5,10&polygons=true` +
          `&access_token=${MAPBOX_TOKEN}`;
        const res = await fetch(url);
        const data = await res.json();
        if (!cancelled && data.features) {
          setWalkRadiusGeoJson(data);
        }
      } catch {}
    };
    fetchIsochrone();
    return () => { cancelled = true; };
  }, [
    // Re-fetch when player moves ~200m (round to 3dp ≈ 111m grid)
    userLat ? Math.round(userLat * 1000) : null,
    userLon ? Math.round(userLon * 1000) : null,
  ]);

  // Auto-navigate during FTUE — find nearest capturable base
  useEffect(() => {
    if (ftueStep < 1 || ftueStep > 3 || !userLat || !userLon || bases.length === 0) return;
    const today = new Date().toLocaleDateString("en-CA"); // local date
    const capturable = bases.filter(
      (b) =>
        b.captured_by !== player?.id &&
        !(player?.team_id && b.team_id === player.team_id) &&
        b.fortified_until !== today
    );
    if (capturable.length === 0) return;
    let best: Base | null = null;
    let bestDist = Infinity;
    for (const b of capturable) {
      const d = distanceM(userLat, userLon, b.lat, b.lon);
      if (d < bestDist) { bestDist = d; best = b; }
    }
    if (best && best.id !== navTarget?.id) setNavTarget(best);
  }, [ftueStep, bases, userLat, userLon]);

  // Clear nav when FTUE completes
  useEffect(() => {
    if (ftueStep >= 4 && navTarget) clearNav();
  }, [ftueStep]);

  // Auto-arrive: clear nav + open base panel when within 100m of target
  useEffect(() => {
    if (!navTarget || !userLat || !userLon) return;
    const d = distanceM(userLat, userLon, navTarget.lat, navTarget.lon);
    if (d <= 100) {
      setSelectedBase(navTarget);
      clearNav();
    }
  }, [userLat, userLon, navTarget?.id]);

  // Live bearing to nav target (for arrow display)
  const navBearing = React.useMemo(() => {
    if (!navTarget || !userLat || !userLon) return null;
    const deg = bearing(userLat, userLon, navTarget.lat, navTarget.lon);
    const d = distanceM(userLat, userLon, navTarget.lat, navTarget.lon);
    return { deg, arrow: arrowChar(deg), distM: Math.round(d) };
  }, [navTarget, userLat, userLon]);

  const navGeoJson = React.useMemo(() => {
    if (!navRoute) return { type: "FeatureCollection" as const, features: [] };
    return { type: "FeatureCollection" as const, features: [navRoute] };
  }, [navRoute]);

  // Capture run planned route (separate from nav route)
  const captureRunGeoJson = React.useMemo(() => {
    if (!captureRunRoute || captureRunRoute.length < 2)
      return { type: "FeatureCollection" as const, features: [] };
    return {
      type: "FeatureCollection" as const,
      features: [{
        type: "Feature" as const,
        geometry: { type: "LineString" as const, coordinates: captureRunRoute },
        properties: {},
      }],
    };
  }, [captureRunRoute]);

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

    // Solo player corridors — all solo players (no team_id, but has captured_by)
    const bySolo = new Map<string, Base[]>();
    for (const b of bases) {
      if (b.team_id || !b.captured_by) continue; // skip team bases and neutral
      const arr = bySolo.get(b.captured_by) ?? [];
      arr.push(b);
      bySolo.set(b.captured_by, arr);
    }
    for (const [, soloBases] of bySolo) {
      for (let i = 0; i < soloBases.length; i++) {
        for (let j = i + 1; j < soloBases.length; j++) {
          const a = soloBases[i], bx = soloBases[j];
          if (distM(a, bx) <= CORRIDOR_RADIUS) {
            const size = allTeamsCorridorMap.get(a.id)?.size ?? 2;
            const soloColor = a.team_color ?? C.BRAND_GREEN;
            lineFeatures.push({
              type: "Feature",
              id: `corridor-solo-${a.id}-${bx.id}`,
              geometry: { type: "LineString", coordinates: [[a.lon, a.lat], [bx.lon, bx.lat]] },
              properties: { color: soloColor, component_size: size },
            });
            const ring = makeBand(a.lat, a.lon, bx.lat, bx.lon);
            if (ring.length) {
              zoneFeatures.push({
                type: "Feature",
                id: `zone-solo-${a.id}-${bx.id}`,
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
  }, [bases, player?.team_id, player?.id, allTeamsCorridorMap]);

  const geoJsonCorridors = corridorFeatures.lines;
  const geoJsonCorridorZones = corridorFeatures.zones;

  // Zig-zag defensive perimeter rings for fortified bases.
  // Each ring is a closed sawtooth LineString orbiting the base — reads as a
  // barricade without obscuring the circle color underneath.
  // Inner radius 24m / outer radius 38m gives clear teeth at street-level zoom.
  const geoJsonFortified = React.useMemo(() => {
    const todayStr = new Date().toLocaleDateString("en-CA"); // local date (matches server + BasePanelSheet)
    const TEETH = 10;
    const INNER_M = 24;
    const OUTER_M = 38;

    const features = bases
      .filter((b) =>
        b.fortified_until === todayStr ||
        (b.captured_at && new Date(b.captured_at).toLocaleDateString("en-CA") === todayStr)
      )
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
    <View style={styles.hud} accessibilityRole="summary" accessibilityLabel="Game status">
      {playerRank > 0 && (
        <>
          <View style={styles.hudRow}>
            <Text style={styles.hudLabel}>Rank</Text>
            <Text style={[styles.hudValue, playerRank <= 3 && { color: "#FFD700" }]}>
              #{playerRank}
            </Text>
          </View>
          <View style={styles.hudDivider} />
        </>
      )}
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Tokens</Text>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.hudValue}>{`${player?.capture_tokens ?? 0}/5`}</Text>
          {tokenCountdown ? (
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
      <View style={styles.hudRow}>
        <Text style={styles.hudLabel}>Day Streak</Text>
        <Text style={[styles.hudValue, (player?.daily_streak ?? 0) >= 3 && { color: "#FFD700" }]}>
          {(player?.daily_streak ?? 0) > 0
            ? `${player!.daily_streak}d${(player!.daily_streak ?? 0) >= 3 ? " 🔥" : ""}`
            : "—"}
        </Text>
      </View>
      <View style={styles.hudDivider} />
      <Pressable style={styles.hudRow} onPress={() => setSeasonInfoVisible(true)} hitSlop={4} accessibilityLabel={`Season info, ${player?.season_points ?? 0} points, ${seasonDaysLeft} days left`} accessibilityRole="button">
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
    <Pressable style={styles.tutorialBtn} onPress={() => setTutorialVisible(true)} hitSlop={8} accessibilityLabel="How to play" accessibilityRole="button">
      <Text style={styles.tutorialBtnText}>?</Text>
    </Pressable>
  );

  const activityButton = (
    <Pressable style={styles.activityBtn} onPress={() => { setActivityVisible(true); setUnreadBadge(0); }} hitSlop={8} accessibilityLabel={`Notifications${unreadBadge > 0 ? `, ${unreadBadge} unread` : ""}`} accessibilityRole="button">
      <Text style={styles.activityBtnText}>🔔</Text>
      {unreadBadge > 0 && (
        <View style={styles.unreadBadge}>
          <Text style={styles.unreadBadgeText}>{unreadBadge > 9 ? "9+" : unreadBadge}</Text>
        </View>
      )}
    </Pressable>
  );

  const [risingWalkTimes, setRisingWalkTimes] = useState<Map<string, number>>(new Map());

  const handleOpenRising = async () => {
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

    // Fetch walking times via Matrix API (non-blocking — UI shows immediately)
    if (userLat && userLon && MAPBOX_TOKEN && rising.length > 0) {
      try {
        const coords = [`${userLon},${userLat}`, ...rising.map((b) => `${b.lon},${b.lat}`)].join(";");
        const url = `https://api.mapbox.com/directions-matrix/v1/mapbox/walking/${coords}?sources=0&access_token=${MAPBOX_TOKEN}`;
        const res = await fetch(url);
        const data = await res.json();
        if (data.durations && data.durations[0]) {
          const times = new Map<string, number>();
          rising.forEach((b, i) => {
            const secs = data.durations[0][i + 1];
            if (secs != null) times.set(b.id, Math.round(secs / 60));
          });
          setRisingWalkTimes(times);
        }
      } catch {}
    }
  };

  const risingButton = (
    <Pressable style={styles.risingBtn} onPress={handleOpenRising} hitSlop={8} accessibilityLabel="Rising targets — highest value enemy bases" accessibilityRole="button">
      <Text style={styles.risingBtnText}>🎯</Text>
    </Pressable>
  );

  const risingSheet = (
    <Modal transparent animationType="slide" visible={risingVisible} onRequestClose={() => setRisingVisible(false)}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)" }} onPress={() => setRisingVisible(false)} />
      <View style={[styles.risingSheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
        <View style={styles.risingHeader}>
          <Text style={styles.risingTitle}>Rising Targets</Text>
          <Pressable onPress={() => setRisingVisible(false)} hitSlop={12}>
            <Text style={styles.risingClose}>✕</Text>
          </Pressable>
        </View>
      <Text style={styles.risingSub}>Enemy-held · highest bounty first · walk times</Text>
      <FlatList
        data={risingBases}
        keyExtractor={(b) => b.id}
        style={{ maxHeight: 340 }}
        renderItem={({ item: b }) => {
          const walkMin = risingWalkTimes.get(b.id);
          return (
            <Pressable
              style={styles.risingRow}
              onPress={() => { setRisingVisible(false); setSelectedBase(b); }}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.risingName}>{b.name}</Text>
                <Text style={styles.risingMeta}>
                  {b.type}
                  {walkMin != null ? ` · ${walkMin} min walk` : ""}
                </Text>
              </View>
              <Text style={styles.risingBonus}>+{b.capture_bonus_pts}</Text>
              <Pressable
                style={styles.risingGoBtn}
                onPress={() => { setRisingVisible(false); setNavTarget(b); }}
                hitSlop={8}
              >
                <Text style={styles.risingGoBtnText}>Go</Text>
              </Pressable>
            </Pressable>
          );
        }}
        ListEmptyComponent={<Text style={styles.risingEmpty}>No enemy-held bases — you're dominating</Text>}
      />
    </View>
    </Modal>
  );

  // Location-off banner — without GPS the map is a silent dead end.
  const [locationPromptBusy, setLocationPromptBusy] = useState(false);
  const handleEnableLocation = useCallback(async () => {
    if (locationPromptBusy) return;
    setLocationPromptBusy(true);
    try {
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted" && !canAskAgain) {
        // Permanently denied — the OS settings screen is the only path left.
        Linking.openSettings();
      }
    } finally {
      setLocationPromptBusy(false);
    }
  }, [locationPromptBusy]);

  const locationBanner = userLat == null && (
    <Pressable style={styles.locationBanner} onPress={handleEnableLocation} accessibilityRole="button" accessibilityLabel="Enable location to play">
      <Text style={styles.locationBannerIcon}>📍</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.locationBannerTitle}>Enable location to play</Text>
        <Text style={styles.locationBannerSub}>Terra finds real bases near you — tap to turn on GPS</Text>
      </View>
    </Pressable>
  );

  // New-season banner — the monthly reset is the retention engine; make day 1
  // feel like a land rush instead of an unexplained empty map.
  const [seasonBannerDismissed, setSeasonBannerDismissed] = useState(false);
  const isResetDay = new Date().getDate() === 1;
  const seasonBanner = isResetDay && !seasonBannerDismissed && ftueStep >= 5 && (
    <View style={styles.seasonBanner}>
      <Text style={styles.seasonBannerIcon}>🚩</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.seasonBannerTitle}>New season — the map is reset!</Text>
        <Text style={styles.seasonBannerSub}>Every base is neutral. Claim territory before anyone else.</Text>
      </View>
      <Pressable onPress={() => setSeasonBannerDismissed(true)} hitSlop={12} accessibilityLabel="Dismiss" accessibilityRole="button">
        <Text style={styles.seasonBannerClose}>✕</Text>
      </Pressable>
    </View>
  );

  const anonBanner = !player?.username && ftueStep >= 5 && (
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
            <Pressable
              style={[
                styles.baseRow,
                b.is_ghost && { opacity: 0.5 },
                lostBaseIds.has(b.id) && styles.baseRowLost,
              ]}
              onPress={() => setSelectedBase(b)}
              accessibilityLabel={`${b.name}, ${b.team_name ?? "Neutral"}, ${b.type}${b.is_stronghold ? ", Stronghold" : ""}`}
              accessibilityRole="button"
            >
              <View style={[
                styles.dot,
                { backgroundColor: b.team_color ?? NEUTRAL_COLOR },
              ]} />
              <View style={styles.baseInfo}>
                <Text style={styles.baseName}>
                  {b.name}
                  {b.is_stronghold ? " ⭐" : ""}
                  {b.is_lucky      ? " ⭐" : ""}
                  {b.is_koth       ? " 👑" : ""}
                  {b.is_ghost      ? " 👻" : ""}
                  {b.has_bounty    ? " 🎯" : ""}
                </Text>
                <Text style={styles.baseMeta}>
                  {b.team_name ?? "Neutral"} · {b.type}
                </Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={
            <View style={{ alignItems: "center", paddingTop: 32 }}>
              {basesGenerating ? (
                <>
                  <ActivityIndicator color="#00E676" size="small" style={{ marginBottom: 12 }} />
                  <Text style={styles.empty}>Discovering bases in your area...</Text>
                  <Text style={[styles.empty, { fontSize: 12, color: "#555", marginTop: 4 }]}>
                    This takes about 30 seconds for a new region
                  </Text>
                </>
              ) : (
                <Text style={styles.empty}>
                  {player?.city_id ? "No bases found nearby" : "Enable location to find bases"}
                </Text>
              )}
            </View>
          }
        />
        {locationBanner}
        {seasonBanner}
        {hudTokens}
        {tutorialButton}
        {liveSelectedBase && (
          <BasePanelSheet
            base={liveSelectedBase}
            onClose={() => setSelectedBase(null)}
            onCapture={() => handleStartCapture(liveSelectedBase)}
            onFortify={() => handleFortify(liveSelectedBase)}
            onVisit={() => handleVisit(liveSelectedBase)}
            onNavigate={() => setNavTarget(liveSelectedBase)}
            playerLat={userLat}
            playerLon={userLon}
            gpsAccuracy={gpsAccuracy}
            playerTeamId={player?.team_id ?? null}
            playerId={player?.id ?? null}
            isPremium={player?.is_premium ?? false}
            captureTokens={player?.capture_tokens ?? 0}
            canRevenge={canRevengeSelected}
            isVisiting={activeVisitIds.has(liveSelectedBase.id)}
            corridorInfo={allTeamsCorridorMap.get(liveSelectedBase.id)}
            corridorBaseDetails={corridorAnalytics?.baseDetails}
            corridorWhatIfMult={corridorAnalytics?.whatIfMult}
            corridorNearbyTargets={corridorAnalytics?.nearbyTargets}
          />
        )}
        <View style={styles.devBanner}>
          <Text style={styles.devBannerText}>
            Map view requires a dev build — use the list above to test captures
          </Text>
        </View>
        {risingButton}
        {risingSheet}
        {activityButton}
        <TutorialModal visible={tutorialVisible} onClose={() => setTutorialVisible(false)} />
        <SeasonInfoSheet
          visible={seasonInfoVisible}
          daysLeft={seasonDaysLeft}
          seasonPoints={player?.season_points ?? 0}
          onClose={() => setSeasonInfoVisible(false)}
        />
        <ActivityFeed visible={activityVisible} onClose={() => setActivityVisible(false)} />
        <ShareCard moment={shareMoment} onClose={() => setShareMoment(null)} />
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
        is_stronghold: b.is_stronghold ? 1 : 0,
        in_corridor: corridorBaseIds.has(b.id) ? 1 : 0,
        corridor_size: allTeamsCorridorMap.get(b.id)?.size ?? 0,
        is_ghost: (b.is_ghost ?? false) ? 1 : 0,
        is_lucky: (b.is_lucky ?? false) ? 1 : 0,
        is_koth: (b.is_koth ?? false) ? 1 : 0,
        has_bounty: (b.has_bounty ?? false) ? 1 : 0,
        consecutive_days: b.consecutive_days ?? 0,
        is_owned: ((player?.team_id && b.team_id === player.team_id) || b.captured_by === player?.id) ? 1 : 0,
        is_lost: lostBaseIds.has(b.id) ? 1 : 0,
      },
    })),
  }), [bases, corridorBaseIds, allTeamsCorridorMap, player?.team_id, player?.id, lostBaseIds]);

  return (
    <View style={styles.container}>
      {basesGenerating && bases.length === 0 && (
        <View style={styles.generatingBanner}>
          <ActivityIndicator color="#00E676" size="small" />
          <Text style={styles.generatingText}>Discovering bases in your area...</Text>
        </View>
      )}
      <MapboxGL.MapView
        style={styles.map}
        styleURL="mapbox://styles/mapbox/dark-v11"
        logoEnabled={true}
        logoPosition={{ bottom: 8, right: 8 }}
        attributionEnabled={true}
        attributionPosition={{ bottom: 8, right: 48 }}
      >
        {/* Camera — 3D follow mode during navigation, normal overview otherwise */}
        {navTarget && navMode3D ? (
          <MapboxGL.Camera
            followUserLocation
            followUserMode="compass"
            followZoomLevel={17.5}
            followPitch={60}
            animationMode="flyTo"
            animationDuration={500}
          />
        ) : (
          <MapboxGL.Camera
            centerCoordinate={[userLon ?? -122.1430, userLat ?? 37.4419]}
            zoomLevel={14}
            animationMode="flyTo"
            animationDuration={0}
          />
        )}
        {/* Player location — arrow puck when navigating, normal dot otherwise */}
        {navTarget ? (
          <>
            <MapboxGL.UserLocation visible={false} />
            {userLat != null && userLon != null && (
              <MapboxGL.MarkerView
                id="player-puck"
                coordinate={[userLon, userLat]}
                anchor={{ x: 0.5, y: 0.5 }}
              >
                <View style={[
                  styles.playerPuck,
                  { transform: [{ rotate: `${heading ?? 0}deg` }] },
                ]}>
                  <View style={styles.playerPuckArrow} />
                  <View style={styles.playerPuckDot} />
                </View>
              </MapboxGL.MarkerView>
            )}
          </>
        ) : (
          <MapboxGL.UserLocation visible animated />
        )}

        {/* Corridor territory zones — 2D filled bands rendered below everything else.
            Low opacity so overlapping teams both show through (natural contested-area look).
            Band is 110m wide (55m each side), representing the walkable territory strip. */}
        {/* Capture run planned route — orange dashed line */}
        {captureRunRoute && captureRunRoute.length >= 2 && (
          <MapboxGL.ShapeSource id="capture-run-source" shape={captureRunGeoJson}>
            <MapboxGL.LineLayer
              id="capture-run-glow"
              style={{
                lineColor: "#FF9800",
                lineWidth: 12,
                lineOpacity: 0.15,
                lineBlur: 4,
                lineCap: "round",
              }}
            />
            <MapboxGL.LineLayer
              id="capture-run-line"
              style={{
                lineColor: "#FF9800",
                lineWidth: 4,
                lineOpacity: 0.8,
                lineDasharray: [3, 2],
                lineCap: "round",
              }}
            />
          </MapboxGL.ShapeSource>
        )}

        {/* Walking radius isochrone — 5min (inner) and 10min (outer) walkable area */}
        {walkRadiusGeoJson && (
          <MapboxGL.ShapeSource id="walk-radius-source" shape={walkRadiusGeoJson}>
            <MapboxGL.FillLayer
              id="walk-radius-fill"
              style={{
                fillColor: ["case",
                  ["==", ["get", "contour"], 5], "#4CAF50",
                  "#4CAF50",
                ],
                fillOpacity: ["case",
                  ["==", ["get", "contour"], 5], 0.06,
                  0.03,
                ],
              }}
            />
            <MapboxGL.LineLayer
              id="walk-radius-outline"
              style={{
                lineColor: "#4CAF50",
                lineWidth: 1,
                lineOpacity: ["case",
                  ["==", ["get", "contour"], 5], 0.3,
                  0.15,
                ],
                lineDasharray: [4, 4],
              }}
            />
          </MapboxGL.ShapeSource>
        )}

        {/* Walking navigation route — dashed line from player to target base */}
        {navRoute && (
          <MapboxGL.ShapeSource id="nav-route-source" shape={navGeoJson}>
            <MapboxGL.LineLayer
              id="nav-route-line"
              style={{
                lineColor: C.BRAND_GREEN,
                lineWidth: ["interpolate", ["linear"], ["zoom"], 14, 4, 17, 8],
                lineOpacity: 0.9,
                lineCap: "round",
              }}
            />
            <MapboxGL.LineLayer
              id="nav-route-glow"
              style={{
                lineColor: C.BRAND_GREEN,
                lineWidth: ["interpolate", ["linear"], ["zoom"], 14, 14, 17, 24],
                lineOpacity: 0.2,
                lineBlur: 6,
                lineCap: "round",
              }}
            />
          </MapboxGL.ShapeSource>
        )}

        <MapboxGL.ShapeSource id="corridor-zones-source" shape={geoJsonCorridorZones}>
          <MapboxGL.FillLayer
            id="corridor-zones-fill"
            style={{
              fillColor: ["get", "color"],
              fillOpacity: ["case",
                [">=", ["get", "component_size"], 4], 0.22,
                ["==", ["get", "component_size"], 3], 0.16,
                0.10,
              ],
            }}
          />
        </MapboxGL.ShapeSource>

        {/* Fortified base zig-zag rings — sawtooth perimeter, ice-blue, above zone fill. */}
        <MapboxGL.ShapeSource id="fortified-source" shape={geoJsonFortified}>
          <MapboxGL.LineLayer
            id="fortified-zigzag"
            style={{
              lineColor: C.FORTIFY_BLUE,
              lineWidth: ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 1.8, 17, 2.5],
              lineOpacity: ["interpolate", ["linear"], ["zoom"], 11, 0.65, 13, 0.85, 17, 1.0],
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
            filter={["==", ["get", "is_stronghold"], 1]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 4, 13, 14, 15, 22, 17, 28],
              circleColor: "#FFD700",
              circleOpacity: 0.3,
            }}
          />
          {/* Corridor membership ring — color/size matches corridor tier */}
          <MapboxGL.CircleLayer
            id="bases-corridor-ring"
            filter={["==", ["get", "in_corridor"], 1]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 3, 13, 13, 15, 20, 17, 26],
              circleColor: ["case", [">=", ["get", "corridor_size"], 4], "#FFD700", ["==", ["get", "corridor_size"], 3], "#FF9800", "#FFFFFF"],
              circleOpacity: ["case", [">=", ["get", "corridor_size"], 4], 0.25, ["==", ["get", "corridor_size"], 3], 0.2, 0.15],
              circleStrokeWidth: ["interpolate", ["linear"], ["zoom"], 10, 0.5, 14, 1.5, 16, 2],
              circleStrokeColor: ["case", [">=", ["get", "corridor_size"], 4], "#FFD700", ["==", ["get", "corridor_size"], 3], "#FF9800", "#FFFFFF"],
              circleStrokeOpacity: ["case", [">=", ["get", "corridor_size"], 4], 0.8, ["==", ["get", "corridor_size"], 3], 0.7, 0.5],
            }}
          />
          {/* Stronghold progress ring — gold stroke that brightens as base approaches Day 7.
              Only shown for owned bases (player's team or solo capture) that are mid-streak. */}
          <MapboxGL.CircleLayer
            id="bases-progress-ring"
            filter={["all",
              ["==", ["get", "is_owned"], 1],
              [">", ["get", "consecutive_days"], 0],
              ["<", ["get", "consecutive_days"], 7],
            ]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 3.5, 13, 12, 15, 19, 17, 24],
              circleColor: "transparent",
              circleOpacity: 0,
              circleStrokeWidth: ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 2, 16, 3],
              circleStrokeColor: "#FFD700",
              circleStrokeOpacity: ["interpolate", ["linear"],
                ["get", "consecutive_days"],
                1, 0.2,
                3, 0.4,
                5, 0.6,
                6, 0.8,
              ],
            }}
          />
          <MapboxGL.CircleLayer
            id="bases-fill"
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 2, 13, 10, 15, 16, 17, 20],
              circleColor: ["get", "color"],
              // Ghost bases render at low opacity; all others at full opacity.
              circleOpacity: ["case", ["==", ["get", "is_ghost"], 1], 0.4, 0.92],
              circleStrokeWidth: ["interpolate", ["linear"], ["zoom"], 10, 0.5, 14, 1.5, 16, 2],
              circleStrokeColor: "#FFFFFF",
              circleStrokeOpacity: ["case", ["==", ["get", "is_ghost"], 1], 0.15, 0.6],
            }}
          />
          {/* Lucky base pulsing glow — larger, lower opacity star-yellow ring */}
          <MapboxGL.CircleLayer
            id="bases-lucky-glow"
            filter={["==", ["get", "is_lucky"], 1]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 6, 13, 18, 15, 26, 17, 32],
              circleColor: "#FFD700",
              circleOpacity: 0.35,
              circleBlur: 1,
            }}
          />
          {/* Bounty base indicator — red accent ring */}
          <MapboxGL.CircleLayer
            id="bases-bounty-ring"
            filter={["==", ["get", "has_bounty"], 1]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 5, 13, 16, 15, 24, 17, 30],
              circleColor: "transparent",
              circleOpacity: 0,
              circleStrokeWidth: ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 2.5, 16, 3],
              circleStrokeColor: "#FF4444",
              circleStrokeOpacity: 0.9,
            }}
          />
          {/* Lost base alert — red pulse for bases taken since last session */}
          <MapboxGL.CircleLayer
            id="bases-lost-pulse"
            filter={["==", ["get", "is_lost"], 1]}
            style={{
              circleRadius: ["interpolate", ["linear"], ["zoom"], 10, 8, 13, 22, 15, 30, 17, 36],
              circleColor: "#FF0000",
              circleOpacity: 0.3,
              circleBlur: 1.5,
            }}
          />
          {/* KOTH crown — GL-native SymbolLayer (no bridge overhead) */}
          <MapboxGL.SymbolLayer
            id="bases-koth-icon"
            filter={["==", ["get", "is_koth"], 1]}
            style={{
              textField: "👑",
              textSize: ["interpolate", ["linear"], ["zoom"], 10, 8, 13, 16, 15, 22, 17, 28],
              textAllowOverlap: true,
              textOffset: [0, -1.2],
            }}
          />
          {/* Lucky star — GL-native SymbolLayer */}
          <MapboxGL.SymbolLayer
            id="bases-lucky-icon"
            filter={["==", ["get", "is_lucky"], 1]}
            style={{
              textField: "⭐",
              textSize: ["interpolate", ["linear"], ["zoom"], 10, 8, 13, 16, 15, 22, 17, 28],
              textAllowOverlap: true,
              textOffset: [0, -1.2],
            }}
          />
        </MapboxGL.ShapeSource>

      </MapboxGL.MapView>

      {locationBanner}
      {seasonBanner}
      {hudTokens}

      {/* Navigation card — hidden during FTUE (guide banner handles it) */}
      {navTarget && ftueStep >= 5 && (
        <View style={styles.navCard}>
          <Pressable style={styles.navCardClose} onPress={clearNav} hitSlop={12}>
            <Text style={styles.navCardCloseText}>✕</Text>
          </Pressable>

          {/* Top: large arrow + next instruction */}
          <View style={styles.navCardTop}>
            <View style={styles.navArrowCircle}>
              <Text style={styles.navArrowText}>
                {navBearing ? navBearing.arrow : "•"}
              </Text>
            </View>
            <View style={styles.navCardTopText}>
              <Text style={styles.navCardNextStep} numberOfLines={1}>
                {navInfo?.nextStep ?? "Calculating route..."}
              </Text>
              <Text style={styles.navCardDist}>
                {navBearing
                  ? navBearing.distM >= 1000
                    ? `${(navBearing.distM / 1000).toFixed(1)} km away`
                    : `${navBearing.distM}m away`
                  : ""}
              </Text>
            </View>
          </View>

          {/* Bottom: stats row */}
          {navInfo && (
            <View style={styles.navCardStats}>
              <Text style={styles.navCardStat}>
                {navInfo.walkMins} min
              </Text>
              <Text style={styles.navCardStatDot}>·</Text>
              <Text style={styles.navCardStat}>
                {navInfo.distM >= 1000
                  ? `${(navInfo.distM / 1000).toFixed(1)} km`
                  : `${navInfo.distM}m`}
              </Text>
              <Text style={styles.navCardStatDot}>·</Text>
              <Text style={styles.navCardStat}>ETA {navInfo.eta}</Text>
              <Text style={styles.navCardStatDot}>·</Text>
              <Text style={styles.navCardStat}>{navInfo.calories} cal</Text>
            </View>
          )}

          {/* Destination + 3D toggle */}
          <View style={styles.navCardBottom}>
            <Text style={styles.navCardDest} numberOfLines={1}>{navTarget.name}</Text>
            <Pressable
              style={[styles.navMode3DBtn, navMode3D && styles.navMode3DBtnActive]}
              onPress={() => setNavMode3D((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ selected: navMode3D }}
              accessibilityLabel={navMode3D ? "Exit 3D follow mode" : "Enter 3D follow mode"}
            >
              <Text style={[styles.navMode3DText, navMode3D && styles.navMode3DTextActive]}>
                {navMode3D ? "Exit 3D" : "3D"}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {liveSelectedBase && (
        <BasePanelSheet
          base={liveSelectedBase}
          onClose={() => setSelectedBase(null)}
          onCapture={() => handleStartCapture(liveSelectedBase)}
          onFortify={() => handleFortify(liveSelectedBase)}
          onVisit={() => handleVisit(liveSelectedBase)}
          onNavigate={() => setNavTarget(liveSelectedBase)}
          playerLat={userLat}
          playerLon={userLon}
          gpsAccuracy={gpsAccuracy}
          playerTeamId={player?.team_id ?? null}
          playerId={player?.id ?? null}
          isPremium={player?.is_premium ?? false}
          captureTokens={player?.capture_tokens ?? 0}
          canRevenge={canRevengeSelected}
          isVisiting={activeVisitIds.has(liveSelectedBase.id)}
          corridorInfo={allTeamsCorridorMap.get(liveSelectedBase.id)}
          corridorBaseDetails={corridorAnalytics?.baseDetails}
          corridorWhatIfMult={corridorAnalytics?.whatIfMult}
          corridorNearbyTargets={corridorAnalytics?.nearbyTargets}
        />
      )}
      {ftueStep >= 1 && ftueStep < 5 && <FtueOverlay />}
      {anonBanner}
      {tutorialButton}
      {activityButton}
      <TutorialModal visible={tutorialVisible} onClose={() => setTutorialVisible(false)} />
      <SeasonInfoSheet
        visible={seasonInfoVisible}
        daysLeft={seasonDaysLeft}
        seasonPoints={player?.season_points ?? 0}
        onClose={() => setSeasonInfoVisible(false)}
      />
      <ActivityFeed visible={activityVisible} onClose={() => setActivityVisible(false)} />
      <ShareCard moment={shareMoment} onClose={() => setShareMoment(null)} />
      {/* Bottom buttons row */}
      <Pressable
        style={styles.plannerBtn}
        onPress={() => setPlannerVisible(true)}
        hitSlop={8}
        accessibilityLabel="Plan a capture run"
        accessibilityRole="button"
      >
        <Text style={styles.plannerBtnText}>🗺️</Text>
      </Pressable>

      <CaptureRunPlanner
        visible={plannerVisible}
        bases={bases}
        playerLat={userLat}
        playerLon={userLon}
        playerId={player?.id ?? null}
        playerTeamId={player?.team_id ?? null}
        onClose={() => setPlannerVisible(false)}
        onStartRun={(coords, runBases) => {
          setCaptureRunRoute(coords);
          // Navigate to first base in the run
          if (runBases.length > 0) setNavTarget(runBases[0]);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.BG_PRIMARY, paddingTop: 56 },
  map: { flex: 1 },
  generatingBanner: {
    position: "absolute",
    top: 100,
    left: 20,
    right: 20,
    zIndex: 100,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#1A2A1A",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#00E67644",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  generatingText: {
    color: "#00E676",
    fontSize: 14,
    fontWeight: "600",
  },
  locationBanner: {
    position: "absolute",
    top: 150,
    left: 20,
    right: 20,
    zIndex: 100,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#2A1A00",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.ORANGE + "66",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  locationBannerIcon: { fontSize: 22 },
  locationBannerTitle: { color: "#FFB74D", fontSize: 14, fontWeight: "700" },
  locationBannerSub: { color: "#CC9A66", fontSize: 12, marginTop: 2 },
  seasonBanner: {
    position: "absolute",
    top: 100,
    left: 20,
    right: 20,
    zIndex: 99,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#0A1A0A",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.BRAND_GREEN + "66",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  seasonBannerIcon: { fontSize: 22 },
  seasonBannerTitle: { color: C.BRAND_GREEN, fontSize: 14, fontWeight: "700" },
  seasonBannerSub: { color: "#7BAE7B", fontSize: 12, marginTop: 2 },
  seasonBannerClose: { color: "#557755", fontSize: 16, fontWeight: "600" },
  hud: {
    position: "absolute",
    top: 56,
    right: 16,
    backgroundColor: "rgba(6,6,6,0.92)",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minWidth: 130,
    borderWidth: 1,
    borderColor: C.BRAND_GREEN + "22",
  },
  hudRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 3,
  },
  hudLabel: { color: C.TEXT_SECONDARY, fontSize: 11, fontWeight: "500" },
  hudLabelTappable: { color: "#AAAAAA" },
  hudValue: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  hudDivider: { height: 1, backgroundColor: C.BRAND_GREEN + "15", marginVertical: 2 },
  tutorialBtn: {
    position: "absolute",
    bottom: 52,
    left: 16,
    backgroundColor: "rgba(6,6,6,0.88)",
    borderRadius: 20,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  tutorialBtnText: { color: "#AAAAAA", fontSize: 16, fontWeight: "700" },
  hudCountdown: { color: C.TEXT_TERTIARY, fontSize: 11, marginTop: 1 },
  risingBtn: {
    position: "absolute",
    bottom: 52,
    right: 16,
    backgroundColor: "rgba(26,10,0,0.88)",
    borderRadius: 20,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.ORANGE + "44",
  },
  risingBtnText: { fontSize: 18 },
  risingSheet: {
    position: "absolute",
    bottom: 0, left: 0, right: 0,
    backgroundColor: C.BG_ELEVATED,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
  },
  risingHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  risingTitle: { color: "#FFF", fontSize: 20, fontWeight: "700" },
  risingClose: { color: "#666", fontSize: 18 },
  risingSub: { color: "#666", fontSize: 12, marginBottom: 12 },
  risingRow: {
    flexDirection: "row", alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#222",
  },
  risingName: { color: "#FFF", fontSize: 15, fontWeight: "600" },
  risingMeta: { color: "#666", fontSize: 12, marginTop: 2 },
  risingBonus: { color: C.GOLD, fontSize: 16, fontWeight: "700", marginRight: 8 },
  risingGoBtn: {
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  risingGoBtnText: { color: "#000", fontSize: 13, fontWeight: "700" },
  risingEmpty: { color: "#555", textAlign: "center", paddingVertical: 20 },
  fallbackTitle: { color: "#FFF", fontSize: 24, fontWeight: "800", paddingHorizontal: 20, marginBottom: 4 },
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
  baseName: { color: "#FFF", fontSize: 16, fontWeight: "600" },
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
    bottom: 96, // above the ?, 🔔, 🗺️ button row (bottom: 52, height 34)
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
  activityBtn: {
    position: "absolute",
    bottom: 52,
    left: 58,
    backgroundColor: "rgba(6,6,6,0.88)",
    borderRadius: 20,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  activityBtnText: { fontSize: 18 },
  unreadBadge: {
    position: "absolute",
    top: -4,
    right: -4,
    backgroundColor: C.RED,
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  unreadBadgeText: { color: "#FFF", fontSize: 10, fontWeight: "800" },
  plannerBtn: {
    position: "absolute",
    bottom: 52,
    left: 100,
    backgroundColor: "rgba(6,6,6,0.88)",
    borderRadius: 20,
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  plannerBtnText: { fontSize: 18 },
  baseRowLost: {
    borderLeftWidth: 3,
    borderLeftColor: "#FF3333",
    backgroundColor: "rgba(255,0,0,0.07)",
  },
  // Player location puck — directional arrow
  playerPuck: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  playerPuckArrow: {
    width: 0,
    height: 0,
    borderLeftWidth: 10,
    borderRightWidth: 10,
    borderBottomWidth: 20,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: C.BRAND_GREEN,
    marginBottom: -6,
  },
  playerPuckDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: C.BRAND_GREEN,
    borderWidth: 2,
    borderColor: "#FFF",
  },
  navCard: {
    position: "absolute",
    top: 240,
    left: 16,
    right: 16,
    backgroundColor: "rgba(0,20,10,0.95)",
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: C.BRAND_GREEN + "44",
  },
  navCardClose: { position: "absolute", top: 10, right: 12, zIndex: 1, padding: 4 },
  navCardCloseText: { color: "#666", fontSize: 16, fontWeight: "600" },
  navCardTop: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 10 },
  navArrowCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: C.BRAND_GREEN,
    alignItems: "center",
    justifyContent: "center",
  },
  navArrowText: { color: "#FFF", fontSize: 28, fontWeight: "800" },
  navCardTopText: { flex: 1, paddingRight: 24 },
  navCardNextStep: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  navCardDist: { color: "#888", fontSize: 13, marginTop: 2 },
  navCardStats: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
    marginBottom: 6,
  },
  navCardStat: { color: C.TEXT_SECONDARY, fontSize: 12, fontWeight: "600" },
  navCardStatDot: { color: "#444", fontSize: 12 },
  navCardBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  navCardDest: { color: C.BRAND_GREEN, fontSize: 13, fontWeight: "700", flex: 1 },
  navMode3DBtn: {
    backgroundColor: C.BG_CARD,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.BORDER,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginLeft: 10,
  },
  navMode3DBtnActive: {
    backgroundColor: C.BRAND_GREEN_BG,
    borderColor: C.BRAND_GREEN + "66",
  },
  navMode3DText: { color: C.TEXT_TERTIARY, fontSize: 13, fontWeight: "700" },
  navMode3DTextActive: { color: C.BRAND_GREEN },
});
