/**
 * Bottom sheet shown when tapping a base on the map.
 * Shows: name, owner, distance, capture bonus, fortification status.
 * CTA: Capture / Your Base / Fortify / Get Closer.
 */
import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TouchableOpacity,
  ScrollView,
  Modal,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Base } from "../services/api";
import { distanceM } from "../utils/geo";
import CorridorInfoSheet, { CorridorInfo } from "./CorridorInfoSheet";

interface Props {
  base: Base;
  onClose: () => void;
  onCapture: () => void;
  onFortify: () => void;
  onVisit: () => void;
  playerLat: number | null;
  playerLon: number | null;
  gpsAccuracy: number | null;  // metres — null until first fix
  playerTeamId: string | null;
  playerId: string | null;
  isPremium?: boolean;
  isVisiting?: boolean;
  captureTokens?: number;
  corridorInfo?: CorridorInfo; // corridor bonus info for this base (undefined = no corridor)
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function BasePanelSheet({
  base,
  onClose,
  onCapture,
  onFortify,
  onVisit,
  playerLat,
  playerLon,
  gpsAccuracy,
  playerTeamId,
  playerId,
  isPremium = false,
  isVisiting = false,
  captureTokens,
  corridorInfo,
}: Props) {
  const corridorMult = corridorInfo?.mult ?? 1.0;
  const [showCorridorSheet, setShowCorridorSheet] = useState(false);
  const insets = useSafeAreaInsets();

  const distM = useMemo(() => {
    if (playerLat === null || playerLon === null) return null;
    return distanceM(playerLat, playerLon, base.lat, base.lon);
  }, [playerLat, playerLon, base.lat, base.lon]);

  const today = todayStr();
  // Require GPS accuracy ≤ 50m for capture actions — too coarse and the
  // reported position could be outside the 30m capture radius entirely.
  const gpsGoodEnough = gpsAccuracy === null || gpsAccuracy <= 50;
  const physicallyClose = distM !== null && distM <= 30;
  const inRange = physicallyClose && gpsGoodEnough;
  const isNeutral = !base.team_id && !base.captured_by;

  // isOwned: player's own solo capture, OR any member of player's team
  const isOwned =
    (playerTeamId !== null && base.team_id === playerTeamId) ||
    (playerId !== null && base.captured_by === playerId);

  // isMyCapture: player personally captured it (to distinguish for fortify bonus labelling)
  const isMyCapture = playerId !== null && base.captured_by === playerId;

  const isFortified = base.fortified_until === today;
  // Same-day fortification: a base captured today is auto-fortified until midnight — cannot be recaptured.
  // Convert the UTC timestamp to local date before comparing so midnight boundaries are correct.
  const capturedToday = base.captured_at
    ? new Date(base.captured_at).toLocaleDateString("en-CA") === today
    : false;

  const CAPTURE_BONUS_PTS        = 50; // floor; rises +10/day unclaimed
  const FIRST_CAPTURE_DAILY_BONUS = 25; // added on top for the first capturer each day
  const HOLD_PTS_BASE = 2; // base pts per hour for holding

  // Total pts the first capturer earns today: base value + daily bonus
  const baseCaptureValue = base.capture_bonus_pts ?? CAPTURE_BONUS_PTS;
  const totalCaptureBonus = baseCaptureValue + FIRST_CAPTURE_DAILY_BONUS;

  // What an attacker would earn after capturing (consecutive_days resets to 0)
  const holdingPtsPerHr = Math.round(HOLD_PTS_BASE * corridorMult);

  // What the current holder actually earns this hour (includes days bonus)
  const holderPtsPerHr = holdingPtsPerHr + base.consecutive_days;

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
    <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 24) }]}>
      {/* Drag handle */}
      <View style={styles.dragHandle} />

      {/* Close */}
      <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.6} hitSlop={16}>
        <Text style={styles.closeTxt}>✕</Text>
      </TouchableOpacity>

      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* Header — paddingRight reserves space for the absolute close button */}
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

        {/* Distance / GPS feedback */}
        {physicallyClose && !gpsGoodEnough ? (
          <Text style={styles.gpsWeak}>
            GPS signal too weak — move to open sky to interact
          </Text>
        ) : distM !== null && !inRange ? (
          <Text style={styles.distance}>
            {Math.round(distM)}m away — get closer to interact
          </Text>
        ) : inRange ? (
          <Text style={styles.inRange}>Within range</Text>
        ) : null}

        {/* Corridor bonus pill — tappable to see full corridor details */}
        {corridorInfo && corridorMult > 1.0 && (
          <Pressable
            style={[styles.corridorPill, { borderColor: corridorInfo.color + "66" }]}
            onPress={() => setShowCorridorSheet(true)}
          >
            <View style={[styles.corridorDot, { backgroundColor: corridorInfo.color }]} />
            <Text style={[styles.corridorPillText, { color: corridorInfo.color }]}>
              ×{corridorMult.toFixed(2).replace(/\.?0+$/, "")} Corridor Bonus
            </Text>
            <Text style={styles.corridorPillChevron}>›</Text>
          </Pressable>
        )}

        {/* Points breakdown */}
        <View style={styles.pointsRow}>
          {!isOwned ? (
            <>
              <View style={styles.pointsBox}>
                <Text style={styles.pointsVal}>+{totalCaptureBonus}</Text>
                <Text style={styles.pointsLabel}>capture bonus</Text>
                <Text style={styles.pointsDaysNote}>+{FIRST_CAPTURE_DAILY_BONUS} daily included</Text>
              </View>
              <View style={styles.pointsDivider} />
              <View style={styles.pointsBox}>
                <Text style={styles.pointsVal}>+{holdingPtsPerHr}</Text>
                <Text style={styles.pointsLabel}>pts / hr if captured</Text>
              </View>
              {(capturedToday || isFortified) && (
                <>
                  <View style={styles.pointsDivider} />
                  <View style={styles.pointsBox}>
                    <Text style={styles.pointsVal}>+10</Text>
                    <Text style={styles.pointsLabel}>pts arrival (+1/hr)</Text>
                  </View>
                </>
              )}
            </>
          ) : (
            <>
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, styles.pointsGreen]}>+{holderPtsPerHr}</Text>
                <Text style={styles.pointsLabel}>pts / hr (holding)</Text>
                {base.consecutive_days > 0 && (
                  <Text style={styles.pointsDaysNote}>+{base.consecutive_days} from {base.consecutive_days}d held</Text>
                )}
              </View>
              <View style={styles.pointsDivider} />
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, styles.pointsGreen]}>+10</Text>
                <Text style={styles.pointsLabel}>pts arrival (+1/hr)</Text>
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
                    <Text style={styles.pointsVal}>+{(base.capture_bonus_pts ?? CAPTURE_BONUS_PTS) + FIRST_CAPTURE_DAILY_BONUS + (base.is_stronghold ? 20 : 0)}</Text>
                    <Text style={styles.pointsLabel}>{base.is_stronghold ? "attacker earns (⭐+20)" : "attacker earns"}</Text>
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
            <>
              {capturedToday ? (
                <View style={styles.capturedTodayBox}>
                  <Text style={styles.capturedTodayTitle}>Locked until midnight</Text>
                  <Text style={styles.capturedTodayBody}>
                    Come back tomorrow, fortify again, and keep building your streak — each consecutive day adds +1 pt/hr.
                  </Text>
                </View>
              ) : isFortified ? (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={styles.btnText}>Fortified — cannot be captured today</Text>
                </View>
              ) : inRange ? (
                isPremium ? (
                  <View style={[styles.btn, styles.btnFortifying]}>
                    <Text style={styles.btnText}>Auto-fortifying</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnFortify]} onPress={onFortify}>
                    <Text style={styles.btnText}>
                      {isMyCapture ? "Fortify Base (+20 pts)" : "Fortify Teammate's Base (+30 pts)"}
                    </Text>
                  </Pressable>
                )
              ) : (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>Get within 30m to fortify</Text>
                </View>
              )}
              {inRange && (
                isVisiting ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Visiting — +1 pt/hr</Text>
                  </View>
                ) : isPremium ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Auto-visiting</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnVisit]} onPress={onVisit}>
                    <Text style={styles.btnText}>Visit (+10 pts · +1 pt/hr)</Text>
                  </Pressable>
                )
              )}
            </>
          ) : capturedToday || isFortified ? (
            // ── Blocked enemy base — visit option + strategy hint ─────────────
            <>
              <View style={styles.capturedTodayBox}>
                <Text style={styles.capturedTodayTitle}>Locked until midnight</Text>
                <Text style={styles.capturedTodayBody}>
                  {isPremium
                    ? "You're earning +10 pts on arrival and +1 pt/hr automatically while you're within 30 m."
                    : "Tap Visit to earn +10 pts now and +1 pt/hr while you stay within 30 m."}{"\n\n"}
                  Their lock resets at midnight — come back first, capture it, and fortify straight away to hold it for the day.
                </Text>
              </View>
              {inRange && (
                isVisiting ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Visiting — +1 pt/hr</Text>
                  </View>
                ) : isPremium ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Auto-visiting</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnVisit]} onPress={onVisit}>
                    <Text style={styles.btnText}>Visit (+10 pts · +1 pt/hr)</Text>
                  </Pressable>
                )
              )}
            </>
          ) : (
            // ── Capturable (in range or out) ──────────────────────────────────
            <>
              <View style={styles.dailyBonusBanner}>
                <Text style={styles.dailyBonusTitle}>⚡ Daily First Capture Bonus — +{FIRST_CAPTURE_DAILY_BONUS} pts</Text>
                <Text style={styles.dailyBonusBody}>
                  {`First to capture this today earns +${baseCaptureValue} base value + ${FIRST_CAPTURE_DAILY_BONUS} daily bonus = `}
                  <Text style={styles.dailyBonusTotal}>{`+${totalCaptureBonus} pts`}</Text>
                  {isNeutral
                    ? ". Neutral bases hold at 50 — capture it to start the clock."
                    : ". Value rises +10 each day this base stays in enemy hands."}
                </Text>
              </View>
              <View style={styles.capturedTodayBox}>
                <Text style={styles.capturedTodayBody}>
                  {isNeutral
                    ? `Claim it — yours until midnight. Return tomorrow to fortify and start building your streak: each consecutive day you fortify adds +1 pt/hr.\n\nCapture nearby bases to form a corridor and multiply your passive earnings (×1.25–×2.00).`
                    : `Take it — locked until midnight the moment you capture. Come back tomorrow to fortify and hold your ground — every consecutive day fortified adds +1 pt/hr.\n\nCapture nearby bases to form a corridor and multiply your passive earnings (×1.25–×2.00).`}
                </Text>
              </View>
              {!isPremium && captureTokens !== undefined && inRange && (
                <Text style={styles.tokenNote}>
                  {captureTokens > 0
                    ? `${captureTokens} capture${captureTokens !== 1 ? "s" : ""} left today`
                    : "No captures left — refills at midnight"}
                </Text>
              )}
              {inRange ? (
                isPremium ? (
                  <View style={[styles.btn, styles.btnCapturing]}>
                    <Text style={styles.btnText}>Auto-capturing</Text>
                  </View>
                ) : captureTokens === 0 ? (
                  <View style={[styles.btn, styles.btnOwned]}>
                    <Text style={[styles.btnText, styles.btnTextMuted]}>No captures left — refills at midnight</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnCapture]} onPress={onCapture}>
                    <Text style={styles.btnText}>Capture</Text>
                  </Pressable>
                )
              ) : (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>Get within 30m to capture</Text>
                </View>
              )}
              {base.captured_by && inRange && (
                isVisiting ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Visiting — +1 pt/hr</Text>
                  </View>
                ) : isPremium ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Auto-visiting</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnVisit]} onPress={onVisit}>
                    <Text style={styles.btnText}>Visit (+10 pts · +1 pt/hr)</Text>
                  </Pressable>
                )
              )}
            </>
          )}
        </View>
      </ScrollView>

      {/* Corridor info sheet — rendered in a Modal so it overlays the full screen */}
      {corridorInfo && (
        <Modal
          transparent
          animationType="slide"
          visible={showCorridorSheet}
          onRequestClose={() => setShowCorridorSheet(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setShowCorridorSheet(false)} />
          <CorridorInfoSheet info={corridorInfo} onClose={() => setShowCorridorSheet(false)} />
        </Modal>
      )}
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
  closeTxt: { color: "#666", fontSize: 18, fontWeight: "600" },
  // paddingRight: 44 reserves space so the base name doesn't run under the ✕ button
  header: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8, paddingRight: 44 },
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
  gpsWeak: { color: "#E67E22", fontSize: 13, marginBottom: 8 },
  inRange: { color: "#4CAF50", fontSize: 13, marginBottom: 8 },
  corridorPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#111",
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 10,
    gap: 6,
  },
  corridorDot: { width: 8, height: 8, borderRadius: 4 },
  corridorPillText: { fontSize: 13, fontWeight: "700" },
  corridorPillChevron: { color: "#555", fontSize: 16, lineHeight: 18 },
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
  pointsLabel: { color: "#666", fontSize: 11, marginTop: 2 },
  pointsDaysNote: { color: "#FFD700", fontSize: 10, marginTop: 2, opacity: 0.8 },
  actions: { gap: 8 },
  btn: {
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: "center",
  },
  dailyBonusBanner: {
    backgroundColor: "#1A1500",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#FFD70044",
    padding: 14,
    marginBottom: 8,
  },
  dailyBonusTitle: { color: "#FFD700", fontSize: 14, fontWeight: "700", marginBottom: 6 },
  dailyBonusBody: { color: "#AAA", fontSize: 13, lineHeight: 19 },
  dailyBonusTotal: { color: "#FFD700", fontWeight: "800" },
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
  btnCapturing: { backgroundColor: "#1A3A1A", borderWidth: 1, borderColor: "#4CAF50" },
  btnFortify: { backgroundColor: "#3A4A8A" },
  btnFortifying: { backgroundColor: "#1A2040", borderWidth: 1, borderColor: "#3A4A8A" },
  btnVisit: { backgroundColor: "#5A3A8A" },
  btnVisiting: { backgroundColor: "#2A1A4A", borderWidth: 1, borderColor: "#5A3A8A" },
  btnOwned: { backgroundColor: "#111", borderWidth: 1, borderColor: "#333" },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  btnTextMuted: { color: "#666", fontSize: 14 },
  tokenNote: { color: "#888", fontSize: 12, textAlign: "center", marginBottom: 6 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
});
