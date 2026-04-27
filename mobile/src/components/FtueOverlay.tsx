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
import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable, TextInput } from "react-native";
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

  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [usernameError, setUsernameError] = useState("");

  const nearestBase = useMemo(() => {
    if (!userLat || !userLon || bases.length === 0) return null;
    return bases.reduce((closest, b) => {
      const d = haversineM(userLat, userLon, b.lat, b.lon);
      const cd = haversineM(userLat, userLon, closest.lat, closest.lon);
      return d < cd ? b : closest;
    });
  }, [bases, userLat, userLon]);

  // Auto-start FTUE after render — never mutate state during render
  useEffect(() => {
    if (ftueStep === 0) setFtueStep(1);
  }, [ftueStep]);

  if (ftueStep === 0) return null;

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

  if (ftueStep === 3) {
    return (
      <View style={styles.tooltip}>
        <View style={styles.tooltipRow}>
          <Text style={styles.tooltipTitle}>Now capture it</Text>
          <Pressable onPress={() => setFtueStep(4)} hitSlop={12}>
            <Text style={styles.tooltipClose}>✕</Text>
          </Pressable>
        </View>
        <Text style={styles.tooltipBody}>
          Tap the highlighted base on the map, then press Capture.
        </Text>
      </View>
    );
  }

  if (ftueStep === 4) {
    // Account already exists — skip username form
    if (player?.username) {
      return (
        <View style={styles.celebration}>
          <Text style={styles.celebrationTitle}>First base captured! 🎉</Text>
          <Text style={styles.tooltipBody}>
            You just walked to earn that. Keep capturing bases — hold them to earn points every hour.
          </Text>
          <Pressable style={styles.btn} onPress={() => setFtueStep(5)}>
            <Text style={styles.btnText}>Keep playing</Text>
          </Pressable>
        </View>
      );
    }

    const handleFinish = async () => {
      const name = username.trim();
      if (!name) { setUsernameError("Enter a username to continue"); return; }
      if (name.length < 3) { setUsernameError("At least 3 characters"); return; }
      setSaving(true);
      setUsernameError("");
      try {
        await playersApi.createAccount(name);
        const updated = await playersApi.getMe();
        setPlayer(updated); // ftue_completed: true comes back from the server
        setFtueStep(5);     // step 5 = done; overlay won't render again because player.ftue_completed is now true
      } catch (e: any) {
        setUsernameError(e.message ?? "Username taken — try another");
        setSaving(false);
      }
    };

    return (
      <View style={styles.celebration}>
        <Text style={styles.celebrationTitle}>First base captured! 🎉</Text>
        <Text style={styles.tooltipBody}>
          You just walked to earn that. Keep capturing bases — hold them to earn points every hour.
        </Text>
        <Text style={styles.usernameLabel}>Choose your username</Text>
        <TextInput
          style={styles.usernameInput}
          placeholder="e.g. nighthawk, atlas, etc."
          placeholderTextColor="#555"
          value={username}
          onChangeText={(t) => { setUsername(t); setUsernameError(""); }}
          autoCapitalize="none"
          maxLength={20}
        />
        {usernameError ? <Text style={styles.usernameError}>{usernameError}</Text> : null}
        <Pressable style={[styles.btn, saving && { opacity: 0.5 }]} onPress={handleFinish} disabled={saving}>
          <Text style={styles.btnText}>{saving ? "Saving..." : "Start playing"}</Text>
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
  tooltipRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  tooltipTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" },
  tooltipClose: { color: "#888", fontSize: 18, fontWeight: "600" },
  celebrationTitle: { color: "#4CAF50", fontSize: 24, fontWeight: "800", marginBottom: 12 },
  tooltipBody: { color: "#AAAAAA", fontSize: 15, lineHeight: 22, marginBottom: 16 },
  btn: { backgroundColor: "#4CAF50", borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  usernameLabel: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginBottom: 8, alignSelf: "flex-start" },
  usernameInput: {
    width: "100%", backgroundColor: "#1A1A1A", borderRadius: 10,
    padding: 14, color: "#FFF", fontSize: 16, marginBottom: 8,
    borderWidth: 1, borderColor: "#333",
  },
  usernameError: { color: "#EF5350", fontSize: 13, marginBottom: 8, alignSelf: "flex-start" },
});
