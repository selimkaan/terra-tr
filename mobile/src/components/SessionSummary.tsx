/**
 * Session summary card — Strava-like recap of the current walking session.
 * Shows: distance, time, pace, captures, fortifications, points earned.
 */
import React from "react";
import { View, Text, StyleSheet, Pressable, Share, Modal } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WalkSession } from "../hooks/useWalkTracker";
import * as C from "../theme/colors";

interface Props {
  session: WalkSession | null;
  visible: boolean;
  onClose: () => void;
  onReset: () => void;
}

function formatDuration(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatDist(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${meters}m`;
}

export default function SessionSummary({ session, visible, onClose, onReset }: Props) {
  const insets = useSafeAreaInsets();
  if (!session) return null;

  const calories = Math.round(session.distanceM * 0.04);

  const handleShare = async () => {
    const text = [
      "TERRA — Session Recap",
      `${formatDist(session.distanceM)} walked · ${formatDuration(session.durationSecs)}`,
      session.captureCount > 0 ? `${session.captureCount} base${session.captureCount !== 1 ? "s" : ""} captured` : "",
      session.fortifyCount > 0 ? `${session.fortifyCount} base${session.fortifyCount !== 1 ? "s" : ""} fortified` : "",
      `+${session.ptsEarned} pts earned · ~${calories} cal burned`,
      "",
      "Playing TERRA — capture your city.",
    ].filter(Boolean).join("\n");
    try { await Share.share({ message: text }); } catch {}
  };

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
        <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={12}>
          <Text style={styles.closeText}>✕</Text>
      </Pressable>

      <Text style={styles.title}>Session Recap</Text>

      <View style={styles.statsGrid}>
        <View style={styles.statBox}>
          <Text style={styles.statVal}>{formatDist(session.distanceM)}</Text>
          <Text style={styles.statLabel}>distance</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statVal}>{formatDuration(session.durationSecs)}</Text>
          <Text style={styles.statLabel}>time</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statVal}>
            {session.avgPaceMinKm > 0 ? `${session.avgPaceMinKm}'` : "—"}
          </Text>
          <Text style={styles.statLabel}>pace min/km</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statVal}>{calories}</Text>
          <Text style={styles.statLabel}>calories</Text>
        </View>
      </View>

      <View style={styles.gameStats}>
        <View style={styles.gameStatRow}>
          <Text style={styles.gameStatEmoji}>🏴</Text>
          <Text style={styles.gameStatText}>
            {session.captureCount} base{session.captureCount !== 1 ? "s" : ""} captured
          </Text>
        </View>
        <View style={styles.gameStatRow}>
          <Text style={styles.gameStatEmoji}>🔒</Text>
          <Text style={styles.gameStatText}>
            {session.fortifyCount} base{session.fortifyCount !== 1 ? "s" : ""} fortified
          </Text>
        </View>
        <View style={styles.gameStatRow}>
          <Text style={styles.gameStatEmoji}>⚡</Text>
          <Text style={[styles.gameStatText, { color: C.GOLD }]}>
            +{session.ptsEarned} pts earned
          </Text>
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable style={styles.shareBtn} onPress={handleShare}>
          <Text style={styles.shareBtnText}>Share</Text>
        </Pressable>
        <Pressable
          style={styles.resetBtn}
          onPress={() => { onReset(); onClose(); }}
        >
          <Text style={styles.resetBtnText}>New Session</Text>
        </Pressable>
      </View>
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
    padding: 24,
  },
  closeBtn: { position: "absolute", top: 16, right: 16, zIndex: 1 },
  closeText: { color: C.TEXT_TERTIARY, fontSize: 18, fontWeight: "600" },
  title: { color: C.TEXT_PRIMARY, fontSize: 20, fontWeight: "800", marginBottom: 16, paddingRight: 40 },
  statsGrid: {
    flexDirection: "row",
    backgroundColor: C.BORDER,
    borderRadius: 12,
    marginBottom: 16,
    overflow: "hidden",
    gap: 1,
  },
  statBox: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 14,
    backgroundColor: C.BG_CARD,
  },
  statVal: { color: C.TEXT_PRIMARY, fontSize: 18, fontWeight: "800" },
  statLabel: { color: C.TEXT_TERTIARY, fontSize: 10, marginTop: 3 },
  gameStats: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    gap: 10,
  },
  gameStatRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  gameStatEmoji: { fontSize: 18 },
  gameStatText: { color: C.TEXT_PRIMARY, fontSize: 14, fontWeight: "600" },
  actions: { flexDirection: "row", gap: 10 },
  shareBtn: {
    flex: 1,
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  shareBtnText: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700" },
  resetBtn: {
    flex: 1,
    backgroundColor: C.BORDER,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.BORDER_LIGHT,
  },
  resetBtnText: { color: C.TEXT_SECONDARY, fontSize: 16, fontWeight: "600" },
});
