/**
 * Corridor analytics sheet — shown when tapping the corridor pill in BasePanelSheet.
 *
 * Free players: see multiplier, bases in corridor, tier table.
 * Premium players: ALSO see per-base pts/hr breakdown, total corridor earnings,
 * and "what if" projection for capturing one more nearby base.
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

/** Extended info for premium per-base breakdown */
export interface CorridorBaseDetail {
  name: string;
  consecutiveDays: number;
  ptsPerHour: number;
  isStronghold: boolean;
  isFortified: boolean;
}

interface Props {
  info: CorridorInfo;
  onClose: () => void;
  /** Premium-only: per-base details for the corridor */
  baseDetails?: CorridorBaseDetail[];
  /** Premium-only: what the multiplier would be if corridor grew by one base */
  whatIfMult?: number;
  /** Premium-only: how many uncaptured bases are within corridor reach (1km) */
  nearbyTargets?: number;
  isPremium?: boolean;
}

function formatMult(mult: number): string {
  const s = mult.toFixed(2).replace(/\.?0+$/, "");
  return `\u00D7${s}`;
}

const TIERS = [
  { bases: "2 bases", mult: "\u00D71.25", pct: "+25%" },
  { bases: "3 bases", mult: "\u00D71.50", pct: "+50%" },
  { bases: "4 bases", mult: "\u00D71.75", pct: "+75%" },
  { bases: "5+ bases", mult: "\u00D72.00", pct: "+100%" },
];

