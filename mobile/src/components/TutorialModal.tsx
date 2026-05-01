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
import { SafeAreaView } from "react-native-safe-area-context";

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
    body: "Get within 30 m of a base and tap Capture — ownership transfers instantly and the base locks until midnight. You cannot capture your own base or a teammate's base. Captures are only allowed between 08:00 and 20:00 local time.\n\nPremium: capture and fortify trigger automatically when you walk within range — no tap needed.",
  },
  {
    icon: "🪙",
    title: "Capture Tokens",
    body: "You have 5 capture tokens per day — each capture costs 1. Tokens reset every morning. Use them on the highest-value targets first.\n\nPremium: unlimited capture tokens.",
  },
  {
    icon: "📈",
    title: "Capture Bonus — the Rising Mechanic",
    body: "Every base has a capture value starting at 50 pts. While an enemy holds a base and nobody takes it, the value rises +10 every night — even if they fortify it. The longer they hold unchallenged, the bigger the bounty for finally breaking them. The first player to capture it each day earns that value plus a flat +25 Daily Bonus. So a base held 3 days without being taken is worth 80 + 25 = 105 pts. The moment it's captured it locks until midnight, then resets to 50. Neutral bases (no owner) stay at 50 — the rising mechanic only applies to held territory.",
  },
  {
    icon: "🔒",
    title: "Fortification",
    body: "Capturing a base auto-fortifies it — locked until midnight. To keep it locked tomorrow, walk within 30 m and tap Fortify. Each consecutive day you hold a base adds +1 pt/hr to your passive rate.\n\nFortification blocks captures but does not freeze the capture value — it still rises +10 overnight.\n\nFortifying your own base: +20 pts.\nFortifying a teammate's base: +30 pts.\n\nPremium: fortify triggers automatically on range entry.",
  },
  {
    icon: "⭐",
    title: "Strongholds",
    body: "Hold a base for 7 consecutive days and it becomes a Stronghold — a visual upgrade visible to everyone on the map.\n\nStrongholds are high-value targets: the first player to break one earns an extra +20 pts on top of the normal capture bonus. Defend them hard.",
  },
  {
    icon: "💰",
    title: "Passive Earnings",
    body: "You earn points every hour for each base you hold — no need to be there.\n\nBase rate: 2 pts/hr per base. Each consecutive day you hold a base adds +1 pt/hr on top — so a base held 5 days running earns 7 pts/hr.\n\nBases within 1000m of each other form a corridor and multiply the base rate:\n\n1 base → 2 pts/hr\n2 connected → ×1.25 per base\n3 connected → ×1.60 per base\n4+ connected → ×2.00 per base\n\nNo limit to corridor size. Applies to solo players and teams equally.",
  },
  {
    icon: "👥",
    title: "Teams",
    body: "Create or join a team of up to 5 players from anywhere — no location requirement. To join, use a team's 6-character join code. Find it in the Team tab and share it with your crew. The captain approves all join requests.\n\nTeammates cannot capture each other's bases — coordinate who covers which area. Any teammate can fortify any team base.",
  },
  {
    icon: "🛡️",
    title: "Team Defense",
    body: "Any teammate can fortify any base your team holds. If you own a base on the other side of the city, a nearby teammate can fortify it for you and earn +30 pts. The whole team benefits from everyone staying active.",
  },
  {
    icon: "🦶",
    title: "Visit Bonus",
    body: "Walk within 30 m of any held base and tap Visit to earn +10 pts on arrival, then +1 pt/hr while you stay. Works on your own bases, teammate bases, and locked enemy bases.\n\nPremium: visit (and fortify) start automatically — no tap needed.\n\nMax 3 unique bases per day.",
  },
  {
    icon: "🏆",
    title: "Season & Trophies",
    body: "Each month is a season. On the 1st, all bases reset to neutral and season points reset to zero. The top team earns the District Champions trophy — a permanent badge on every team member's profile. XP and personal achievements never reset.",
  },
];

export default function TutorialModal({ visible, onClose }: Props) {
  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent>
      <SafeAreaView style={styles.root}>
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
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0D0D0D" },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#1E1E1E",
  },
  headerTitle: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 1,
  },
  closeBtn: {
    position: "absolute",
    right: 20,
    padding: 4,
  },
  closeTxt: { color: "#666", fontSize: 18 },

  scroll: { padding: 20, paddingBottom: 40 },

  tagline: {
    color: "#4CAF50",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 3,
    textAlign: "center",
    marginBottom: 12,
  },
  intro: {
    color: "#AAAAAA",
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 28,
  },

  card: {
    backgroundColor: "#141414",
    borderWidth: 1,
    borderColor: "#222",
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
  cardTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  cardBody: { color: "#AAAAAA", fontSize: 14, lineHeight: 21 },

  gotItBtn: {
    backgroundColor: "#4CAF50",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 16,
  },
  gotItText: { color: "#000", fontSize: 16, fontWeight: "700" },
});
