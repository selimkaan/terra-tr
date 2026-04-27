/**
 * FTUE (First Time User Experience) overlay.
 * Only handles step 4: post-first-capture celebration + account creation.
 * The onboarding tutorial (slides 1-3) is now in OnboardingModal.
 */
import React, { useState } from "react";
import { View, Text, StyleSheet, Pressable, TextInput } from "react-native";
import { useGameStore } from "../store/useGameStore";
import { playersApi } from "../services/api";

export default function FtueOverlay() {
  const ftueStep = useGameStore((s) => s.ftueStep);
  const setFtueStep = useGameStore((s) => s.setFtueStep);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const player = useGameStore((s) => s.player);

  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [usernameError, setUsernameError] = useState("");

  // Only render at step 4 — post-first-capture celebration
  if (ftueStep !== 4) return null;

  // Account already exists — just show the celebration
  if (player?.username) {
    return (
      <View style={styles.celebration}>
        <Text style={styles.celebrationTitle}>First base captured! 🎉</Text>
        <Text style={styles.body}>
          You just walked to earn that. Keep capturing bases — hold them to earn points every hour.
        </Text>
        <Pressable style={styles.btn} onPress={() => setFtueStep(5)}>
          <Text style={styles.btnText}>Keep playing</Text>
        </Pressable>
      </View>
    );
  }

  const handleFinish = async () => {
    const name = username.trim();
    if (!name) { setUsernameError("Enter a username to continue"); return; }
    if (name.length < 3) { setUsernameError("At least 3 characters"); return; }
    setSaving(true);
    setUsernameError("");
    try {
      await playersApi.createAccount(name);
      const updated = await playersApi.getMe();
      setPlayer(updated);
      setFtueStep(5);
    } catch (e: any) {
      setUsernameError(e.message ?? "Username taken — try another");
      setSaving(false);
    }
  };

  return (
    <View style={styles.celebration}>
      <Text style={styles.celebrationTitle}>First base captured! 🎉</Text>
      <Text style={styles.body}>
        You just walked to earn that. Keep capturing bases — hold them to earn points every hour.
      </Text>
      <Text style={styles.label}>Choose your username</Text>
      <TextInput
        style={styles.input}
        placeholder="e.g. nighthawk, atlas…"
        placeholderTextColor="#555"
        value={username}
        onChangeText={(t) => { setUsername(t); setUsernameError(""); }}
        autoCapitalize="none"
        maxLength={20}
      />
      {usernameError ? <Text style={styles.error}>{usernameError}</Text> : null}
      <Pressable style={[styles.btn, saving && { opacity: 0.5 }]} onPress={handleFinish} disabled={saving}>
        <Text style={styles.btnText}>{saving ? "Saving..." : "Start playing"}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  celebration: {
    position: "absolute",
    inset: 0,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  celebrationTitle: { color: "#4CAF50", fontSize: 24, fontWeight: "800", marginBottom: 12 },
  body: { color: "#AAAAAA", fontSize: 15, lineHeight: 22, marginBottom: 20, textAlign: "center" },
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginBottom: 8, alignSelf: "flex-start" },
  input: {
    width: "100%", backgroundColor: "#1A1A1A", borderRadius: 10,
    padding: 14, color: "#FFF", fontSize: 16, marginBottom: 8,
    borderWidth: 1, borderColor: "#333",
  },
  error: { color: "#EF5350", fontSize: 13, marginBottom: 8, alignSelf: "flex-start" },
  btn: { width: "100%", backgroundColor: "#4CAF50", borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 4 },
  btnText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
});
