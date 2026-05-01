/**
 * Modal sheet explaining the season system.
 * What resets vs what carries over, trophy rewards, and when the season ends.
 */
import React from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Modal,
  Pressable,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as C from "../theme/colors";

interface Props {
  visible: boolean;
  daysLeft: number;
  seasonPoints: number;
  onClose: () => void;
}

const RESETS = [
  "Season points (leaderboard score)",
  "Team total points",
  "District leaderboard rankings",
  "Corridor bonuses (based on current territory)",
];

const CARRIES_OVER = [
  "XP level and all-time experience",
  "All-time capture count",
  "Total distance walked",
  "Trophy cabinet (District Champions, Most Efficient)",
  "Best corridor record",
  "Longest stronghold record",
  "Friends and team membership",
];

export default function SeasonInfoSheet({ visible, daysLeft, seasonPoints, onClose }: Props) {
  const insets = useSafeAreaInsets();

  const now = new Date();
  const endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const endLabel = endDate.toLocaleDateString(undefined, { month: "long", day: "numeric" });

  const urgencyColor = daysLeft <= 3 ? C.RED : daysLeft <= 7 ? C.ORANGE : C.BRAND_GREEN;

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
        {/* Drag handle */}
        <View style={styles.dragHandle} />

        {/* Close */}
        <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.6} hitSlop={16}>
          <Text style={styles.closeTxt}>✕</Text>
        </TouchableOpacity>

        <Text style={styles.title}>Season</Text>
        <Text style={styles.subtitle}>Resets monthly — every 1st is a fresh start.</Text>

        {/* Countdown + player's points */}
        <View style={styles.countdownRow}>
          <View style={[styles.countdownBox, { borderColor: urgencyColor + "55" }]}>
            <Text style={[styles.countdownVal, { color: urgencyColor }]}>{daysLeft}</Text>
            <Text style={styles.countdownLabel}>days left</Text>
          </View>
          <View style={styles.countdownDivider} />
          <View style={styles.countdownBox}>
            <Text style={styles.ptsVal}>{seasonPoints}</Text>
            <Text style={styles.countdownLabel}>your pts this season</Text>
          </View>
          <View style={styles.countdownDivider} />
          <View style={styles.countdownBox}>
            <Text style={styles.countdownVal}>{endLabel}</Text>
            <Text style={styles.countdownLabel}>resets</Text>
          </View>
        </View>

        <ScrollView showsVerticalScrollIndicator={false}>
          {/* Trophies */}
          <View style={styles.trophyBox}>
            <Text style={styles.sectionTitle}>End-of-season trophies</Text>
            <View style={styles.trophyRow}>
              <Text style={styles.trophyIcon}>🏆</Text>
              <View style={styles.trophyText}>
                <Text style={styles.trophyName}>District Champions</Text>
                <Text style={styles.trophyDesc}>Top team by total season points</Text>
              </View>
            </View>
            <View style={styles.trophyRow}>
              <Text style={styles.trophyIcon}>⚡</Text>
              <View style={styles.trophyText}>
                <Text style={styles.trophyName}>Most Efficient</Text>
                <Text style={styles.trophyDesc}>Top player by points per team member</Text>
              </View>
            </View>
            <Text style={styles.trophyNote}>Both trophies are permanent — they never reset.</Text>
          </View>

          {/* What resets */}
          <Text style={styles.sectionTitle}>Resets on the 1st</Text>
          <View style={styles.listBox}>
            {RESETS.map((item) => (
              <View key={item} style={styles.listRow}>
                <Text style={styles.listDot}>✕</Text>
                <Text style={styles.listText}>{item}</Text>
              </View>
            ))}
          </View>

          {/* What stays */}
          <Text style={styles.sectionTitle}>Carries over forever</Text>
          <View style={styles.listBox}>
            {CARRIES_OVER.map((item) => (
              <View key={item} style={styles.listRow}>
                <Text style={[styles.listDot, styles.listDotGreen]}>✓</Text>
                <Text style={styles.listText}>{item}</Text>
              </View>
            ))}
          </View>

          {/* Strategy tip */}
          <View style={styles.tipBox}>
            <Text style={styles.tipText}>
              The reset is the retention engine — every 1st of the month is a genuine fresh start. New players can compete from day one. Veteran players keep their trophies and XP as proof of history.
            </Text>
          </View>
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
    paddingTop: 12,
    paddingHorizontal: 20,
    maxHeight: "90%",
  },
  dragHandle: {
    width: 36,
    height: 4,
    backgroundColor: "#444",
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 12,
  },
  closeBtn: { position: "absolute", top: 20, right: 14, padding: 10, zIndex: 1 },
  closeTxt: { color: C.TEXT_TERTIARY, fontSize: 18, fontWeight: "600" },
  title: { color: C.TEXT_PRIMARY, fontSize: 20, fontWeight: "700", marginBottom: 4, paddingRight: 44 },
  subtitle: { color: C.TEXT_TERTIARY, fontSize: 13, marginBottom: 16 },
  countdownRow: {
    flexDirection: "row",
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    marginBottom: 20,
    overflow: "hidden",
  },
  countdownBox: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 14,
    borderWidth: 0,
  },
  countdownDivider: { width: 1, backgroundColor: "#222" },
  countdownVal: { color: C.BRAND_GREEN, fontSize: 18, fontWeight: "800" },
  ptsVal: { color: C.GOLD, fontSize: 18, fontWeight: "800" },
  countdownLabel: { color: C.NEUTRAL, fontSize: 10, marginTop: 3, textAlign: "center" },
  trophyBox: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.BORDER,
    padding: 14,
    marginBottom: 16,
  },
  trophyRow: { flexDirection: "row", alignItems: "flex-start", marginBottom: 10 },
  trophyIcon: { fontSize: 20, marginRight: 10, marginTop: 1 },
  trophyText: { flex: 1 },
  trophyName: { color: C.TEXT_PRIMARY, fontSize: 14, fontWeight: "700" },
  trophyDesc: { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  trophyNote: { color: C.NEUTRAL, fontSize: 11, marginTop: 4 },
  sectionTitle: { color: C.TEXT_SECONDARY, fontSize: 12, fontWeight: "700", marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 },
  listBox: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#222",
    padding: 12,
    marginBottom: 16,
    gap: 8,
  },
  listRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  listDot: { color: C.NEUTRAL, fontSize: 13, fontWeight: "700", width: 14, marginTop: 1 },
  listDotGreen: { color: C.BRAND_GREEN },
  listText: { color: C.TEXT_SECONDARY, fontSize: 13, flex: 1, lineHeight: 18 },
  tipBox: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#1E2A1E",
    padding: 14,
    marginBottom: 8,
  },
  tipText: { color: C.NEUTRAL, fontSize: 12, lineHeight: 18 },
});
