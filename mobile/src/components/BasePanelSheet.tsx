/**
 * Bottom sheet shown when tapping a base on the map.
 * Shows: name, owner, distance, capture bonus, fortification status.
 * CTA: Capture / Your Base / Fortify / Get Closer.
 */
import React, { useMemo } from "react";
import { View, Text, StyleSheet, Pressable, TouchableOpacity } from "react-native";
import { Base } from "../services/api";
import { distanceM } from "../utils/geo";

interface Props {
  base: Base;
  onClose: () => void;
  onCapture: () => void;
  onFortify: () => void;
  playerLat: number | null;
  playerLon: number | null;
  playerTeamId: string | null;
  playerId: string | null;
  corridorMult?: number; // current corridor multiplier for this base (default 1.0)
}


function todayStr(): string {
  const d = new Date();
  // Use local date (not UTC) so fortified/captured badges match the player's midnight,
  // not the server's UTC midnight.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function BasePanelSheet({
  base,
  onClose,
  onCapture,
  onFortify,
  playerLat,
  playerLon,
  playerTeamId,
  playerId,
  corridorMult = 1.0,
}: Props) {
  const distM = useMemo(() => {
    if (playerLat === null || playerLon === null) return null;
    return distanceM(playerLat, playerLon, base.lat, base.lon);
  }, [playerLat, playerLon, base.lat, base.lon]);

  const today = todayStr();
  const inRange = distM !== null && distM <= 30;
  const isNeutral = !base.team_id && !base.captured_by;

  // isOwned: player's own solo capture, OR any member of player's team
  const isOwned =
    (playerTeamId !== null && base.team_id === playerTeamId) ||
    (playerId !== null && base.captured_by === playerId);

  // isMyCapture: player personally captured it (to distinguish for fortify bonus labelling)
  const isMyCapture = playerId !== null && base.captured_by === playerId;

  const isFortified = base.fortified_until === today;
  const bonusClaimed = base.bonus_claimed_date === today;
  const captureBonusPts = base.capture_bonus_pts ?? 50;
  const holdingPtsPerHr = corridorMult > 1.0 ? corridorMult.toFixed(2).replace(/\.?0+$/, "") : "1";

  // Same-day fortification: a base captured today is auto-fortified until midnight — cannot be recaptured
  const capturedToday = base.captured_at ? base.captured_at.slice(0, 10) === today : false;

  // Owner label
  const ownerLabel = isOwned
    ? "Your base"
    : base.captured_by_username && base.team_name
    ? `Held by ${base.captured_by_username} (${base.team_name})`
    : base.captured_by_username
    ? `Held by ${base.captured_by_username}`
    : base.team_name
    ? `Held by ${base.team_name}`
    : base.captured_by
    ? "Held by anonymous"
    : "Neutral";

  return (
    <View style={styles.sheet}>
      {/* Close */}
      <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.6} hitSlop={16}>
        <Text style={styles.closeTxt}>✕</Text>
      </TouchableOpacity>

      {/* Header */}
      <View style={styles.header}>
        <View style={[styles.teamDot, { backgroundColor: base.team_color ?? "#555555" }]} />
        <Text style={styles.name}>{base.name}</Text>
        {isFortified && <Text style={styles.fortifiedBadge}>🔒</Text>}
      </View>

      {/* Owner + days held */}
      <View style={styles.metaRow}>
        <Text style={[styles.meta, isOwned && styles.metaOwned]}>{ownerLabel}</Text>
        {base.consecutive_days > 0 && (
          <Text style={styles.metaBadge}>{base.consecutive_days}d held</Text>
        )}
        {capturedToday && (
          <Text style={styles.safeTag}>Fortified today</Text>
        )}
        {!capturedToday && isFortified && (
          <Text style={styles.fortifiedTag}>🔒 Fortified</Text>
        )}
      </View>

      {/* Distance — plain text */}
      {distM !== null && !inRange && (
        <Text style={styles.distance}>
          {Math.round(distM)}m away — get closer to interact
        </Text>
      )}
      {inRange && <Text style={styles.inRange}>Within range</Text>}

      {/* Points breakdown */}
      <View style={styles.pointsRow}>
        {!isOwned ? (
          <>
            <View style={styles.pointsBox}>
              {bonusClaimed ? (
                <>
                  <Text style={[styles.pointsVal, styles.pointsMuted]}>—</Text>
                  <Text style={styles.pointsLabel}>bonus claimed today</Text>
                </>
              ) : (
                <>
                  <Text style={styles.pointsVal}>+{captureBonusPts}</Text>
                  <Text style={styles.pointsLabel}>capture bonus</Text>
                </>
              )}
            </View>
            <View style={styles.pointsDivider} />
            <View style={styles.pointsBox}>
              <Text style={styles.pointsVal}>+{holdingPtsPerHr}</Text>
              <Text style={styles.pointsLabel}>pts / hr holding</Text>
            </View>
          </>
        ) : (
          <>
            <View style={styles.pointsBox}>
              <Text style={[styles.pointsVal, styles.pointsGreen]}>+{holdingPtsPerHr}</Text>
              <Text style={styles.pointsLabel}>pts / hr (yours)</Text>
            </View>
            <View style={styles.pointsDivider} />
            <View style={styles.pointsBox}>
              {isFortified ? (
                <>
                  <Text style={[styles.pointsVal, styles.pointsGreen]}>🔒</Text>
                  <Text style={styles.pointsLabel}>fortified today</Text>
                </>
              ) : (
                <>
                  <Text style={styles.pointsVal}>{captureBonusPts}</Text>
                  <Text style={styles.pointsLabel}>attacker earns</Text>
                </>
              )}
            </View>
          </>
        )}
      </View>

      {/* Actions */}
      <View style={styles.actions}>
        {isOwned ? (
          // ── Owner / teammate ──────────────────────────────────────────────
          capturedToday ? (
            // Captured today — auto-fortified, nothing to do
            <View style={styles.capturedTodayBox}>
              <Text style={styles.capturedTodayTitle}>Fortified until midnight</Text>
              <Text style={styles.capturedTodayBody}>
                This base is fortified — no one can recapture it today. Come back tomorrow before anyone else to fortify it again. You're earning points every hour just by holding it.
              </Text>
            </View>
          ) : isFortified ? (
            <View style={[styles.btn, styles.btnOwned]}>
              <Text style={styles.btnText}>Fortified — cannot be captured today</Text>
            </View>
          ) : inRange ? (
            <Pressable style={[styles.btn, styles.btnFortify]} onPress={onFortify}>
              <Text style={styles.btnText}>
                {isMyCapture ? "Fortify Base (+5 pts)" : "Fortify Teammate's Base (+20 pts)"}
              </Text>
            </Pressable>
          ) : (
            // Out of range — show what they need to do
            <View style={[styles.btn, styles.btnOwned]}>
              <Text style={[styles.btnText, styles.btnTextMuted]}>Get closer to fortify</Text>
            </View>
          )
        ) : capturedToday ? (
          // ── Enemy base captured today — fortified ────────────────────────
          <View style={styles.capturedTodayBox}>
            <Text style={styles.capturedTodayTitle}>Fortified until midnight</Text>
            <Text style={styles.capturedTodayBody}>
              This base is fortified — it can't be recaptured today. Come back tomorrow before anyone else to claim it. You can still visit today and earn hourly points just by being here.
            </Text>
          </View>
        ) : isFortified ? (
          // ── Enemy fortified base — no action ─────────────────────────────
          <View style={[styles.btn, styles.btnLocked]}>
            <Text style={[styles.btnText, styles.btnTextMuted]}>Fortified — cannot be captured today</Text>
          </View>
        ) : inRange ? (
          // ── Capturable ────────────────────────────────────────────────────
          <Pressable style={[styles.btn, styles.btnCapture]} onPress={onCapture}>
            <Text style={styles.btnText}>{isNeutral ? "Claim" : "Capture"}</Text>
          </Pressable>
        ) : (
          // ── Out of range ──────────────────────────────────────────────────
          <View style={[styles.btn, styles.btnOwned]}>
            <Text style={[styles.btnText, styles.btnTextMuted]}>Get within 30m to capture</Text>
          </View>
        )}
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
    paddingBottom: 40,
  },
  closeBtn: { position: "absolute", top: 14, right: 14, padding: 10 },
  closeTxt: { color: "#666", fontSize: 18, fontWeight: "600" },
  header: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8 },
  teamDot: { width: 14, height: 14, borderRadius: 7 },
  name: { color: "#FFFFFF", fontSize: 20, fontWeight: "700", flex: 1 },
  fortifiedBadge: { fontSize: 18 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" },
  meta: { color: "#AAAAAA", fontSize: 14 },
  metaOwned: { color: "#4CAF50", fontWeight: "600" },
  metaBadge: {
    backgroundColor: "#2A2A2A",
    color: "#888",
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  fortifiedTag: {
    backgroundColor: "#1A1A2A",
    color: "#7B8CDE",
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  safeTag: {
    backgroundColor: "#1A2A1A",
    color: "#4CAF50",
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  distance: { color: "#666", fontSize: 13, marginBottom: 8 },
  inRange: { color: "#4CAF50", fontSize: 13, marginBottom: 8 },
  pointsRow: {
    flexDirection: "row",
    backgroundColor: "#111",
    borderRadius: 12,
    marginBottom: 16,
    overflow: "hidden",
  },
  pointsBox: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 12,
  },
  pointsDivider: { width: 1, backgroundColor: "#222" },
  pointsVal: { color: "#FFD700", fontSize: 20, fontWeight: "800" },
  pointsGreen: { color: "#4CAF50" },
  pointsMuted: { color: "#555" },
  pointsLabel: { color: "#666", fontSize: 11, marginTop: 2 },
  actions: { gap: 8 },
  btn: {
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: "center",
  },
  capturedTodayBox: {
    backgroundColor: "#111",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2A3A2A",
    padding: 14,
  },
  capturedTodayTitle: { color: "#4CAF50", fontSize: 14, fontWeight: "700", marginBottom: 6 },
  capturedTodayBody: { color: "#888", fontSize: 13, lineHeight: 19 },
  btnCapture: { backgroundColor: "#4CAF50" },
  btnFortify: { backgroundColor: "#3A4A8A" },
  btnOwned: { backgroundColor: "#111", borderWidth: 1, borderColor: "#333" },
  btnLocked: { backgroundColor: "#111", borderWidth: 1, borderColor: "#2A2A3A" },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  btnTextMuted: { color: "#666", fontSize: 14 },
});
