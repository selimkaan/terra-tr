/**
 * Bottom sheet showing corridor bonus details for a base.
 * Shown when a player taps the corridor pill in BasePanelSheet.
 * Displays: team holding the corridor, multiplier, bases in the corridor,
 * and a breakdown of how corridor tiers work.
 *
 * Rendered inside a Modal in BasePanelSheet so it overlays the full screen.
 */
import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as C from "../theme/colors";

export interface CorridorInfo {
  mult: number;
  size: number;
  color: string;
  baseNames: string[];
  teamName: string | null;
}

interface Props {
  info: CorridorInfo;
  onClose: () => void;
}

function formatMult(mult: number): string {
  // e.g. 1.1 → "×1.1",  1.35 → "×1.35",  1.0 → "×1"
  const s = mult.toFixed(2).replace(/\.?0+$/, "");
  return `×${s}`;
}

const TIERS = [
  { bases: "2 bases", mult: "×1.25", pct: "+25%" },
  { bases: "3 bases", mult: "×1.60", pct: "+60%" },
  { bases: "4+ bases", mult: "×2.00", pct: "+100%" },
];

export default function CorridorInfoSheet({ info, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const bonusPct = Math.round((info.mult - 1) * 100);

  return (
    <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
      {/* Drag handle */}
      <View style={styles.dragHandle} />

      {/* Close — zIndex ensures it sits above the title */}
      <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.6} hitSlop={16}>
        <Text style={styles.closeTxt}>✕</Text>
      </TouchableOpacity>

      {/* paddingRight: 44 stops the title running under the ✕ button */}
      <Text style={styles.title}>Corridor Bonus</Text>
      <Text style={styles.subtitle}>
        {info.size} connected bases controlled by one team — earns a +{bonusPct}% multiplier on passive pts/hr.
      </Text>

      <ScrollView showsVerticalScrollIndicator={false}>
        {/* Multiplier display */}
        <View style={styles.multBox}>
          <Text style={styles.multVal}>{formatMult(info.mult)}</Text>
          <Text style={styles.multLabel}>multiplier active on all {info.size} bases</Text>
        </View>

        {/* Team holding the corridor */}
        <View style={styles.teamRow}>
          <View style={[styles.teamDot, { backgroundColor: info.color }]} />
          <Text style={styles.teamName}>{info.teamName ?? "Unknown team"}</Text>
          <Text style={styles.teamSuffix}> holds this corridor</Text>
        </View>

        {/* Base list */}
        <Text style={styles.sectionTitle}>Bases in corridor</Text>
        <View style={styles.basesList}>
          {info.baseNames.map((name, i) => (
            <View key={i} style={styles.baseRow}>
              <View style={[styles.baseDot, { backgroundColor: info.color }]} />
              <Text style={styles.baseName}>{name}</Text>
            </View>
          ))}
        </View>

        {/* Tier breakdown — View-based table, no space-padding hacks */}
        <View style={styles.infoBox}>
          <Text style={styles.infoTitle}>Corridor tiers</Text>
          {TIERS.map((tier, i) => {
            const isActive =
              (i === 0 && info.size === 2) ||
              (i === 1 && info.size === 3) ||
              (i === 2 && info.size >= 4);
            return (
              <View key={tier.bases} style={[styles.tierRow, isActive && styles.tierRowActive]}>
                <Text style={[styles.tierBases, isActive && styles.tierActive]}>{tier.bases}</Text>
                <Text style={[styles.tierMult,  isActive && styles.tierActive]}>{tier.mult}</Text>
                <Text style={[styles.tierPct,   isActive && styles.tierActive]}>{tier.pct}</Text>
              </View>
            );
          })}
          <Text style={styles.infoHint}>
            Capture one of these bases to break the corridor and reduce their bonus.
          </Text>
        </View>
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
    backgroundColor: C.BG_ELEVATED,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 12,
    paddingHorizontal: 20,
    maxHeight: "85%",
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
  title: { color: C.TEXT_PRIMARY, fontSize: 20, fontWeight: "700", marginBottom: 6, paddingRight: 44 },
  subtitle: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 19, marginBottom: 16 },
  multBox: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: "center",
    marginBottom: 16,
  },
  multVal: { color: C.GOLD, fontSize: 36, fontWeight: "800" },
  multLabel: { color: C.TEXT_TERTIARY, fontSize: 12, marginTop: 4 },
  teamRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },
  teamDot: { width: 12, height: 12, borderRadius: 6, marginRight: 8 },
  teamName: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "600" },
  teamSuffix: { color: C.TEXT_TERTIARY, fontSize: 13 },
  sectionTitle: { color: C.TEXT_SECONDARY, fontSize: 13, fontWeight: "600", marginBottom: 8 },
  basesList: { gap: 8, marginBottom: 16 },
  baseRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  baseDot: { width: 8, height: 8, borderRadius: 4 },
  baseName: { color: C.TEXT_PRIMARY, fontSize: 14 },
  infoBox: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.BORDER,
    padding: 14,
    marginBottom: 4,
  },
  infoTitle: { color: C.TEXT_SECONDARY, fontSize: 12, fontWeight: "700", marginBottom: 10 },
  tierRow: {
    flexDirection: "row",
    paddingVertical: 5,
  },
  tierRowActive: {
    backgroundColor: "#1C1C1C",
    borderRadius: 6,
    marginHorizontal: -4,
    paddingHorizontal: 4,
  },
  tierBases: { color: C.NEUTRAL, fontSize: 13, flex: 2 },
  tierMult:  { color: C.NEUTRAL, fontSize: 13, flex: 1, textAlign: "center" },
  tierPct:   { color: C.NEUTRAL, fontSize: 13, flex: 1, textAlign: "right" },
  tierActive: { color: C.GOLD, fontWeight: "700" },
  infoHint: { color: C.NEUTRAL, fontSize: 12, lineHeight: 18, marginTop: 10 },
});
