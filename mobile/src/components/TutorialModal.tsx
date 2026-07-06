/**
 * TutorialModal — full-screen overlay explaining Terra's rules.
 * Triggered by the ? button on the map. Scrollable, dismissible.
 */
import React from "react";
import {
  Modal,
  View,
  Text,
  ScrollView,
  Pressable,
  StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as C from "../theme/colors";

interface Props {
  visible: boolean;
  onClose: () => void;
}

interface Section {
  icon: string;
  title: string;
  body: string;
}

const SECTIONS: Section[] = [
  {
    icon: "📍",
    title: "Bases",
    body: "The map is filled with real-world bases — parks and pedestrian areas in your city. Every base starts neutral. Bases stay owned until someone captures them. Nothing resets until the end of the month.",
  },
  {
    icon: "⚡",
    title: "Capturing a Base",
    body: "Get within 100m of a base and tap Capture — ownership transfers instantly and the base locks until midnight. One exception: whoever just lost the base has 2 HOURS to sprint back and reclaim it. Win the revenge fight and it's truly yours.\n\nYou cannot capture your own base or a teammate's base. Captures are only allowed between 08:00 and 20:00 local time.\n\nPremium: capture and fortify trigger automatically when you walk within range — no tap needed.",
  },
  {
    icon: "🪙",
    title: "Capture Tokens",
    body: "Everyone gets 5 capture tokens per day — each capture costs 1. Tokens reset at local midnight. Use them on the highest-value targets first.\n\nGhost bases (inactive owners) cost no token.",
  },
  {
    icon: "📈",
    title: "Capture Bonus — the Rising Mechanic",
    body: "Every base has a capture value starting at 50 pts. While an enemy holds a base and nobody takes it, the value rises +10 every night — even if they fortify it. The longer they hold unchallenged, the bigger the bounty for finally breaking them. The first player to capture it each day earns that value plus a flat +25 Daily Bonus. So a base held 3 days without being taken is worth 80 + 25 = 105 pts. The moment it's captured it locks until midnight, then resets to 50. Neutral bases (no owner) stay at 50 — the rising mechanic only applies to held territory.",
  },
  {
    icon: "🔒",
    title: "Fortification",
    body: "Capturing a base auto-fortifies it — locked until midnight (except the 2-hour revenge window for the previous owner). To keep it locked tomorrow, walk within 100m and tap Fortify. Each consecutive day you hold a base adds +1 pt/hr to your passive rate.\n\nFortification blocks captures but does not freeze the capture value — it still rises +10 overnight.\n\nFortifying earns no points for your own base — it's a defensive choice. Fortifying a teammate's base earns +10 pts.\n\nPremium: fortify triggers automatically on range entry.",
  },
  {
    icon: "⭐",
    title: "Strongholds",
    body: "Hold a base for 7 consecutive days and it becomes a Stronghold — a visual upgrade visible to everyone on the map.\n\nStrongholds are high-value targets: the first player to break one earns an extra +20 pts on top of the normal capture bonus. Defend them hard.",
  },
  {
    icon: "👑",
    title: "King of the Hill",
    body: "Each season, 2–3 bases in your city are randomly chosen as King of the Hill. They glow gold on the map and earn 2× the normal capture bonus — but they can never be fortified. Anyone can take them at any time during the capture window. They change every season reset.\n\nKOTH bases also earn 2× passive pts/hr. After capture there's a 1-hour cooldown before it can be taken again.",
  },
  {
    icon: "🌟",
    title: "Lucky Base",
    body: "Every day at 08:00, one random uncaptured base in your city becomes the Lucky Base. It glows with a star aura on the map and earns 3× the normal capture bonus. First come, first served — once someone captures it, the bonus is claimed for the day.",
  },
  {
    icon: "👻",
    title: "Ghost Bases",
    body: "If a player hasn't been active for 7+ days, their bases turn into Ghost Bases — dimmed on the map with a ghost icon. Ghost bases cost 0 capture tokens to take. Easy pickings for anyone walking by.",
  },
  {
    icon: "🎯",
    title: "Bounties",
    body: "When a player holds 5 or more bases, they get a bounty. Their bases show a red ring on the map. Capturing a bounty base earns +15 bonus points for each base the holder has above 4. A player with 8 bases means +60 bonus per capture. Take them down.",
  },
  {
    icon: "💰",
    title: "Passive Earnings",
    body: "You earn points every hour during play hours (08:00–20:00) for each base you hold — no need to be there. Nothing accrues overnight: the game rewards holding while the game is live.\n\nBase rate: 2 pts/hr per base. Each consecutive day you hold a base adds +1 pt/hr on top — capped at +7 — so a base held 7+ days running earns 9 pts/hr.\n\nBases within 1000m of each other form a corridor and multiply the base rate:\n\n1 base → ×1.00 (2 pts/hr)\n2 connected → ×1.25 per base\n3 connected → ×1.50 per base\n4 connected → ×1.75 per base\n5+ connected → ×2.00 per base\n\nNo limit to corridor size. Applies to solo players and teams equally.",
  },
  {
    icon: "👥",
    title: "Teams",
    body: "Create or join a team of up to 5 players. To join, use a team's 6-character join code — and be within 1.5 km of a teammate when you send the request (teams are neighborhood crews, not remote alliances). The captain approves all join requests.\n\nTeammates cannot capture each other's bases — coordinate who covers which area. Any teammate can fortify any team base.",
  },
  {
    icon: "🛡️",
    title: "Team Defense",
    body: "Any teammate can fortify any base your team holds. If you own a base on the other side of the city, a nearby teammate can fortify it for you and earn +10 pts.\n\nHeads up: bigger teams share the glory — team points scale with diminishing returns (a full team of 5 earns about 2.2× a solo player, not 5×), so small crews stay competitive.",
  },
  {
    icon: "🦶",
    title: "Visit Bonus",
    body: "Walk within 100m of any held base and tap Visit to earn +10 pts on arrival, then +3 pts for every hour you stay in range. Great for parks you hang out in.\n\nWorks on your own bases, teammate bases, and locked enemy bases.\n\nPremium: visit starts automatically on range entry.\n\nMax 3 unique bases per day.",
  },
  {
    icon: "🌅",
    title: "Daily Active Bonus",
    body: "Your first action of the day — capture, fortify, or visit — earns a +25 pts daily bonus on top of the normal reward. Show up every day to collect it.",
  },
  {
    icon: "🏆",
    title: "Season & Trophies",
    body: "Each month is a season. On the 1st, all bases reset to neutral and season points reset to zero. The top team earns the District Champions trophy — a permanent badge on every team member's profile.\n\nEnd-of-season awards: most captures, longest hold, biggest corridor, most fortifications.\n\nKing of the Hill bases are re-rolled each season. Total points and personal achievements never reset.",
  },
];

export default function TutorialModal({ visible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>How to Play</Text>
          <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={12}>
            <Text style={styles.closeTxt}>✕</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.tagline}>Capture. Hold. Dominate.</Text>
          <Text style={styles.intro}>
            Terra is a real-world territory game played in your city. Walk to
            bases, capture them, fortify them with your team, and top the
            leaderboard before the month resets.
          </Text>

          {SECTIONS.map((s) => (
            <View key={s.title} style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardIcon}>{s.icon}</Text>
                <Text style={styles.cardTitle}>{s.title}</Text>
              </View>
              <Text style={styles.cardBody}>{s.body}</Text>
            </View>
          ))}

          <Pressable style={styles.gotItBtn} onPress={onClose}>
            <Text style={styles.gotItText}>Got it — let's play</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.BG_PRIMARY },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.DIVIDER,
  },
  headerTitle: {
    color: C.TEXT_PRIMARY,
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 1,
  },
  closeBtn: {
    position: "absolute",
    right: 20,
    padding: 4,
  },
  closeTxt: { color: C.TEXT_SECONDARY, fontSize: 20, fontWeight: "600" },

  scroll: { padding: 20, paddingBottom: 80 },

  tagline: {
    color: C.BRAND_GREEN,
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 3,
    textAlign: "center",
    marginBottom: 12,
  },
  intro: {
    color: C.TEXT_SECONDARY,
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 28,
  },

  card: {
    backgroundColor: C.BG_CARD,
    borderWidth: 1,
    borderColor: C.BORDER,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 8,
  },
  cardIcon: { fontSize: 22 },
  cardTitle: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "700" },
  cardBody: { color: C.TEXT_SECONDARY, fontSize: 14, lineHeight: 21 },

  gotItBtn: {
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 16,
  },
  gotItText: { color: "#000", fontSize: 16, fontWeight: "700" },
});
