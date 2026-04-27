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
    body: "Get within 30 m of a base and tap Capture. Ownership transfers instantly. You cannot capture your own base or a teammate's base. Captures are only allowed between 08:00 and 20:00 local time.",
  },
  {
    icon: "🪙",
    title: "Capture Tokens",
    body: "You have 5 capture tokens per day — each capture costs 1. Tokens reset every morning. Use them on the highest-value targets first.",
  },
  {
    icon: "📈",
    title: "Capture Bonus — the Rising Mechanic",
    body: "Every base has a capture bonus that starts at 50 pts. Each day nobody captures it, the bonus rises by +10. The first player to capture a base that day earns the full bonus. Anyone who captures it later that same day gets 0 bonus — just ownership. The bonus resets to 50 the following night.",
  },
  {
    icon: "🔒",
    title: "Fortification",
    body: "Physically visit one of your bases (within 30 m) and tap Fortify. This locks the base for the rest of the day — no one can capture it — and freezes the bonus so it won't rise overnight. Fortification expires at midnight and must be renewed daily.\n\nFortifying your own base: +5 pts.\nFortifying a teammate's base: +20 pts.",
  },
  {
    icon: "💰",
    title: "Passive Earnings",
    body: "You earn points every hour for each base you hold — no need to be there. Bases within 1000m of each other form a corridor and earn a bonus:\n\n1 base → 1 pt/hr\n2 connected bases → ×1.10 per base\n3 connected bases → ×1.20 per base\n4+ connected bases → ×1.35 per base\n\nThis applies to solo players and teams equally.",
  },
  {
    icon: "👥",
    title: "Teams",
    body: "Create or join a team of up to 5 players. To join, use a team's 6-character join code — find it in the Team tab and share it with your crew. You must be within 1.5 km of the city to join. Each teammate has their own 5 tokens per day, so teams can capture far more bases than any solo player. Teammates cannot capture each other's bases — coordinate who covers which area.",
  },
  {
    icon: "🛡️",
    title: "Team Defense",
    body: "Any teammate can fortify any base your team holds. If you own a base on the other side of the city, a nearby teammate can fortify it for you and earn +20 pts. The whole team benefits from everyone staying active.",
  },
  {
    icon: "🏆",
    title: "Season & Trophies",
    body: "Each month is a season. On the 1st, all bases reset to neutral and season points reset to zero. The top team earns the District Champions trophy. The most efficient player (highest points per season) earns Most Efficient. Both trophies are permanent on your profile — XP never resets.",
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
