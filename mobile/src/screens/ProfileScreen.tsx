import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable, Alert } from "react-native";
import { playersApi, PlayerStats } from "../services/api";
import { useGameStore } from "../store/useGameStore";

function xpToLevel(xp: number): { level: number; progress: number; nextXp: number } {
  const level = Math.floor(Math.sqrt(xp / 100)) + 1;
  const currentThreshold = Math.pow(level - 1, 2) * 100;
  const nextThreshold = Math.pow(level, 2) * 100;
  const progress = (xp - currentThreshold) / (nextThreshold - currentThreshold);
  return { level, progress: Math.min(progress, 1), nextXp: nextThreshold - xp };
}

export default function ProfileScreen() {
  const player = useGameStore((s) => s.player);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [premiumLoading, setPremiumLoading] = useState(false);

  useEffect(() => {
    if (!player?.id) return;
    setLoading(true);
    playersApi.getStats(player.id)
      .then(setStats)
      .finally(() => setLoading(false));
  }, [player?.id]);

  const handleActivatePremium = async () => {
    setPremiumLoading(true);
    try {
      const updated = await playersApi.activatePremium();
      setPlayer(updated);
      Alert.alert("Premium activated!", "Unlimited capture tokens. Go dominate.");
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setPremiumLoading(false);
    }
  };

  if (loading || !stats) {
    return <ActivityIndicator color="#4CAF50" style={{ flex: 1, backgroundColor: "#0D0D0D" }} />;
  }

  const { level, progress, nextXp } = xpToLevel(stats.xp);
  const distKm = (stats.distance_walked_m / 1000).toFixed(1);

  const isPremium = player?.is_premium ?? false;

  return (
    <ScrollView style={styles.container}>
      <View style={styles.usernameRow}>
        <Text style={styles.username}>{stats.username ?? "Anonymous"}</Text>
        {isPremium && <View style={styles.premiumBadge}><Text style={styles.premiumBadgeText}>PREMIUM</Text></View>}
      </View>

      {/* Premium card */}
      <View style={[styles.premiumCard, isPremium && styles.premiumCardActive]}>
        <View style={styles.premiumCardLeft}>
          <Text style={styles.premiumIcon}>⚡</Text>
          <View>
            <Text style={styles.premiumTitle}>{isPremium ? "Premium Active" : "Terra Premium"}</Text>
            <Text style={styles.premiumSub}>
              {isPremium ? "Unlimited capture tokens" : "Unlimited tokens · No daily cap"}
            </Text>
          </View>
        </View>
        {!isPremium && (
          <Pressable
            style={[styles.premiumBtn, premiumLoading && { opacity: 0.5 }]}
            onPress={handleActivatePremium}
            disabled={premiumLoading}
          >
            <Text style={styles.premiumBtnText}>{premiumLoading ? "..." : "Activate"}</Text>
          </Pressable>
        )}
      </View>

      {/* XP level */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Level {level}</Text>
        <View style={styles.xpBar}>
          <View style={[styles.xpFill, { width: `${progress * 100}%` }]} />
        </View>
        <Text style={styles.cardSub}>{nextXp.toLocaleString()} XP to Level {level + 1}</Text>
      </View>

      {/* Stats grid */}
      <View style={styles.grid}>
        {[
          { label: "All-time captures", val: stats.all_time_captures },
          { label: "Distance walked", val: `${distKm} km` },
          { label: "Season points", val: stats.season_points.toLocaleString() },
          { label: "Total points", val: stats.total_points.toLocaleString() },
        ].map((s) => (
          <View key={s.label} style={styles.statCard}>
            <Text style={styles.statVal}>{s.val}</Text>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </View>

      {/* Trophies */}
      {stats.trophies.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Trophies</Text>
          {stats.trophies.map((t) => (
            <View key={t.id} style={styles.trophyRow}>
              <Text style={styles.trophyIcon}>
                {t.type === "district_champions" ? "🏆" : "⚡"}
              </Text>
              <View>
                <Text style={styles.trophyName}>
                  {t.type === "district_champions" ? "District Champions" : "Most Efficient"}
                </Text>
                <Text style={styles.trophyDate}>
                  {new Date(t.awarded_at).toLocaleDateString()}
                </Text>
              </View>
            </View>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D", paddingTop: 56, paddingHorizontal: 20 },
  usernameRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 20 },
  username: { color: "#FFF", fontSize: 26, fontWeight: "800" },
  premiumBadge: { backgroundColor: "#FFD700", borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  premiumBadgeText: { color: "#000", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  premiumCard: {
    backgroundColor: "#1A1A1A",
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: "#2A2A2A",
  },
  premiumCardActive: { borderColor: "#FFD700", backgroundColor: "#1A1500" },
  premiumCardLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  premiumIcon: { fontSize: 28 },
  premiumTitle: { color: "#FFF", fontSize: 15, fontWeight: "700" },
  premiumSub: { color: "#888", fontSize: 12, marginTop: 2 },
  premiumBtn: { backgroundColor: "#FFD700", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 8 },
  premiumBtnText: { color: "#000", fontSize: 14, fontWeight: "800" },
  card: { backgroundColor: "#1A1A1A", borderRadius: 14, padding: 16, marginBottom: 16 },
  cardTitle: { color: "#FFF", fontSize: 18, fontWeight: "700", marginBottom: 8 },
  cardSub: { color: "#888", fontSize: 13, marginTop: 6 },
  xpBar: { height: 8, backgroundColor: "#333", borderRadius: 4, overflow: "hidden" },
  xpFill: { height: "100%", backgroundColor: "#4CAF50", borderRadius: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 24 },
  statCard: {
    width: "47%",
    backgroundColor: "#1A1A1A",
    borderRadius: 12, padding: 14,
  },
  statVal: { color: "#4CAF50", fontSize: 20, fontWeight: "700" },
  statLabel: { color: "#888", fontSize: 12, marginTop: 2 },
  sectionTitle: { color: "#FFF", fontSize: 16, fontWeight: "700", marginBottom: 12 },
  trophyRow: {
    flexDirection: "row", gap: 12, alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#1A1A1A",
  },
  trophyIcon: { fontSize: 28 },
  trophyName: { color: "#FFF", fontSize: 15, fontWeight: "600" },
  trophyDate: { color: "#888", fontSize: 12, marginTop: 2 },
});
