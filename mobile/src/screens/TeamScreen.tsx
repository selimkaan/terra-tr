import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, Pressable, FlatList, TextInput,
  Alert, ActivityIndicator, ScrollView
} from "react-native";
import { teamsApi, TeamDetail, JoinRequest } from "../services/api";
import { useGameStore } from "../store/useGameStore";

export default function TeamScreen() {
  const player = useGameStore((s) => s.player);
  const team = useGameStore((s) => s.team);
  const setTeam = useGameStore((s) => s.setTeam);

  const [teamDetail, setTeamDetail] = useState<TeamDetail | null>(null);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamColor, setNewTeamColor] = useState("#4CAF50");

  useEffect(() => {
    if (!player?.team_id) return;
    setLoading(true);
    teamsApi.get(player.team_id)
      .then((t) => { setTeamDetail(t); setTeam(t); })
      .finally(() => setLoading(false));
  }, [player?.team_id]);

  // Captains fetch pending join requests
  useEffect(() => {
    if (!player?.team_id || !teamDetail || teamDetail.captain_id !== player.id) return;
    teamsApi.getJoinRequests(player.team_id)
      .then((r) => setJoinRequests(r.requests))
      .catch(() => {});
  }, [player?.team_id, teamDetail]);

  const handleCreateTeam = async () => {
    if (!newTeamName.trim()) {
      Alert.alert("Enter a team name");
      return;
    }
    const loc = useGameStore.getState();
    if (!loc.userLat || !loc.userLon || !player?.city_id) {
      Alert.alert("Location needed", "Enable location to create a team");
      return;
    }
    try {
      const t = await teamsApi.create(newTeamName.trim(), newTeamColor, player.city_id, loc.userLat, loc.userLon);
      setTeam(t);
      setShowCreate(false);
    } catch (e: any) {
      Alert.alert("Failed to create team", e.message);
    }
  };

  const handleApprove = async (requestId: string) => {
    if (!player?.team_id) return;
    try {
      await teamsApi.approveJoin(player.team_id, requestId);
      setJoinRequests((prev) => prev.filter((r) => r.id !== requestId));
      // Refresh team to update member count + list
      teamsApi.get(player.team_id).then((t) => { setTeamDetail(t); setTeam(t); }).catch(() => {});
    } catch (e: any) {
      Alert.alert("Error", e.message);
    }
  };

  const handleLeave = () => {
    Alert.alert("Leave team?", "You'll need to rejoin or create a new team.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: async () => {
          if (!player?.team_id) return;
          try {
            await teamsApi.leave(player.team_id);
            setTeam(null);
            setTeamDetail(null);
          } catch (e: any) {
            Alert.alert("Error", e.message);
          }
        },
      },
    ]);
  };

  if (loading) return <ActivityIndicator color="#4CAF50" style={{ flex: 1, backgroundColor: "#0D0D0D" }} />;

  if (!player?.team_id) {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>No Team</Text>
        <Text style={styles.subtitle}>Create your own or ask a captain to invite you.</Text>

        {!showCreate ? (
          <Pressable style={styles.btn} onPress={() => setShowCreate(true)}>
            <Text style={styles.btnText}>Create Team</Text>
          </Pressable>
        ) : (
          <View style={styles.createForm}>
            <TextInput
              style={styles.input}
              placeholder="Team name"
              placeholderTextColor="#666"
              value={newTeamName}
              onChangeText={setNewTeamName}
              maxLength={24}
            />
            <Text style={styles.label}>Color</Text>
            <View style={styles.colorPicker}>
              {["#4CAF50", "#2196F3", "#FF5733", "#FFD700", "#9C27B0"].map((c) => (
                <Pressable
                  key={c}
                  style={[
                    styles.colorDot,
                    { backgroundColor: c },
                    newTeamColor === c && styles.colorDotSelected,
                  ]}
                  onPress={() => setNewTeamColor(c)}
                />
              ))}
            </View>
            <Pressable style={styles.btn} onPress={handleCreateTeam}>
              <Text style={styles.btnText}>Create</Text>
            </Pressable>
            <Pressable onPress={() => setShowCreate(false)}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  const t = teamDetail;
  if (!t) return null;

  return (
    <ScrollView style={styles.container}>
      <View style={styles.teamHeader}>
        <View style={[styles.bigDot, { backgroundColor: t.color }]} />
        <Text style={styles.title}>{t.name}</Text>
      </View>
      <Text style={styles.subtitle}>{t.member_count}/5 members</Text>

      <View style={styles.statsRow}>
        <View style={styles.stat}>
          <Text style={styles.statVal}>{t.season_points.toLocaleString()}</Text>
          <Text style={styles.statLabel}>Season pts</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statVal}>{t.total_points.toLocaleString()}</Text>
          <Text style={styles.statLabel}>All-time pts</Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>Members</Text>
      {t.members.map((m) => (
        <View key={m.id} style={styles.memberRow}>
          <View>
            <Text style={styles.memberName}>
              {m.username ?? "Anonymous"}
              {m.id === t.captain_id ? " 👑" : ""}
            </Text>
            <Text style={styles.memberBases}>{(m as any).bases_held ?? 0} bases</Text>
          </View>
          <Text style={styles.memberPts}>{m.season_points.toLocaleString()} pts</Text>
        </View>
      ))}

      {/* Pending join requests — captain only */}
      {teamDetail.captain_id === player?.id && joinRequests.length > 0 && (
        <>
          <Text style={[styles.sectionTitle, { marginTop: 24 }]}>
            Join Requests ({joinRequests.length})
          </Text>
          {joinRequests.map((r) => (
            <View key={r.id} style={styles.requestRow}>
              <Text style={styles.memberName}>{r.username ?? "Anonymous"}</Text>
              <Pressable style={styles.approveBtn} onPress={() => handleApprove(r.id)}>
                <Text style={styles.approveBtnText}>Approve</Text>
              </Pressable>
            </View>
          ))}
        </>
      )}

      <Pressable style={[styles.btn, styles.btnDanger, { marginTop: 32 }]} onPress={handleLeave}>
        <Text style={styles.btnText}>Leave Team</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0D0D0D", paddingTop: 56, paddingHorizontal: 20 },
  teamHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  bigDot: { width: 20, height: 20, borderRadius: 10 },
  title: { color: "#FFF", fontSize: 24, fontWeight: "800" },
  subtitle: { color: "#888", fontSize: 14, marginBottom: 20 },
  statsRow: { flexDirection: "row", gap: 16, marginBottom: 24 },
  stat: {
    flex: 1, backgroundColor: "#1A1A1A", borderRadius: 12,
    padding: 16, alignItems: "center",
  },
  statVal: { color: "#4CAF50", fontSize: 22, fontWeight: "700" },
  statLabel: { color: "#888", fontSize: 12, marginTop: 2 },
  sectionTitle: { color: "#FFF", fontSize: 16, fontWeight: "700", marginBottom: 8 },
  memberRow: {
    flexDirection: "row", justifyContent: "space-between",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#1A1A1A",
  },
  memberName: { color: "#FFF", fontSize: 15 },
  memberBases: { color: "#666", fontSize: 12, marginTop: 2 },
  memberPts: { color: "#888", fontSize: 14 },
  btn: { backgroundColor: "#4CAF50", borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  btnDanger: { backgroundColor: "#C62828" },
  btnText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  createForm: { gap: 12 },
  input: {
    backgroundColor: "#1A1A1A", borderRadius: 10, padding: 14,
    color: "#FFF", fontSize: 16,
  },
  label: { color: "#888", fontSize: 13, marginTop: 4 },
  colorPicker: { flexDirection: "row", gap: 12 },
  colorDot: { width: 32, height: 32, borderRadius: 16 },
  colorDotSelected: { borderWidth: 3, borderColor: "#FFF" },
  cancelText: { color: "#888", textAlign: "center", paddingVertical: 8 },
  requestRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#1A1A1A",
  },
  approveBtn: {
    backgroundColor: "#1E3A1E", borderRadius: 8,
    paddingHorizontal: 16, paddingVertical: 7,
  },
  approveBtnText: { color: "#4CAF50", fontSize: 14, fontWeight: "700" },
});
