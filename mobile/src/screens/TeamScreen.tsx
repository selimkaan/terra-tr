import React, { useCallback, useEffect, useState } from "react";
import {
  View, Text, StyleSheet, Pressable, FlatList, TextInput,
  Alert, ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform, RefreshControl
} from "react-native";
// expo-clipboard requires a dev build — use Alert as fallback in Expo Go
let Clipboard: { setStringAsync?: (s: string) => Promise<boolean> } = {};
try { Clipboard = require("expo-clipboard"); } catch {}
import { teamsApi, TeamDetail, JoinRequest } from "../services/api";
import { useGameStore } from "../store/useGameStore";
import * as C from "../theme/colors";

export default function TeamScreen() {
  const player = useGameStore((s) => s.player);
  const team = useGameStore((s) => s.team);
  const setTeam = useGameStore((s) => s.setTeam);

  const [teamDetail, setTeamDetail] = useState<TeamDetail | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamColor, setNewTeamColor] = useState(C.BRAND_GREEN);

  // Clipboard feedback
  const [codeCopied, setCodeCopied] = useState(false);

  // Join by code
  const [showJoinCode, setShowJoinCode] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [codePreview, setCodePreview] = useState<{ id: string; name: string; color: string; member_count: number } | null>(null);
  const [codeLookupLoading, setCodeLookupLoading] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);

  const fetchTeam = useCallback(async () => {
    if (!player?.team_id) return;
    try {
      const [t, r] = await Promise.all([
        teamsApi.get(player.team_id),
        teamsApi.getJoinRequests(player.team_id).catch(() => ({ requests: [] as JoinRequest[] })),
      ]);
      setTeamDetail(t);
      setTeam(t);
      setJoinRequests(r.requests);
    } catch {}
  }, [player?.team_id]);

  useEffect(() => {
    if (!player?.team_id) return;
    setLoading(true);
    fetchTeam().finally(() => setLoading(false));
  }, [player?.team_id]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchTeam();
    setRefreshing(false);
  }, [fetchTeam]);

  const handleCreateTeam = async () => {
    if (!newTeamName.trim()) {
      Alert.alert("Enter a team name");
      return;
    }
    if (!player?.city_id) {
      Alert.alert("Location needed", "Enable location to create a team");
      return;
    }
    try {
      const t = await teamsApi.create(newTeamName.trim(), newTeamColor, player.city_id);
      setTeam(t);
      setShowCreate(false);
    } catch (e: any) {
      Alert.alert("Failed to create team", e.message);
    }
  };

  const handleLookupCode = async () => {
    const code = codeInput.trim().toUpperCase();
    if (code.length !== 6) { Alert.alert("Enter a 6-character code"); return; }
    setCodeLookupLoading(true);
    try {
      const result = await teamsApi.lookupByCode(code);
      setCodePreview(result);
    } catch (e: any) {
      Alert.alert("Not found", e.message ?? "No team with that code");
      setCodePreview(null);
    } finally {
      setCodeLookupLoading(false);
    }
  };

  const handleJoinByCode = async () => {
    if (!codePreview) return;
    const loc = useGameStore.getState();
    if (!loc.userLat || !loc.userLon) { Alert.alert("Location needed", "Enable location to join a team"); return; }
    setJoinLoading(true);
    try {
      await teamsApi.requestJoin(codePreview.id, loc.userLat, loc.userLon);
      Alert.alert("Request sent!", `Your request to join ${codePreview.name} has been sent. Wait for the captain to approve.`);
      setShowJoinCode(false);
      setCodeInput("");
      setCodePreview(null);
    } catch (e: any) {
      Alert.alert("Could not request join", e.message);
    } finally {
      setJoinLoading(false);
    }
  };

  const handleApprove = async (requestId: string) => {
    if (!player?.team_id) return;
    try {
      await teamsApi.approveJoin(player.team_id, requestId);
      setJoinRequests((prev) => prev.filter((r) => r.id !== requestId));
      teamsApi.get(player.team_id).then((t) => { setTeamDetail(t); setTeam(t); }).catch(() => {});
    } catch (e: any) {
      Alert.alert("Error", e.message);
    }
  };

  const handleDeny = async (requestId: string) => {
    if (!player?.team_id) return;
    try {
      await teamsApi.denyJoin(player.team_id, requestId);
      setJoinRequests((prev) => prev.filter((r) => r.id !== requestId));
    } catch (e: any) {
      Alert.alert("Error", e.message);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      if (Clipboard.setStringAsync) {
        await Clipboard.setStringAsync(code);
      }
    } catch {}
    setCodeCopied(true);
    setTimeout(() => setCodeCopied(false), 2000);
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

  if (loading) return <ActivityIndicator color={C.BRAND_GREEN} style={{ flex: 1, backgroundColor: C.BG_PRIMARY }} />;

  if (!player?.team_id) {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>No Team</Text>
        <Text style={styles.subtitle}>Create your own or join with a code from a captain.</Text>

        {!showCreate && !showJoinCode && (
          <View style={{ gap: 12 }}>
            <Pressable style={styles.btn} onPress={() => setShowCreate(true)}>
              <Text style={styles.btnText}>Create Team</Text>
            </Pressable>
            <Pressable style={[styles.btn, styles.btnSecondary]} onPress={() => setShowJoinCode(true)}>
              <Text style={styles.btnText}>Join with Code</Text>
            </Pressable>
          </View>
        )}

        {showCreate && (
          <View style={styles.createForm}>
            <TextInput
              style={styles.input}
              placeholder="Team name"
              placeholderTextColor={C.TEXT_TERTIARY}
              value={newTeamName}
              onChangeText={setNewTeamName}
              maxLength={24}
            />
            <Text style={styles.label}>Color</Text>
            <View style={styles.colorPicker}>
              {[C.BRAND_GREEN, "#2196F3", "#FF5733", C.GOLD, "#9C27B0"].map((c) => (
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

        {showJoinCode && (
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={styles.createForm}>
            <Text style={styles.label}>Enter 6-character team code</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <TextInput
                style={[styles.input, { flex: 1, letterSpacing: 4, fontSize: 20, fontWeight: "700" }]}
                placeholder="ABC123"
                placeholderTextColor={C.BORDER}
                value={codeInput}
                onChangeText={(t) => { setCodeInput(t.toUpperCase()); setCodePreview(null); }}
                maxLength={6}
                autoCapitalize="characters"
              />
              <Pressable
                style={[styles.btn, { paddingHorizontal: 16 }, codeLookupLoading && { opacity: 0.5 }]}
                onPress={handleLookupCode}
                disabled={codeLookupLoading}
              >
                <Text style={styles.btnText}>{codeLookupLoading ? "..." : "Find"}</Text>
              </Pressable>
            </View>

            {codePreview && (
              <View style={styles.codePreview}>
                <View style={[styles.colorDot, { backgroundColor: codePreview.color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.memberName}>{codePreview.name}</Text>
                  <Text style={styles.memberBases}>{codePreview.member_count}/5 members</Text>
                </View>
                <Pressable
                  style={[styles.btn, { paddingHorizontal: 16, paddingVertical: 10 }, joinLoading && { opacity: 0.5 }]}
                  onPress={handleJoinByCode}
                  disabled={joinLoading}
                >
                  <Text style={styles.btnText}>{joinLoading ? "..." : "Request"}</Text>
                </Pressable>
              </View>
            )}

            <Pressable onPress={() => { setShowJoinCode(false); setCodeInput(""); setCodePreview(null); }}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
          </KeyboardAvoidingView>
        )}
      </View>
    );
  }

  const t = teamDetail;
  if (!t) {
    return (
      <View style={styles.container}>
        <Text style={{ color: "#888", textAlign: "center", marginTop: 40 }}>
          Could not load team. Pull down to retry.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#00E676" />}
    >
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

      {/* Invite code — moved here, right after stats, before member list */}
      {t.join_code && (
        <View style={styles.codeCard}>
          <Text style={styles.codeLabel}>Invite Code</Text>
          <Pressable onPress={() => handleCopyCode(t.join_code!)}>
            <Text style={styles.codeValue}>{t.join_code}</Text>
          </Pressable>
          <Text style={styles.codeSub}>
            {codeCopied ? "Copied!" : "Tap the code to copy · Share with friends to join your team"}
          </Text>
        </View>
      )}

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
              <View style={styles.requestActions}>
                <Pressable style={styles.denyBtn} onPress={() => handleDeny(r.id)}>
                  <Text style={styles.denyBtnText}>Deny</Text>
                </Pressable>
                <Pressable style={styles.approveBtn} onPress={() => handleApprove(r.id)}>
                  <Text style={styles.approveBtnText}>Approve</Text>
                </Pressable>
              </View>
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
  container: { flex: 1, backgroundColor: C.BG_PRIMARY, paddingTop: 56, paddingHorizontal: 20 },
  teamHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  bigDot: { width: 20, height: 20, borderRadius: 10 },
  title: { color: C.TEXT_PRIMARY, fontSize: 24, fontWeight: "800" },
  subtitle: { color: C.TEXT_SECONDARY, fontSize: 14, marginBottom: 20 },
  statsRow: { flexDirection: "row", gap: 16, marginBottom: 24 },
  stat: {
    flex: 1, backgroundColor: C.BG_ELEVATED, borderRadius: 12,
    padding: 16, alignItems: "center",
  },
  statVal: { color: C.BRAND_GREEN, fontSize: 22, fontWeight: "700" },
  statLabel: { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  sectionTitle: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700", marginBottom: 8 },
  memberRow: {
    flexDirection: "row", justifyContent: "space-between",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.BG_ELEVATED,
  },
  memberName: { color: C.TEXT_PRIMARY, fontSize: 15 },
  memberBases: { color: C.TEXT_TERTIARY, fontSize: 12, marginTop: 2 },
  memberPts: { color: C.TEXT_SECONDARY, fontSize: 14 },
  btn: { backgroundColor: C.BRAND_GREEN, borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  btnDanger: { backgroundColor: C.RED },
  btnText: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700" },
  createForm: { gap: 12 },
  input: {
    backgroundColor: C.BG_ELEVATED, borderRadius: 10, padding: 14,
    color: C.TEXT_PRIMARY, fontSize: 16,
  },
  label: { color: C.TEXT_SECONDARY, fontSize: 13, marginTop: 4 },
  colorPicker: { flexDirection: "row", gap: 12 },
  colorDot: { width: 32, height: 32, borderRadius: 16 },
  colorDotSelected: { borderWidth: 3, borderColor: C.TEXT_PRIMARY },
  cancelText: { color: C.TEXT_SECONDARY, textAlign: "center", paddingVertical: 8 },
  btnSecondary: { backgroundColor: "#1E3A1E" },
  codePreview: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: C.BG_ELEVATED, borderRadius: 12, padding: 14,
  },
  codeCard: {
    backgroundColor: C.BG_ELEVATED, borderRadius: 12, padding: 16,
    marginTop: 24, borderWidth: 1, borderColor: C.BORDER,
  },
  codeLabel: { color: C.TEXT_SECONDARY, fontSize: 12, marginBottom: 4 },
  codeValue: {
    color: C.BRAND_GREEN, fontSize: 32, fontWeight: "800",
    letterSpacing: 6,
  },
  codeSub: { color: C.NEUTRAL, fontSize: 12, marginTop: 8 },
  requestRow: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.BG_ELEVATED,
  },
  requestActions: { flexDirection: "row", gap: 8 },
  approveBtn: {
    backgroundColor: "#1E3A1E", borderRadius: 8,
    paddingHorizontal: 16, paddingVertical: 7,
  },
  approveBtnText: { color: C.BRAND_GREEN, fontSize: 14, fontWeight: "700" },
  denyBtn: {
    backgroundColor: C.RED_BG, borderRadius: 8,
    paddingHorizontal: 16, paddingVertical: 7,
  },
  denyBtnText: { color: C.RED, fontSize: 14, fontWeight: "700" },
});
