/**
 * ShareCard — shows a notable achievement card with a one-tap share button.
 * Rendered as a modal overlay. Dismisses on close or after sharing.
 */
import React from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Modal,
  Share,
} from "react-native";
import * as C from "../theme/colors";

export interface ShareMoment {
  type: "first_capture" | "stronghold" | "season_champion" | "milestone_captures" | "corridor_formed";
  title: string;
  subtitle: string;
  stat?: string;        // e.g. "50 pts" or "7 days"
  baseName?: string;
  teamName?: string;
  playerName?: string;
}

interface Props {
  moment: ShareMoment | null;
  onClose: () => void;
}

const CARD_COLORS: Record<ShareMoment["type"], { bg: string; accent: string; emoji: string }> = {
  first_capture:      { bg: C.BRAND_GREEN_BG, accent: C.BRAND_GREEN, emoji: "P" },
  stronghold:         { bg: C.GOLD_BG, accent: C.GOLD, emoji: "S" },
  season_champion:    { bg: "#1A0A2A", accent: C.PURPLE, emoji: "C" },
  milestone_captures: { bg: "#0A1A2A", accent: "#42A5F5", emoji: "M" },
  corridor_formed:    { bg: "#1A1000", accent: C.ORANGE, emoji: "K" },
};

const CARD_EMOJI: Record<ShareMoment["type"], string> = {
  first_capture:      "🏴",
  stronghold:         "⭐",
  season_champion:    "🏆",
  milestone_captures: "🎯",
  corridor_formed:    "🔗",
};

export default function ShareCard({ moment, onClose }: Props) {
  if (!moment) return null;

  const colors = CARD_COLORS[moment.type];
  const emoji = CARD_EMOJI[moment.type];

  const handleShare = async () => {
    const shareText = [
      `${emoji} ${moment.title}`,
      moment.subtitle,
      moment.stat ? moment.stat : "",
      "",
      "Playing TERRA — capture your city.",
    ].filter(Boolean).join("\n");

    try {
      const result = await Share.share({ message: shareText });
      if (result.action === Share.sharedAction) {
        onClose();
      }
      // If dismissed, don't close — let user try again or dismiss manually
    } catch {
      // Share sheet unavailable — silently ignore
    }
  };

  return (
    <Modal transparent animationType="fade" visible={!!moment} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.cardContainer}>
        <View style={[styles.card, { backgroundColor: colors.bg, borderColor: colors.accent + "44" }]}>
          <Text style={styles.emoji}>{emoji}</Text>
          <Text style={[styles.title, { color: colors.accent }]}>{moment.title}</Text>
          <Text style={styles.subtitle}>{moment.subtitle}</Text>
          {moment.stat ? (
            <View style={[styles.statBadge, { backgroundColor: colors.accent + "22", borderColor: colors.accent + "55" }]}>
              <Text style={[styles.statText, { color: colors.accent }]}>{moment.stat}</Text>
            </View>
          ) : null}
          {moment.baseName ? (
            <Text style={styles.detail}>{moment.baseName}</Text>
          ) : null}
          <View style={styles.brand}>
            <Text style={styles.brandText}>TERRA</Text>
          </View>
          <View style={styles.actions}>
            <Pressable style={[styles.shareBtn, { backgroundColor: colors.accent }]} onPress={handleShare}>
              <Text style={styles.shareBtnText}>Share</Text>
            </Pressable>
            <Pressable onPress={onClose} style={styles.dismissBtn}>
              <Text style={styles.dismissText}>Dismiss</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
  },
  cardContainer: {
    position: "absolute",
    bottom: 60,
    left: 24,
    right: 24,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 28,
    alignItems: "center",
  },
  emoji: { fontSize: 48, marginBottom: 12 },
  title: { fontSize: 22, fontWeight: "800", marginBottom: 6, textAlign: "center" },
  subtitle: { color: C.TEXT_SECONDARY, fontSize: 15, lineHeight: 21, textAlign: "center", marginBottom: 16 },
  statBadge: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 8,
    marginBottom: 12,
  },
  statText: { fontSize: 20, fontWeight: "800" },
  detail: { color: C.TEXT_TERTIARY, fontSize: 13, marginBottom: 16 },
  brand: { marginBottom: 20 },
  brandText: { color: C.NEUTRAL, fontSize: 12, fontWeight: "800", letterSpacing: 3 },
  actions: { width: "100%", gap: 8 },
  shareBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  shareBtnText: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700" },
  dismissBtn: { paddingVertical: 10, alignItems: "center" },
  dismissText: { color: C.TEXT_TERTIARY, fontSize: 14 },
});
