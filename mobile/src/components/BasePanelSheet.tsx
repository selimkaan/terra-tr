/**
 * Bottom sheet shown when tapping a base on the map.
 * Shows: name, type, owner team, capture status, lock timer.
 * CTA: Capture / Visit / Locked.
 */
import React, { useMemo } from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Base } from "../services/api";

interface Props {
  base: Base;
  onClose: () => void;
  onCapture: () => void;
  playerLat: number | null;
  playerLon: number | null;
  playerTeamId: string | null;
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function BasePanelSheet({
  base,
  onClose,
  onCapture,
  playerLat,
  playerLon,
  playerTeamId,
}: Props) {
  const distM = useMemo(() => {
    if (playerLat === null || playerLon === null) return null;
    return haversineM(playerLat, playerLon, base.lat, base.lon);
  }, [playerLat, playerLon, base.lat, base.lon]);

  const isLocked = useMemo(() => {
    if (!base.lock_expires_at) return false;
    return new Date(base.lock_expires_at) > new Date();
  }, [base.lock_expires_at]);

  const isOwnTeam = base.team_id === playerTeamId && playerTeamId !== null;
  const inRange = distM !== null && distM <= 30;
  const canCapture = !isLocked && inRange && !isOwnTeam;

  const lockTimeLeft = useMemo(() => {
    if (!base.lock_expires_at) return null;
    const ms = new Date(base.lock_expires_at).getTime() - Date.now();
    if (ms <= 0) return null;
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    return `${h}h ${m}m`;
  }, [base.lock_expires_at]);

  return (
    <View style={styles.sheet}>
      <Pressable style={styles.closeBtn} onPress={onClose}>
        <Text style={styles.closeTxt}>✕</Text>
      </Pressable>

      <View style={styles.header}>
        {base.team_color && (
          <View style={[styles.teamDot, { backgroundColor: base.team_color }]} />
        )}
        <Text style={styles.name}>{base.name}</Text>
        {base.is_stronghold && <Text style={styles.strongholdBadge}>⭐ Stronghold</Text>}
      </View>

      <Text style={styles.meta}>
        {base.team_name ? `Held by ${base.team_name}` : "Neutral"}
        {base.consecutive_days > 0 ? `  ·  ${base.consecutive_days}d held` : ""}
      </Text>

      {distM !== null && (
        <Text style={styles.distance}>{Math.round(distM)}m away</Text>
      )}

      {isLocked && lockTimeLeft && (
        <Text style={styles.lockInfo}>Locked for {lockTimeLeft}</Text>
      )}

      <View style={styles.actions}>
        {canCapture ? (
          <Pressable style={[styles.btn, styles.btnCapture]} onPress={onCapture}>
            <Text style={styles.btnText}>Capture</Text>
          </Pressable>
        ) : isOwnTeam ? (
          <View style={[styles.btn, styles.btnOwned]}>
            <Text style={styles.btnText}>Your base</Text>
          </View>
        ) : isLocked ? (
          <View style={[styles.btn, styles.btnLocked]}>
            <Text style={styles.btnText}>Locked ({lockTimeLeft})</Text>
          </View>
        ) : !inRange ? (
          <View style={[styles.btn, styles.btnLocked]}>
            <Text style={styles.btnText}>Get closer ({Math.round(distM ?? 0)}m)</Text>
          </View>
        ) : null}
      </View>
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
    padding: 20,
    paddingBottom: 36,
  },
  closeBtn: { position: "absolute", top: 16, right: 16, padding: 8 },
  closeTxt: { color: "#888", fontSize: 16 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  teamDot: { width: 12, height: 12, borderRadius: 6 },
  name: { color: "#FFFFFF", fontSize: 18, fontWeight: "700", flex: 1 },
  strongholdBadge: { color: "#FFD700", fontSize: 12, fontWeight: "600" },
  meta: { color: "#AAAAAA", fontSize: 14, marginBottom: 4 },
  distance: { color: "#888888", fontSize: 13, marginBottom: 4 },
  lockInfo: { color: "#FF6B6B", fontSize: 13, marginBottom: 12 },
  actions: { marginTop: 16 },
  btn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnCapture: { backgroundColor: "#4CAF50" },
  btnOwned: { backgroundColor: "#2196F3" },
  btnLocked: { backgroundColor: "#444444" },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
