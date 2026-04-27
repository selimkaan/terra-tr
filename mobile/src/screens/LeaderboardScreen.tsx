import React, { useEffect, useRef, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator
} from "react-native";
import { leaderboardApi, LeaderboardTeam, LeaderboardPlayer } from "../services/api";
import { useGameStore } from "../store/useGameStore";

type Tab = "teams" | "players";

export default function LeaderboardScreen() {
  const player = useGameStore((s) => s.player);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);

  const [tab, setTab] = useState<Tab>("teams");
  const [teams, setTeams] = useState<LeaderboardTeam[]>([]);
  const [players, setPlayers] = useState<LeaderboardPlayer[]>([]);
  const [loading, setLoading] = useState(false);

  // Use a ref for lat/lon so GPS jitter doesn't re-trigger fetches.
  // District scope (5km) doesn't change as the player walks around.
  const coordsRef = useRef({ lat: userLat, lon: userLon });
  useEffect(() => { coordsRef.current = { lat: userLat, lon: userLon }; }, [userLat, userLon]);

  const CACHE_TTL = 60_000;
  const cache = useRef<{
    teams: { data: LeaderboardTeam[]; ts: number } | null;
    players: { data: LeaderboardPlayer[]; ts: number } | null;
  }>({ teams: null, players: null });

  useEffect(() => {
    const { lat, lon } = coordsRef.current;
    if (!player?.city_id || !lat || !lon) return;

    if (tab === "teams") {
      const cached = cache.current.teams;
      if (cached && Date.now() - cached.ts < CACHE_TTL) { setTeams(cached.data); return; }
      setLoading(true);
      leaderboardApi.teams(player.city_id, lat, lon)
        .then((r) => { cache.current.teams = { data: r.teams, ts: Date.now() }; setTeams(r.teams); })
        .finally(() => setLoading(false));
    } else {
      const cached = cache.current.players;
      if (cached && Date.now() - cached.ts < CACHE_TTL) { setPlayers(cached.data); return; }
      setLoading(true);
      leaderboardApi.players(player.city_id, lat, lon)
        .then((r) => { cache.current.players = { data: r.players, ts: Date.now() }; setPlayers(r.players); })
        .finally(() => setLoading(false));
    }
  }, [tab, player?.city_id]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>District Standings</Text>
      <Text style={styles.subtitle}>Season points</Text>

      <View style={styles.tabs}>
        {(["teams", "players"] as Tab[]).map((t) => (
          <Pressable
            key={t}
            style={[styles.tab, tab === t && styles.tabActive]}
            onPress={() => setTab(t)}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
              {t === "teams" ? "Teams" : "Players"}
            </Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator color="#4CAF50" style={{ marginTop: 32 }} />
      ) : tab === "teams" ? (
        <FlatList
          data={teams}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => (
            <View style={[styles.row, item.id === player?.team_id && styles.ownRow]}>
              <Text style={styles.rank}>#{index + 1}</Text>
              <View style={[styles.teamDot, { backgroundColor: item.color }]} />
              <View style={styles.info}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.meta}>
                  {item.member_count} members · {item.bases_held} bases
                </Text>
              </View>
              <View style={styles.scoreCol}>
                <Text style={styles.pts}>{item.season_points.toLocaleString()}</Text>
                <Text style={styles.pph}>{item.pts_per_hour ?? 0} pts/hr</Text>
              </View>
            </View>
          )}
          ListEmptyComponent={<Text style={styles.empty}>No teams in your district yet</Text>}
        />
      ) : (
        <FlatList
          data={players}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => (
            <View style={[styles.row, item.id === player?.id && styles.ownRow]}>
              <Text style={styles.rank}>#{index + 1}</Text>
              <View style={styles.info}>
                <Text style={styles.name}>{item.username}</Text>
                <Text style={styles.meta}>
                  {item.bases_held ?? 0} bases
                  {item.team_name ? (
                    <Text style={{ color: item.team_color ?? "#888" }}> · {item.team_name}</Text>
                  ) : null}
                </Text>
              </View>
              <View style={styles.scoreCol}>
                <Text style={styles.pts}>{item.season_points.toLocaleString()}</Text>
                <Text style={styles.pph}>{item.pts_per_hour ?? 0} pts/hr</Text>
              </View>
            </View>
          )}
          ListEmptyComponent={<Text style={styles.empty}>No players found</Text>}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D", paddingTop: 56 },
  title: { color: "#FFF", fontSize: 22, fontWeight: "800", paddingHorizontal: 20 },
  subtitle: { color: "#666", fontSize: 13, paddingHorizontal: 20, marginBottom: 16 },
  tabs: { flexDirection: "row", marginHorizontal: 20, marginBottom: 8, gap: 8 },
  tab: {
    flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: "center",
    backgroundColor: "#1A1A1A",
  },
  tabActive: { backgroundColor: "#2A2A2A" },
  tabText: { color: "#888", fontSize: 15, fontWeight: "600" },
  tabTextActive: { color: "#FFF" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#1A1A1A",
    gap: 10,
  },
  ownRow: { backgroundColor: "#1A2A1A" },
  rank: { color: "#666", fontSize: 14, width: 28 },
  teamDot: { width: 10, height: 10, borderRadius: 5 },
  info: { flex: 1 },
  name: { color: "#FFF", fontSize: 16, fontWeight: "600" },
  meta: { color: "#888", fontSize: 13, marginTop: 2 },
  scoreCol: { alignItems: "flex-end" },
  pts: { color: "#4CAF50", fontSize: 16, fontWeight: "700" },
  pph: { color: "#555", fontSize: 11, marginTop: 2 },
  empty: { color: "#555", textAlign: "center", marginTop: 48, fontSize: 15 },
});
