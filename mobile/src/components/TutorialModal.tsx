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
  SafeAreaView,
} from "react-native";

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
    body: "The map is filled with real-world bases — parks and pedestrian areas in your city. Every base starts neutral. Your goal is to capture and hold as many as possible.",
  },
  {
    icon: "🏃",
    title: "Capturing a Base",
    body: "Get within 30 m of a base, then tap Capture. You need to keep walking for 3 minutes inside the radius — the timer pauses if you stop moving. Complete the walk and the base is yours.",
  },
  {
    icon: "🪙",
    title: "Capture Tokens",
    body: "You get 5 capture tokens per day. Each capture attempt costs 1 token. Tokens reset every day, so use them wisely.",
  },
  {
    icon: "🔒",
    title: "24-Hour Lock",
    body: "After a base is captured it locks for 24 hours. No one can challenge it until the lock expires — so a successful capture always earns you at least a day of passive points.",
  },
  {
    icon: "💰",
    title: "Earning Points",
    body: "You earn points passively every hour for each base your team holds. Capturing a base earns a bonus. Retaking a stronghold earns even more. Points reset monthly — every 1st of the month is a fresh start.",
  },
  {
    icon: "👥",
    title: "Teams",
    body: "Create or join a team of up to 5 players. To join, you must physically be within 1.5 km of the city. Teamwork multiplies your passive income — connected bases in a corridor earn a 10–35% bonus.",
  },
  {
    icon: "⭐",
    title: "Strongholds",
    body: "Hold a base for 7 consecutive days and it becomes a Stronghold — visually upgraded and worth a +20 pt bonus for any enemy who manages to capture it. A high-value target.",
  },
  {
    icon: "🗺️",
    title: "Visit Bonus",
    body: "Spend 5+ minutes near any team-held base (not necessarily yours) to earn +25 pts. Max 3 different bases per day. Great for staying active on days you can't capture.",
  },
  {
    icon: "🏆",
    title: "Season & Trophies",
    body: "Each month is a season. The top team earns the District Champions trophy. The most efficient team (best points per member) earns Most Efficient. Both trophies are permanent on your profile.",
  },
  {
    icon: "🕗",
    title: "Capture Window",
    body: "Captures can only be started between 08:00 and 20:00 local time. Any capture still in progress at 20:00 is cancelled. Plan your day accordingly.",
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
            bases, capture them, defend them with your team, and top the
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