export default function CorridorInfoSheet({
  info,
  onClose,
  baseDetails,
  whatIfMult,
  nearbyTargets,
  isPremium,
}: Props) {
  const insets = useSafeAreaInsets();
  const bonusPct = Math.round((info.mult - 1) * 100);

  const totalPtsPerHour = baseDetails
    ? baseDetails.reduce((sum, b) => sum + b.ptsPerHour, 0)
    : null;

  return (
    <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
      <View style={styles.dragHandle} />

      <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.6} hitSlop={16} accessibilityLabel="Close" accessibilityRole="button">
        <Text style={styles.closeTxt}>{"\u2715"}</Text>
      </TouchableOpacity>

      <Text style={styles.title}>Corridor Bonus</Text>
      <Text style={styles.subtitle}>
        {info.size} connected bases controlled by one team {"\u2014"} earns a +{bonusPct}% multiplier on passive pts/hr.
      </Text>

      <ScrollView showsVerticalScrollIndicator={false}>
        {/* Multiplier display */}
        <View style={styles.multBox}>
          <Text style={styles.multVal}>{formatMult(info.mult)}</Text>
          <Text style={styles.multLabel}>multiplier active on all {info.size} bases</Text>
          {totalPtsPerHour != null && (
            <Text style={styles.multTotal}>+{totalPtsPerHour} pts/hr total from this corridor</Text>
          )}
        </View>

        {/* Team holding the corridor */}
        <View style={styles.teamRow}>
          <View style={[styles.teamDot, { backgroundColor: info.color }]} />
          <Text style={styles.teamName}>{info.teamName ?? "Solo player"}</Text>
          <Text style={styles.teamSuffix}> holds this corridor</Text>
        </View>

        {/* Premium: per-base pts/hr breakdown */}
        {isPremium && baseDetails && baseDetails.length > 0 ? (
          <>
            <Text style={styles.sectionTitle}>Per-base earnings</Text>
            <View style={styles.detailTable}>
              <View style={styles.detailHeader}>
                <Text style={[styles.detailHeaderText, { flex: 3 }]}>Base</Text>
                <Text style={[styles.detailHeaderText, { flex: 1, textAlign: "center" }]}>Days</Text>
                <Text style={[styles.detailHeaderText, { flex: 1, textAlign: "right" }]}>Pts/hr</Text>
              </View>
              {baseDetails.map((b, i) => (
                <View key={i} style={styles.detailRow}>
                  <View style={{ flex: 3, flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={[styles.baseDot, { backgroundColor: info.color }]} />
                    <Text style={styles.detailName} numberOfLines={1}>{b.name}</Text>
                    {b.isStronghold && <Text style={styles.strongholdIcon}>{"🏰"}</Text>}
                    {b.isFortified && <Text style={styles.fortifiedIcon}>{"🔒"}</Text>}
                  </View>
                  <Text style={[styles.detailDays, { flex: 1, textAlign: "center" }]}>{b.consecutiveDays}d</Text>
                  <Text style={[styles.detailPts, { flex: 1, textAlign: "right" }]}>+{b.ptsPerHour}</Text>
                </View>
              ))}
              <View style={styles.detailTotalRow}>
                <Text style={styles.detailTotalLabel}>Total</Text>
                <Text style={styles.detailTotalValue}>+{totalPtsPerHour}/hr</Text>
              </View>
            </View>
          </>
        ) : (
          <>
            <Text style={styles.sectionTitle}>Bases in corridor</Text>
            <View style={styles.basesList}>
              {info.baseNames.map((name, i) => (
                <View key={i} style={styles.baseRow}>
                  <View style={[styles.baseDot, { backgroundColor: info.color }]} />
                  <Text style={styles.baseName}>{name}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        {/* Premium: "What if" projection */}
        {isPremium && whatIfMult != null && whatIfMult > info.mult && (
          <View style={styles.whatIfBox}>
            <Text style={styles.whatIfTitle}>{"🎯"} Grow this corridor</Text>
            <Text style={styles.whatIfBody}>
              Capture 1 more nearby base to upgrade from {formatMult(info.mult)} to{" "}
              <Text style={styles.whatIfHighlight}>{formatMult(whatIfMult)}</Text>
              {" "}{"\u2014"} that's +{Math.round((whatIfMult - info.mult) * 100)}% more passive pts.
            </Text>
            {nearbyTargets != null && nearbyTargets > 0 && (
              <Text style={styles.whatIfTargets}>
                {nearbyTargets} capturable base{nearbyTargets !== 1 ? "s" : ""} within corridor range
              </Text>
            )}
          </View>
        )}

        {/* Tier breakdown */}
        <View style={styles.infoBox}>
          <Text style={styles.infoTitle}>Corridor tiers</Text>
          {TIERS.map((tier, i) => {
            const isActive =
              (i === 0 && info.size === 2) ||
              (i === 1 && info.size === 3) ||
              (i === 2 && info.size === 4) ||
              (i === 3 && info.size >= 5);
            return (
              <View key={tier.bases} style={[styles.tierRow, isActive && styles.tierRowActive]}>
                <Text style={[styles.tierBases, isActive && styles.tierActive]}>{tier.bases}</Text>
                <Text style={[styles.tierMult, isActive && styles.tierActive]}>{tier.mult}</Text>
                <Text style={[styles.tierPct, isActive && styles.tierActive]}>{tier.pct}</Text>
              </View>
            );
          })}
          <Text style={styles.infoHint}>
            Bases within 1 km of each other form a corridor. Capture nearby bases to grow yours.
          </Text>
        </View>

        {!isPremium && (
          <View style={styles.premiumUpsell}>
            <Text style={styles.premiumUpsellText}>
              {"⭐"} Premium: see per-base earnings, growth projections, and nearby targets
            </Text>
          </View>
        )}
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
  dragHandle: { width: 36, height: 4, backgroundColor: "#444", borderRadius: 2, alignSelf: "center", marginBottom: 12 },
  closeBtn: { position: "absolute", top: 20, right: 14, padding: 10, zIndex: 1 },
  closeTxt: { color: C.TEXT_TERTIARY, fontSize: 18, fontWeight: "600" },
  title: { color: C.TEXT_PRIMARY, fontSize: 20, fontWeight: "700", marginBottom: 6, paddingRight: 44 },
  subtitle: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 19, marginBottom: 16 },
  multBox: { backgroundColor: C.BG_CARD, borderRadius: 12, paddingVertical: 16, alignItems: "center", marginBottom: 16 },
  multVal: { color: C.GOLD, fontSize: 36, fontWeight: "800" },
  multLabel: { color: C.TEXT_TERTIARY, fontSize: 12, marginTop: 4 },
  multTotal: { color: C.BRAND_GREEN, fontSize: 14, fontWeight: "700", marginTop: 6 },
  teamRow: { flexDirection: "row", alignItems: "center", marginBottom: 16 },
  teamDot: { width: 12, height: 12, borderRadius: 6, marginRight: 8 },
  teamName: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "600" },
  teamSuffix: { color: C.TEXT_TERTIARY, fontSize: 13 },
  sectionTitle: { color: C.TEXT_SECONDARY, fontSize: 13, fontWeight: "600", marginBottom: 8 },
  basesList: { gap: 8, marginBottom: 16 },
  baseRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  baseDot: { width: 8, height: 8, borderRadius: 4 },
  baseName: { color: C.TEXT_PRIMARY, fontSize: 14 },
  // Premium per-base detail table
  detailTable: { backgroundColor: C.BG_CARD, borderRadius: 12, borderWidth: 1, borderColor: C.BORDER, padding: 12, marginBottom: 16 },
  detailHeader: { flexDirection: "row", marginBottom: 8 },
  detailHeaderText: { color: C.TEXT_TERTIARY, fontSize: 11, fontWeight: "600" },
  detailRow: { flexDirection: "row", alignItems: "center", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#1A1A1A" },
  detailName: { color: C.TEXT_PRIMARY, fontSize: 13, flex: 1 },
  detailDays: { color: C.TEXT_SECONDARY, fontSize: 13 },
  detailPts: { color: C.GOLD, fontSize: 14, fontWeight: "700" },
  strongholdIcon: { fontSize: 12 },
  fortifiedIcon: { fontSize: 12 },
  detailTotalRow: { flexDirection: "row", justifyContent: "space-between", paddingTop: 10, marginTop: 4 },
  detailTotalLabel: { color: C.TEXT_SECONDARY, fontSize: 13, fontWeight: "700" },
  detailTotalValue: { color: C.BRAND_GREEN, fontSize: 15, fontWeight: "800" },
  // Premium "what if" projection
  whatIfBox: { backgroundColor: "#1A2A1A", borderRadius: 12, borderWidth: 1, borderColor: C.BRAND_GREEN + "44", padding: 14, marginBottom: 16 },
  whatIfTitle: { color: C.BRAND_GREEN, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  whatIfBody: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 19 },
  whatIfHighlight: { color: C.GOLD, fontWeight: "800" },
  whatIfTargets: { color: C.TEXT_TERTIARY, fontSize: 12, marginTop: 8, fontStyle: "italic" },
  // Tier table
  infoBox: { backgroundColor: C.BG_CARD, borderRadius: 12, borderWidth: 1, borderColor: C.BORDER, padding: 14, marginBottom: 4 },
  infoTitle: { color: C.TEXT_SECONDARY, fontSize: 12, fontWeight: "700", marginBottom: 10 },
  tierRow: { flexDirection: "row", paddingVertical: 5 },
  tierRowActive: { backgroundColor: "#1C1C1C", borderRadius: 6, marginHorizontal: -4, paddingHorizontal: 4 },
  tierBases: { color: C.NEUTRAL, fontSize: 13, flex: 2 },
  tierMult: { color: C.NEUTRAL, fontSize: 13, flex: 1, textAlign: "center" },
  tierPct: { color: C.NEUTRAL, fontSize: 13, flex: 1, textAlign: "right" },
  tierActive: { color: C.GOLD, fontWeight: "700" },
  infoHint: { color: C.NEUTRAL, fontSize: 12, lineHeight: 18, marginTop: 10 },
  // Premium upsell
  premiumUpsell: { backgroundColor: "#1A1A2A", borderRadius: 10, padding: 12, marginTop: 12, marginBottom: 8 },
  premiumUpsellText: { color: "#8888CC", fontSize: 12, textAlign: "center" },
});
