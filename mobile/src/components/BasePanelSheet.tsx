/**
 * Bottom sheet shown when tapping a base on the map.
 * Shows: name, owner, distance, capture bonus, fortification status.
 * Special base indicators: ghost, lucky, KOTH, bounty.
 * CTA: Capture / Your Base / Fortify / Get Closer.
 */
import React, { useMemo, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TouchableOpacity,
  ScrollView,
  Modal,
  TextInput,
  Alert,
  ActivityIndicator,
} from "react-native";
import * as C from "../theme/colors";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Base, basesApi, BaseHistoryEntry } from "../services/api";
import { distanceM } from "../utils/geo";
import CorridorInfoSheet, { CorridorInfo, CorridorBaseDetail } from "./CorridorInfoSheet";

interface Props {
  base: Base;
  onClose: () => void;
  onCapture: () => void;
  onFortify: () => void;
  onVisit: () => void;
  onNavigate?: () => void;
  playerLat: number | null;
  playerLon: number | null;
  gpsAccuracy: number | null;  // metres — null until first fix
  playerTeamId: string | null;
  playerId: string | null;
  isPremium?: boolean;
  isVisiting?: boolean;
  captureTokens?: number;
  /** True when this player/team lost this base within the last 2h — the server's
   *  revenge window lets them recapture despite same-day protection/fortification. */
  canRevenge?: boolean;
  corridorInfo?: CorridorInfo; // corridor bonus info for this base (undefined = no corridor)
  corridorBaseDetails?: CorridorBaseDetail[]; // premium: per-base breakdown
  corridorWhatIfMult?: number; // premium: multiplier if corridor grew by 1
  corridorNearbyTargets?: number; // premium: capturable bases within corridor range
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
  onNavigate,
  playerLat,
  playerLon,
  gpsAccuracy,
  playerTeamId,
  playerId,
  isPremium = false,
  isVisiting = false,
  captureTokens,
  canRevenge = false,
  corridorInfo,
  corridorBaseDetails,
  corridorWhatIfMult,
  corridorNearbyTargets,
}: Props) {
  const corridorMult = corridorInfo?.mult ?? 1.0;
  const [showCorridorSheet, setShowCorridorSheet] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<BaseHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFetched, setHistoryFetched] = useState(false);
  const [showNameModal, setShowNameModal] = useState(false);
  const [nameInput, setNameInput] = useState(base.custom_name ?? "");
  const [nameSaving, setNameSaving] = useState(false);
  const insets = useSafeAreaInsets();

  const loadHistory = useCallback(async () => {
    if (historyFetched) { setShowHistory((v) => !v); return; }
    setHistoryLoading(true);
    try {
      const res = await basesApi.history(base.id);
      setHistory(res.history);
      setHistoryFetched(true);
      setShowHistory(true);
    } catch {}
    setHistoryLoading(false);
  }, [base.id, historyFetched]);

  const handleSaveName = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setNameSaving(true);
    try {
      await basesApi.setName(base.id, trimmed);
      Alert.alert("Name saved!", `This base is now known as "${trimmed}".`);
      setShowNameModal(false);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    }
    setNameSaving(false);
  };

  const distM = useMemo(() => {
    if (playerLat === null || playerLon === null) return null;
    return distanceM(playerLat, playerLon, base.lat, base.lon);
  }, [playerLat, playerLon, base.lat, base.lon]);

  const today = todayStr();
  // Require GPS accuracy ≤ 50m for capture actions — too coarse and the
  // reported position could be outside the 100m capture radius entirely.
  // Allow captures when accuracy is unknown (null) — backend validates proximity
  // server-side via PostGIS. Only block when we KNOW accuracy is too coarse.
  const gpsGoodEnough = gpsAccuracy === null || gpsAccuracy <= 50;
  const physicallyClose = distM !== null && distM <= 100;
  const inRange = physicallyClose && gpsGoodEnough;
  const isNeutral = !base.team_id && !base.captured_by;

  // isOwned: player's own solo capture, OR any member of player's team
  const isOwned =
    (playerTeamId !== null && base.team_id === playerTeamId) ||
    (playerId !== null && base.captured_by === playerId);

  // isMyCapture: player personally captured it (to distinguish for fortify bonus labelling)
  const isMyCapture = playerId !== null && base.captured_by === playerId;

  // Capture window 08:00–20:00 — must match backend settings.capture_window_*.
  // Device-local time ≈ city-local time for a walk-outside game.
  const hourNow = new Date().getHours();
  const captureWindowOpen = hourNow >= 8 && hourNow < 20;

  const isFortified = base.fortified_until === today;
  // Same-day fortification: a base captured today is auto-fortified until midnight — cannot be recaptured.
  // KOTH bases use a 1hr cooldown instead of same-day protection, so capturedToday is false for them.
  const capturedToday = base.captured_at && !base.is_koth
    ? new Date(base.captured_at).toLocaleDateString("en-CA") === today
    : false;

  const CAPTURE_BONUS_PTS        = 50; // floor; rises +10/day unclaimed
  const FIRST_CAPTURE_DAILY_BONUS = 25; // added on top for the first capturer each day
  const HOLD_PTS_BASE = 2; // base pts per hour for holding

  // Total pts the first capturer earns today: (base value + daily bonus + stronghold) × multiplier + bounty
  const baseCaptureValue = base.capture_bonus_pts ?? CAPTURE_BONUS_PTS;
  const baseBeforeMult = baseCaptureValue + FIRST_CAPTURE_DAILY_BONUS + (base.is_stronghold ? 20 : 0);
  const captureMultiplier = base.is_koth ? 2 : base.is_lucky ? 3 : 1;
  const totalCaptureBonus = baseBeforeMult * captureMultiplier + (base.bounty_bonus ?? 0);

  // What an attacker would earn after capturing (consecutive_days resets to 0)
  const kothPassiveMult = base.is_koth ? 2 : 1;
  const holdingPtsPerHr = Math.round(HOLD_PTS_BASE * corridorMult * kothPassiveMult);

  // What the current holder actually earns this hour (includes days bonus, capped at 7)
  const holderPtsPerHr = holdingPtsPerHr + Math.min(base.consecutive_days, 7);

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
    ? "Held by a rival player"
    : "Neutral";

  // What the attacker would earn per hour AFTER capturing (consecutive_days resets to 0)
  const attackerHoldPtsPerHr = Math.round(HOLD_PTS_BASE * 1.0 * kothPassiveMult); // no corridor for attacker yet

  return (
    <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom + 50, 74) }]}>
      {/* Drag handle */}
      <View style={styles.dragHandle} />

      {/* Close */}
      <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.6} hitSlop={16} accessibilityLabel="Close" accessibilityRole="button">
        <Text style={styles.closeTxt}>✕</Text>
      </TouchableOpacity>

      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* Header — paddingRight reserves space for the absolute close button */}
        <View style={styles.header}>
          <View style={[styles.teamDot, { backgroundColor: base.team_color ?? "#555555" }]} />
          <Text style={[styles.name, base.is_ghost && styles.ghostName]}>{base.name}</Text>
          {isFortified && <Text style={styles.fortifiedBadge}>🔒</Text>}
        </View>

        {/* Custom name */}
        {base.custom_name ? (
          <Text style={styles.customName}>"{base.custom_name}"</Text>
        ) : null}

        {/* Special base badges */}
        {(base.is_stronghold || base.is_ghost || base.is_lucky || base.is_koth || base.has_bounty) ? (
          <View style={styles.badgeRow}>
            {base.is_stronghold && (
              <View style={[styles.badge, styles.badgeStronghold]}>
                <Text style={styles.badgeIcon}>🏰</Text>
                <Text style={styles.badgeText}>Stronghold: +20 pts to capture</Text>
              </View>
            )}
            {base.is_ghost && (
              <View style={[styles.badge, styles.badgeGhost]}>
                <Text style={styles.badgeIcon}>👻</Text>
                <Text style={styles.badgeText}>Ghost Base: 0 tokens</Text>
              </View>
            )}
            {base.is_lucky && !base.is_koth && (
              <View style={[styles.badge, styles.badgeLucky]}>
                <Text style={styles.badgeIcon}>⭐</Text>
                <Text style={styles.badgeText}>Lucky Base: 3× capture pts (+{baseBeforeMult * 3})</Text>
              </View>
            )}
            {base.is_koth && (
              <View style={[styles.badge, styles.badgeKoth]}>
                <Text style={styles.badgeIcon}>👑</Text>
                <Text style={styles.badgeText}>King of the Hill: 2× capture pts (+{baseBeforeMult * 2})</Text>
              </View>
            )}
            {base.has_bounty && (
              <View style={[styles.badge, styles.badgeBounty]}>
                <Text style={styles.badgeIcon}>🎯</Text>
                <Text style={styles.badgeText}>Bounty: +{base.bounty_bonus} pts</Text>
              </View>
            )}
          </View>
        ) : null}

        {/* Owner + days held + current earnings */}
        <View style={styles.metaRow}>
          <Text style={[styles.meta, isOwned && styles.metaOwned]}>{ownerLabel}</Text>
          {base.consecutive_days > 0 && (
            <Text style={styles.metaBadge}>{base.consecutive_days}d held</Text>
          )}
          {!isNeutral && !isOwned && (
            <Text style={styles.metaBadge}>+{holderPtsPerHr} pts/hr</Text>
          )}
          {capturedToday && (
            <Text style={styles.safeTag}>Fortified today</Text>
          )}
          {!capturedToday && isFortified && (
            <Text style={styles.fortifiedTag}>🔒 Fortified</Text>
          )}
        </View>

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

        {/* Points breakdown */}
        <View style={styles.pointsRow}>
          {!isOwned && (capturedToday || isFortified) ? (
            /* ── Enemy fortified: gray capture, highlight visit ──────────── */
            <>
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, styles.pointsGray]}>+{totalCaptureBonus}</Text>
                <Text style={styles.pointsLabel}>
                  {captureMultiplier > 1 ? `capture (${captureMultiplier}×)` : "capture bonus"}
                </Text>
                <Text style={[styles.pointsDaysNote, { color: C.TEXT_TERTIARY }]}>🔒 fortified today</Text>
              </View>
              <View style={styles.pointsDivider} />
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, styles.pointsGray]}>+{attackerHoldPtsPerHr}</Text>
                <Text style={styles.pointsLabel}>pts/hr if yours</Text>
                <Text style={styles.pointsDaysNote}>+1/day held</Text>
              </View>
              <View style={styles.pointsDivider} />
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, { color: "#BB86FC" }]}>+10</Text>
                <Text style={[styles.pointsLabel, { color: "#BB86FC" }]}>visit now!</Text>
                <Text style={styles.pointsDaysNote}>then +3 pts/hr</Text>
              </View>
            </>
          ) : !isOwned ? (
            /* ── Enemy capturable ──────────────────────────────────────── */
            <>
              <View style={styles.pointsBox}>
                <Text style={styles.pointsVal}>+{totalCaptureBonus}</Text>
                <Text style={styles.pointsLabel}>
                  {captureMultiplier > 1 ? `capture (${captureMultiplier}×)` : "capture bonus"}
                </Text>
                <Text style={styles.pointsDaysNote}>
                  {captureMultiplier > 1
                    ? `${baseCaptureValue}+${FIRST_CAPTURE_DAILY_BONUS} × ${captureMultiplier}`
                    : `incl. +${FIRST_CAPTURE_DAILY_BONUS} daily`}
                </Text>
              </View>
              <View style={styles.pointsDivider} />
              <View style={styles.pointsBox}>
                <Text style={styles.pointsVal}>+{attackerHoldPtsPerHr}</Text>
                <Text style={styles.pointsLabel}>your pts/hr after</Text>
                <Text style={styles.pointsDaysNote}>+1/day held</Text>
              </View>
            </>
          ) : (
            /* ── Your base ─────────────────────────────────────────────── */
            <>
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, styles.pointsGreen]}>+{holderPtsPerHr}</Text>
                <Text style={styles.pointsLabel}>pts/hr (holding)</Text>
                {base.consecutive_days > 0 && (
                  <Text style={styles.pointsDaysNote}>+{Math.min(base.consecutive_days, 7)} from {base.consecutive_days}d held</Text>
                )}
              </View>
              <View style={styles.pointsDivider} />
              <View style={styles.pointsBox}>
                <Text style={[styles.pointsVal, styles.pointsGreen]}>+10</Text>
                <Text style={styles.pointsLabel}>visit (+3/hr)</Text>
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
                    <Text style={styles.pointsLabel}>{base.is_stronghold ? "attacker earns (+20)" : "attacker earns"}</Text>
                  </>
                )}
              </View>
            </>
          )}
        </View>

        {/* Fortified explanation — shown for enemy fortified bases, before history */}
        {!isOwned && !isNeutral && (capturedToday || isFortified) && (
          <View style={styles.fortifiedExplainer}>
            <Text style={styles.fortifiedExplainerTitle}>🔒 Fortified today</Text>
            <Text style={styles.fortifiedExplainerBody}>
              You can't capture this base today, but you can still visit to earn points. Walk within 100m and tap Visit — you'll earn +10 pts on arrival, then +3 pts/hr until someone else captures it.
            </Text>
            <Text style={styles.fortifiedExplainerTomorrow}>
              Try to capture it tomorrow morning before {base.captured_by_username ?? "the holder"} fortifies again.
            </Text>
          </View>
        )}

        {/* Secondary actions — navigate, history, name */}
        <View style={styles.secondaryActions}>
          {!inRange && onNavigate && (
            <Pressable style={[styles.secondaryBtn, styles.secondaryBtnNav]} onPress={() => { onNavigate(); onClose(); }}>
              <Text style={[styles.secondaryBtnText, { color: "#4CAF50" }]}>🧭 Go</Text>
            </Pressable>
          )}
          <Pressable
            style={styles.secondaryBtn}
            onPress={loadHistory}
            disabled={historyLoading}
          >
            {historyLoading
              ? <ActivityIndicator size="small" color="#888" />
              : <Text style={styles.secondaryBtnText}>📋 History</Text>
            }
          </Pressable>
          {isOwned && base.consecutive_days >= 14 && (
            <Pressable style={styles.secondaryBtn} onPress={() => setShowNameModal(true)}>
              <Text style={styles.secondaryBtnText}>✏️ Name This Base</Text>
            </Pressable>
          )}
          {!isOwned && (
            <Pressable
              style={styles.secondaryBtn}
              onPress={() => {
                Alert.alert(
                  "Flag this base?",
                  "Report if this location is inaccessible, private, unsafe, or incorrectly placed.",
                  [
                    { text: "Cancel", style: "cancel" },
                    { text: "Inaccessible", onPress: () => basesApi.flag(base.id, "inaccessible").catch(() => {}) },
                    { text: "Private Property", onPress: () => basesApi.flag(base.id, "private").catch(() => {}) },
                    { text: "Unsafe", style: "destructive", onPress: () => basesApi.flag(base.id, "unsafe").catch(() => {}) },
                  ],
                );
              }}
            >
              <Text style={styles.secondaryBtnText}>🚩 Flag</Text>
            </Pressable>
          )}
        </View>

        {/* History expandable section */}
        {showHistory && (
          <View style={styles.historySection}>
            <View style={styles.historySectionHeader}>
              <Text style={styles.historySectionTitle}>Recent Activity</Text>
              <Pressable onPress={() => setShowHistory(false)} hitSlop={12}>
                <Text style={styles.historySectionClose}>✕</Text>
              </Pressable>
            </View>
            {history.length === 0 ? (
              <Text style={styles.historyEmpty}>No activity recorded yet.</Text>
            ) : (
              history.slice(0, 8).map((entry) => (
                <View key={entry.id} style={styles.historyRow}>
                  <Text style={styles.historyAction}>
                    {entry.action === "captured"    ? "🏴 Captured"   :
                     entry.action === "fortified"   ? "🔒 Fortified"  :
                     entry.action === "lost"        ? "💀 Lost"        :
                                                      "⬜ Neutralized"}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.historyPlayer}>
                      {entry.players?.username ?? "Anonymous"}
                    </Text>
                    <Text style={styles.historyDate}>
                      {new Date(entry.created_at).toLocaleDateString()}
                    </Text>
                  </View>
                  {entry.points > 0 && (
                    <Text style={styles.historyPts}>+{entry.points}</Text>
                  )}
                </View>
              ))
            )}
          </View>
        )}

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
              ) : base.is_koth ? (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>KOTH bases cannot be fortified</Text>
                </View>
              ) : inRange ? (
                  <Pressable style={[styles.btn, styles.btnFortify]} onPress={onFortify} accessibilityLabel={isMyCapture ? "Fortify your base, blocks captures today" : "Fortify teammate's base, plus 10 points"} accessibilityRole="button">
                    <Text style={styles.btnText}>
                      {isMyCapture ? "Fortify Base (blocks captures today)" : "Fortify Teammate's Base (+10 pts)"}
                    </Text>
                  </Pressable>
              ) : (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>Get within 100m to fortify</Text>
                </View>
              )}
              {inRange && (
                isVisiting ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Visiting — +3 pts/hr while nearby</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnVisit]} onPress={onVisit} accessibilityLabel="Visit base, plus 10 points then 3 per hour" accessibilityRole="button">
                    <Text style={styles.btnText}>Visit (+10 pts, +3 pts/hr while nearby)</Text>
                  </Pressable>
                )
              )}
            </>
          ) : (capturedToday || isFortified) && !canRevenge ? (
            // ── Blocked enemy base — visit first, then tomorrow tip ───────────
            // (revenge-eligible players fall through to the capture branch below)
            <>
              {/* Primary action: VISIT */}
              {isVisiting ? (
                <View style={[styles.btn, styles.btnVisiting]}>
                  <Text style={styles.btnText}>Visiting — +3 pts/hr while nearby</Text>
                </View>
              ) : inRange ? (
                isPremium ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Auto-visiting — +10 pts then +3 pts/hr</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnVisit]} onPress={onVisit} accessibilityLabel="Visit base, plus 10 points then 3 per hour" accessibilityRole="button">
                    <Text style={styles.btnText}>Visit (+10 pts, +3 pts/hr while nearby)</Text>
                  </Pressable>
                )
              ) : (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>Get within 100m to visit</Text>
                </View>
              )}

            </>
          ) : (
            // ── Capturable (in range or out) — includes revenge recaptures ────
            <>
              {canRevenge && (
                <View style={[styles.dailyBonusBanner, styles.revengeBanner]}>
                  <Text style={styles.revengeTitle}>⚡ Revenge window open!</Text>
                  <Text style={styles.dailyBonusBody}>
                    You lost this base in the last 2 hours — take it back now, before the window closes.
                  </Text>
                </View>
              )}
              <View style={styles.dailyBonusBanner}>
                <Text style={styles.dailyBonusTitle}>⚡ Daily First Capture Bonus: +{FIRST_CAPTURE_DAILY_BONUS} pts</Text>
                <Text style={styles.dailyBonusBody}>
                  {isNeutral
                    ? "Neutral bases hold at 50: capture it to start the clock."
                    : "Value rises +10 each day this base stays in enemy hands."}
                </Text>
              </View>
              <View style={styles.capturedTodayBox}>
                <Text style={styles.capturedTodayBody}>
                  {isNeutral
                    ? `Claim it — yours until midnight (but whoever just lost a base gets 2 hours to strike back). Return tomorrow to fortify and start building your streak: each consecutive day you fortify adds +1 pt/hr.\n\nCapture nearby bases to form a corridor and multiply your passive earnings (×1.25–×2.00).`
                    : `Take it — protected until midnight, except the previous owner has 2 hours to win it back. Expect a fight!\n\nCome back tomorrow to fortify — every consecutive day fortified adds +1 pt/hr. Capture nearby bases to form a corridor and multiply your passive earnings (×1.25–×2.00).`}
                </Text>
              </View>
              {captureTokens !== undefined && inRange && (
                <Text style={styles.tokenNote}>
                  {captureTokens > 0
                    ? `${captureTokens} capture${captureTokens !== 1 ? "s" : ""} left today`
                    : "No captures left — refills at midnight"}
                </Text>
              )}
              {!captureWindowOpen ? (
                // Never show an enabled Capture button the server will reject —
                // evening installs used to walk to a base and hit a raw error.
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>
                    {new Date().getHours() < 8
                      ? "Captures open at 08:00 — scout your targets now"
                      : "Captures closed for tonight — they reopen at 08:00"}
                  </Text>
                </View>
              ) : inRange ? (
                // Ghost bases cost no token — free players with 0 tokens can still take them.
                captureTokens === 0 && !base.is_ghost ? (
                  <View style={[styles.btn, styles.btnOwned]}>
                    <Text style={[styles.btnText, styles.btnTextMuted]}>No captures left — refills at midnight</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnCapture]} onPress={onCapture} accessibilityLabel={canRevenge ? "Recapture this base" : "Capture this base"} accessibilityRole="button">
                    <Text style={styles.btnText}>{base.is_ghost ? "Capture (free — ghost base)" : canRevenge ? "Recapture — Revenge!" : "Capture"}</Text>
                  </Pressable>
                )
              ) : (
                <View style={[styles.btn, styles.btnOwned]}>
                  <Text style={[styles.btnText, styles.btnTextMuted]}>Get within 100m to capture</Text>
                </View>
              )}
              {base.captured_by && inRange && (
                isVisiting ? (
                  <View style={[styles.btn, styles.btnVisiting]}>
                    <Text style={styles.btnText}>Visiting — +3 pts/hr while nearby</Text>
                  </View>
                ) : (
                  <Pressable style={[styles.btn, styles.btnVisit]} onPress={onVisit} accessibilityLabel="Visit base, plus 10 points then 3 per hour" accessibilityRole="button">
                    <Text style={styles.btnText}>Visit (+10 pts, +3 pts/hr while nearby)</Text>
                  </Pressable>
                )
              )}
            </>
          )}
        </View>
      </ScrollView>

      {/* Name base modal */}
      <Modal
        transparent
        animationType="fade"
        visible={showNameModal}
        onRequestClose={() => setShowNameModal(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setShowNameModal(false)} />
        <View style={styles.nameModal}>
          <Text style={styles.nameModalTitle}>Name This Base</Text>
          <Text style={styles.nameModalSub}>
            You've held this base for {base.consecutive_days} days. Give it a name that lasts.
          </Text>
          <TextInput
            style={styles.nameInput}
            value={nameInput}
            onChangeText={setNameInput}
            placeholder="e.g. The Fortress"
            placeholderTextColor="#555"
            maxLength={40}
            autoFocus
          />
          <Pressable
            style={[styles.nameSaveBtn, nameSaving && { opacity: 0.5 }]}
            onPress={handleSaveName}
            disabled={nameSaving}
          >
            <Text style={styles.nameSaveBtnText}>{nameSaving ? "Saving…" : "Save Name"}</Text>
          </Pressable>
          <Pressable onPress={() => setShowNameModal(false)} style={{ marginTop: 10 }}>
            <Text style={styles.nameCancelText}>Cancel</Text>
          </Pressable>
        </View>
      </Modal>

      {/* Corridor info sheet — rendered in a Modal so it overlays the full screen */}
      {corridorInfo && (
        <Modal
          transparent
          animationType="slide"
          visible={showCorridorSheet}
          onRequestClose={() => setShowCorridorSheet(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setShowCorridorSheet(false)} />
          <CorridorInfoSheet
            info={corridorInfo}
            onClose={() => setShowCorridorSheet(false)}
            isPremium={isPremium}
            baseDetails={corridorBaseDetails}
            whatIfMult={corridorWhatIfMult}
            nearbyTargets={corridorNearbyTargets}
          />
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
    backgroundColor: C.BORDER_LIGHT,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 12,
  },
  closeBtn: { position: "absolute", top: 20, right: 14, padding: 10, zIndex: 1 },
  closeTxt: { color: C.TEXT_TERTIARY, fontSize: 18, fontWeight: "600" },
  // paddingRight: 44 reserves space so the base name doesn't run under the ✕ button
  header: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 8, paddingRight: 44 },
  teamDot: { width: 14, height: 14, borderRadius: 7 },
  name: { color: "#FFFFFF", fontSize: 22, fontWeight: "700", flex: 1 },
  fortifiedBadge: { fontSize: 18 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" },
  meta: { color: C.TEXT_SECONDARY, fontSize: 14 },
  metaOwned: { color: C.BRAND_GREEN, fontWeight: "600" },
  metaBadge: {
    backgroundColor: C.BG_CARD,
    color: C.TEXT_SECONDARY,
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  fortifiedTag: {
    backgroundColor: C.FORTIFY_BG,
    color: C.FORTIFY_BLUE,
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  safeTag: {
    backgroundColor: C.BRAND_GREEN_BG,
    color: C.BRAND_GREEN,
    fontSize: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  distance: { color: C.TEXT_TERTIARY, fontSize: 13, marginBottom: 8 },
  gpsWeak: { color: C.ORANGE, fontSize: 13, marginBottom: 8 },
  inRange: { color: C.BRAND_GREEN, fontSize: 13, marginBottom: 8 },
  corridorPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: C.BG_CARD,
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
    backgroundColor: C.BG_CARD,
    borderRadius: 14,
    marginBottom: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  pointsBox: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 12,
  },
  pointsDivider: { width: 1, backgroundColor: C.BORDER },
  pointsVal: { color: C.GOLD, fontSize: 24, fontWeight: "800" },
  pointsGreen: { color: C.BRAND_GREEN },
  pointsGray: { color: C.TEXT_MUTED },
  pointsLabel: { color: C.TEXT_TERTIARY, fontSize: 11, marginTop: 2 },
  pointsDaysNote: { color: C.GOLD_DIM, fontSize: 10, marginTop: 2, opacity: 0.9 },
  actions: { gap: 8 },
  btn: {
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
  },
  dailyBonusBanner: {
    backgroundColor: C.GOLD_BG,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.GOLD + "44",
    padding: 14,
    marginBottom: 8,
  },
  dailyBonusTitle: { color: C.GOLD, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  dailyBonusBody: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 19 },
  revengeBanner: { backgroundColor: "#2A0A0A", borderColor: C.RED + "66" },
  revengeTitle: { color: C.RED, fontSize: 14, fontWeight: "800", marginBottom: 6 },
  dailyBonusTotal: { color: C.GOLD, fontWeight: "800" },
  capturedTodayBox: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2A3A2A",
    padding: 14,
  },
  capturedTodayTitle: { color: C.BRAND_GREEN, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  capturedTodayBody: { color: "#888", fontSize: 13, lineHeight: 19 },
  fortifiedExplainer: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.FORTIFY_BLUE + "33",
    padding: 14,
    marginBottom: 12,
  },
  fortifiedExplainerTitle: { color: C.FORTIFY_BLUE, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  fortifiedExplainerBody: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 19, marginBottom: 8 },
  fortifiedExplainerTomorrow: { color: "#888", fontSize: 12, lineHeight: 17, fontStyle: "italic" },
  btnCapture: { backgroundColor: C.BRAND_GREEN },
  btnCapturing: { backgroundColor: C.BRAND_GREEN_BG, borderWidth: 1, borderColor: C.BRAND_GREEN },
  btnFortify: { backgroundColor: C.FORTIFY_BLUE },
  btnFortifying: { backgroundColor: C.FORTIFY_BG, borderWidth: 1, borderColor: C.FORTIFY_BLUE },
  btnVisit: { backgroundColor: C.PURPLE_DIM },
  btnVisiting: { backgroundColor: C.PURPLE_BG, borderWidth: 1, borderColor: C.PURPLE },
  btnOwned: { backgroundColor: C.BG_CARD, borderWidth: 1, borderColor: C.BORDER_LIGHT },
  btnText: { color: "#FFFFFF", fontSize: 17, fontWeight: "700" },
  btnTextMuted: { color: C.TEXT_TERTIARY, fontSize: 14 },
  tokenNote: { color: "#888", fontSize: 12, textAlign: "center", marginBottom: 6 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  // Custom name
  customName: {
    color: "#AAAAAA",
    fontSize: 13,
    fontStyle: "italic",
    marginTop: -4,
    marginBottom: 8,
    paddingLeft: 24,
  },
  ghostName: { opacity: 0.5 },
  // Special base badges
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 10,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  badgeGhost: {
    backgroundColor: C.BG_ELEVATED,
    borderColor: C.BORDER_LIGHT,
  },
  badgeStronghold: {
    backgroundColor: "#2A1F00",
    borderColor: "#FFD70066",
  },
  badgeLucky: {
    backgroundColor: C.GOLD_BG,
    borderColor: C.GOLD + "66",
  },
  badgeKoth: {
    backgroundColor: C.ORANGE_BG,
    borderColor: C.ORANGE + "66",
  },
  badgeBounty: {
    backgroundColor: C.RED_BG,
    borderColor: C.RED + "44",
  },
  badgeIcon: { fontSize: 14 },
  badgeText: { fontSize: 12, fontWeight: "600", color: C.TEXT_PRIMARY },
  // Secondary action buttons (history / name)
  secondaryActions: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: C.BG_CARD,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  secondaryBtnNav: { borderColor: "#4CAF5044" },
  secondaryBtnText: { color: C.TEXT_SECONDARY, fontSize: 13, fontWeight: "600" },
  // History section
  historySection: {
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.BORDER,
    padding: 14,
    marginBottom: 12,
  },
  historySectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  historySectionTitle: { color: "#FFF", fontSize: 14, fontWeight: "700" },
  historySectionClose: { color: "#555", fontSize: 16 },
  historyEmpty: { color: "#555", fontSize: 13, textAlign: "center", paddingVertical: 8 },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: "#1A1A1A",
  },
  historyAction: { fontSize: 13, minWidth: 90 },
  historyPlayer: { color: C.TEXT_PRIMARY, fontSize: 13, fontWeight: "600" },
  historyDate: { color: "#666", fontSize: 11, marginTop: 1 },
  historyPts: { color: C.GOLD, fontSize: 13, fontWeight: "700" },
  // Name base modal
  nameModal: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: C.BG_ELEVATED,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    paddingBottom: 40,
  },
  nameModalTitle: { color: "#FFF", fontSize: 20, fontWeight: "800", marginBottom: 6 },
  nameModalSub: { color: "#888", fontSize: 13, lineHeight: 19, marginBottom: 16 },
  nameInput: {
    backgroundColor: C.BG_INPUT,
    borderRadius: 10,
    padding: 14,
    color: "#FFF",
    fontSize: 16,
    borderWidth: 1,
    borderColor: C.BORDER_LIGHT,
    marginBottom: 12,
  },
  nameSaveBtn: {
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: "center",
  },
  nameSaveBtnText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  nameCancelText: { color: "#666", textAlign: "center", paddingVertical: 10, fontSize: 15 },
});
