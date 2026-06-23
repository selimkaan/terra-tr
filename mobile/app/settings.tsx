/**
 * SettingsScreen — account management, preferences, and app info.
 */
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  Switch,
  Linking,
  TextInput,
  ActivityIndicator,
} from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import { supabase } from "../src/services/supabase";
import { playersApi, clearAuthCache } from "../src/services/api";
import { clearProfileCaches } from "../src/screens/ProfileScreen";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useGameStore } from "../src/store/useGameStore";
import * as C from "../src/theme/colors";

const PREF_MORNING = "terra_pref_morning_summary";
const PREF_ALERTS = "terra_pref_capture_alerts";

export default function SettingsScreen() {
  const player = useGameStore((s) => s.player);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const [morningSummaryEnabled, setMorningSummaryEnabled] = useState(true);
  const [captureAlertsEnabled, setCaptureAlertsEnabled] = useState(true);

  // Hydrate notification prefs from AsyncStorage on mount
  useEffect(() => {
    AsyncStorage.getItem(PREF_MORNING).then((v) => { if (v !== null) setMorningSummaryEnabled(v === "1"); });
    AsyncStorage.getItem(PREF_ALERTS).then((v) => { if (v !== null) setCaptureAlertsEnabled(v === "1"); });
  }, []);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [editingUsername, setEditingUsername] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [usernameLoading, setUsernameLoading] = useState(false);

  const handleChangeUsername = async () => {
    const name = newUsername.trim();
    if (!name || !/^[A-Za-z0-9_\-]{3,20}$/.test(name)) {
      Alert.alert("Invalid", "3-20 chars, letters/numbers/underscore/dash only.");
      return;
    }
    setUsernameLoading(true);
    try {
      await playersApi.changeUsername(name);
      const updated = await playersApi.getMe();
      setPlayer(updated);
      setEditingUsername(false);
      setNewUsername("");
      Alert.alert("Done", `Username changed to ${name}`);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setUsernameLoading(false);
    }
  };

  const appVersion = Constants.expoConfig?.version ?? "1.0.0";
  const buildNumber = Constants.expoConfig?.ios?.buildNumber ?? "—";

  const handleSignOut = () => {
    Alert.alert("Sign out?", "You'll need to sign back in to access your account.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: async () => {
          clearAuthCache();
          clearProfileCaches();
          await supabase.auth.signOut();
          setPlayer(null);
          router.replace("/login");
        },
      },
    ]);
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      "Delete Account?",
      "This will permanently delete your account, stats, and team membership. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Forever",
          style: "destructive",
          onPress: async () => {
            setDeleteLoading(true);
            try {
              await playersApi.deleteAccount();
              clearAuthCache();
              clearProfileCaches();
              await supabase.auth.signOut();
              setPlayer(null);
              router.replace("/login");
            } catch (e: any) {
              Alert.alert("Error", e.message);
            } finally {
              setDeleteLoading(false);
            }
          },
        },
      ],
    );
  };

  return (
    <ScrollView style={styles.container}>
      <Pressable style={styles.backBtn} onPress={() => router.back()}>
        <Text style={styles.backText}>← Back</Text>
      </Pressable>

      <Text style={styles.title}>Settings</Text>

      {/* Account section */}
      <Text style={styles.sectionLabel}>ACCOUNT</Text>
      <View style={styles.section}>
        {editingUsername ? (
          <View style={styles.row}>
            <TextInput
              style={styles.usernameInput}
              value={newUsername}
              onChangeText={setNewUsername}
              placeholder={player?.username ?? "new_username"}
              placeholderTextColor="#555"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={20}
            />
            {usernameLoading ? (
              <ActivityIndicator color={C.BRAND_GREEN} />
            ) : (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable onPress={handleChangeUsername}>
                  <Text style={{ color: C.BRAND_GREEN, fontWeight: "700" }}>Save</Text>
                </Pressable>
                <Pressable onPress={() => { setEditingUsername(false); setNewUsername(""); }}>
                  <Text style={{ color: "#666" }}>Cancel</Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : (
          <Pressable style={styles.row} onPress={() => { setEditingUsername(true); setNewUsername(player?.username ?? ""); }}>
            <Text style={styles.rowLabel}>Username</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={styles.rowValue}>{player?.username ?? "Anonymous"}</Text>
              <Text style={{ color: "#555", fontSize: 12 }}>Edit</Text>
            </View>
          </Pressable>
        )}
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Player ID</Text>
          <Text style={[styles.rowValue, { fontSize: 11 }]}>{player?.id?.slice(0, 8) ?? "—"}...</Text>
        </View>
      </View>

      {/* Notifications section */}
      <Text style={styles.sectionLabel}>NOTIFICATIONS</Text>
      <View style={styles.section}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Morning Summary</Text>
          <Switch
            value={morningSummaryEnabled}
            onValueChange={(v) => { setMorningSummaryEnabled(v); AsyncStorage.setItem(PREF_MORNING, v ? "1" : "0"); }}
            trackColor={{ false: C.BORDER, true: C.BRAND_GREEN }}
            thumbColor="#FFF"
          />
        </View>
        <View style={styles.divider} />
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Capture Alerts</Text>
          <Switch
            value={captureAlertsEnabled}
            onValueChange={(v) => { setCaptureAlertsEnabled(v); AsyncStorage.setItem(PREF_ALERTS, v ? "1" : "0"); }}
            trackColor={{ false: C.BORDER, true: C.BRAND_GREEN }}
            thumbColor="#FFF"
          />
        </View>
      </View>

      {/* Support section */}
      <Text style={styles.sectionLabel}>SUPPORT</Text>
      <View style={styles.section}>
        <Pressable style={styles.row} onPress={() => router.push("/explainer")}>
          <Text style={styles.rowLabel}>How to Play</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <View style={styles.divider} />
        <Pressable style={styles.row} onPress={() => router.push("/privacy")}>
          <Text style={styles.rowLabel}>Privacy Policy</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <View style={styles.divider} />
        <Pressable
          style={styles.row}
          onPress={() => Linking.openURL("mailto:support@terra.game")}
        >
          <Text style={styles.rowLabel}>Contact Support</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </View>

      {/* Danger zone */}
      <Text style={styles.sectionLabel}>DANGER ZONE</Text>
      <View style={styles.section}>
        <Pressable style={styles.row} onPress={handleSignOut}>
          <Text style={[styles.rowLabel, { color: C.ORANGE }]}>Sign Out</Text>
        </Pressable>
        <View style={styles.divider} />
        <Pressable style={styles.row} onPress={handleDeleteAccount} disabled={deleteLoading}>
          <Text style={[styles.rowLabel, { color: C.RED }]}>
            {deleteLoading ? "Deleting…" : "Delete Account"}
          </Text>
        </Pressable>
      </View>

      {/* App info */}
      <Text style={styles.versionText}>
        Terra v{appVersion} ({buildNumber})
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.BG_PRIMARY, paddingTop: 56, paddingHorizontal: 20 },
  backBtn: { marginBottom: 12 },
  backText: { color: C.BRAND_GREEN, fontSize: 16, fontWeight: "600" },
  title: { color: C.TEXT_PRIMARY, fontSize: 28, fontWeight: "800", marginBottom: 24 },
  sectionLabel: {
    color: C.TEXT_TERTIARY,
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1,
    marginBottom: 8,
    marginTop: 8,
  },
  section: {
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 14,
    marginBottom: 20,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 48,
  },
  rowLabel: { color: C.TEXT_PRIMARY, fontSize: 15 },
  rowValue: { color: C.TEXT_SECONDARY, fontSize: 14 },
  usernameInput: {
    flex: 1,
    color: "#FFF",
    fontSize: 15,
    paddingVertical: 0,
    marginRight: 12,
  },
  chevron: { color: C.TEXT_TERTIARY, fontSize: 20 },
  divider: { height: 1, backgroundColor: C.BORDER, marginLeft: 16 },
  versionText: {
    color: C.TEXT_MUTED,
    fontSize: 12,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 40,
  },
});
