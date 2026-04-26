/**
 * FTUE (First Time User Experience) overlay.
 * Steps:
 *  0 → not started
 *  1 → map tooltip ("Tap a base to capture it")
 *  2 → pulsing nearest base + "Walk there"
 *  3 → capture in progress (guided)
 *  4 → celebration + hand-off
 *
 * Account is created after step 4.
 */
import React, { useMemo } from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Base } from "../services/api";
import { useGameStore } from "../store/useGameStore";
import { playersApi } from "../services/api";

interface Props {
  bases: Base[];
  userLat: number | null;
  userLon: number | null;
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function FtueOverlay({ bases, userLat, userLon }: Props) {
  const ftueStep = useGameStore((s) => s.ftueStep);
  const setFtueStep = useGameStore((s) => s.setFtueStep);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const player = useGameStore((s) => s.player);

  const nearestBase = useMemo(() => {
    if (!userLat || !userLon || bases.length === 0) return null;
    return bases.reduce((closest, b) => {
      const d = haversineM(userLat, userLon, b.lat, b.lon);
      const cd = haversineM(userLat, userLon, closest.lat, closest.lon);
      return d < cd ? b : closest;
    });
  }, [bases, userLat, userLon]);

  if (ftueStep === 0) {
    // Auto-start FTUE
    setFtueStep(1);
    return null;
  }

  if (ftueStep === 1) {
    return (
      <View style={styles.tooltip}>
        <Text style={styles.tooltipTitle}>Welcome to Terra</Text>
        <Text style={styles.tooltipBody}>
          Parks around you are bases. Walk to one and capture it to earn points for your team.
        </Text>
        <Pressable style={styles.btn} onPress={() => setFtueStep(2)}>
          <Text style={styles.btnText}>Show me</Text>
        </Pressable>
      </View>
    );
  }

  if (ftueStep === 2 && nearestBase) {
    const dist = userLat && userLon
      ? Math.round(haversineM(userLat, userLon, nearestBase.lat, nearestBase.lon))
      : null;
    return (
      <View style={styles.tooltip}>
        <Text style={styles.tooltipTitle}>🎯 {nearestBase.name}</Text>
        <Text style={styles.tooltipBody}>
          {dist !== null ? `${dist}m away. ` : ""}Walk to this base and tap Capture.
        </Text>
        <Pressable style={styles.btn} onPress={() => setFtueStep(3)}>
          <Text style={styles.btnText}>Got it</Text>
        </Pressable>
      </View>
    );
  }

  if (ftueStep === 4) {
    const handleFinish = async () => {
      // Create account after FTUE
      try {
        const res = await playersApi.createAccount(`Player${Math.floor(Math.random() * 9999)}`);
        const updated = await playersApi.getMe();
        setPlayer(updated);
        setFtueStep(5);  // done
      } catch {
        setFtueStep(5);
      }
    };

    return (
      <View style={styles.celebration}>
        <Text style={styles.celebrationTitle}>First base captured! 🎉</Text>
        <Text style={styles.tooltipBody}>
          You just walked to earn that. Keep capturing bases — hold them to earn points every hour.
        </Text>
        <Pressable style={styles.btn} onPress={handleFinish}>
          <Text style={styles.btnText}>Start playing</Text>
        </Pressable>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  tooltip: {
    position: "absolute",
    bottom: 96,
    left: 16,
    right: 16,
    backgroundColor: "#1A1A1A",
    borderRadius: 16,
    padding: 20,
  },
  celebration: {
    position: "absolute",
    inset: 0,
    backgroundColor: "rgba(0,0,0,0.9)",
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  tooltipTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "700", marginBottom: 8 },
  celebrationTitle: { color: "#4CAF50", fontSize: 24, fontWeight: "800", marginBottom: 12 },
  tooltipBody: { color: "#AAAAAA", fontSize: 15, lineHeight: 22, marginBottom: 16 },
  btn: { backgroundColor: "#4CAF50", borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
