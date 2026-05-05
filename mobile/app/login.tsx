/**
 * LoginScreen — username + password auth for demo.
 * Uses Supabase email/password auth with username@terra.game convention.
 */
import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
} from "react-native";
import { router } from "expo-router";
import { supabase } from "../src/services/supabase";
import { playersApi } from "../src/services/api";
import { useGameStore } from "../src/store/useGameStore";

const CITY_ID = "palo-alto-ca";

export default function LoginScreen() {
  const setPlayer = useGameStore((s) => s.setPlayer);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

  const handleSignUp = async () => {
    setError(null);
    if (!isValidEmail(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setLoading(true);
    try {
      // Check if currently signed in as anonymous — upgrade the session instead
      // of creating a new user (which would orphan all anonymous progress).
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      const isAnonymous = currentSession?.user?.is_anonymous ?? false;

      if (isAnonymous) {
        // Upgrade anonymous session: link email+password to existing identity
        const { data, error: updateError } = await supabase.auth.updateUser({
          email: email.trim(),
          password,
        });
        if (__DEV__) console.log("[Login] updateUser result:", JSON.stringify({ user: data.user?.id, error: updateError?.message }));
        if (updateError) throw new Error(updateError.message);

        // Create username via the account endpoint (preserves existing player row)
        const username = email.trim().split("@")[0];
        const result = await playersApi.createAccount(username);
        if (__DEV__) console.log("[Login] createAccount ok:", result);
        const player = await playersApi.getMe();
        setPlayer(player);
        router.replace("/");
      } else {
        // Fresh sign-up (no existing anonymous session)
        const { data, error: authError } = await supabase.auth.signUp({ email: email.trim(), password });
        if (__DEV__) console.log("[Login] signUp result:", JSON.stringify({ user: data.user?.id, hasSession: !!data.session, error: authError?.message }));
        if (authError) throw new Error(authError.message);
        if (!data.session) throw new Error("Check your email to confirm your account.");

        const username = email.trim().split("@")[0];
        if (__DEV__) console.log("[Login] calling register with username:", username);
        const player = await playersApi.register(username, CITY_ID);
        setPlayer(player);
        router.replace("/");
      }
    } catch (e: any) {
      setError(e.message ?? "Sign up failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async () => {
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setLoading(true);
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (authError) throw new Error("Invalid email or password.");

      let player;
      try {
        player = await playersApi.getMe();
        if (__DEV__) console.log("[Login] getMe ok:", player?.id);
      } catch (getMeErr: any) {
        if (__DEV__) console.log("[Login] getMe failed:", getMeErr.message, "— trying register");
        const username = email.trim().split("@")[0];
        try {
          player = await playersApi.register(username, CITY_ID);
          if (__DEV__) console.log("[Login] register ok:", player?.id);
        } catch (regErr: any) {
          if (__DEV__) console.log("[Login] register failed:", regErr.message);
          throw regErr;
        }
      }
      setPlayer(player);
      router.replace("/");
    } catch (e: any) {
      setError(e.message ?? "Sign in failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.logo}>TERRA</Text>
        <Text style={styles.tagline}>Capture. Hold. Dominate.</Text>

        <View style={styles.demoNote}>
          <Text style={styles.demoNoteText}>
            This is a demo login. Use any username and a password of your choice.
          </Text>
        </View>

        <View style={styles.toggle}>
          <Pressable
            style={[styles.toggleBtn, mode === "signin" && styles.toggleActive]}
            onPress={() => { setMode("signin"); setError(null); }}
          >
            <Text style={[styles.toggleText, mode === "signin" && styles.toggleTextActive]}>
              Sign In
            </Text>
          </Pressable>
          <Pressable
            style={[styles.toggleBtn, mode === "signup" && styles.toggleActive]}
            onPress={() => { setMode("signup"); setError(null); }}
          >
            <Text style={[styles.toggleText, mode === "signup" && styles.toggleTextActive]}>
              Sign Up
            </Text>
          </Pressable>
        </View>

        <View style={styles.form}>
          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor="#555"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
          />

          <Text style={styles.label}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            placeholderTextColor="#555"
            secureTextEntry
          />

          {error && <Text style={styles.errorText}>{error}</Text>}

          <Pressable
            style={[styles.submitBtn, loading && styles.submitBtnDisabled]}
            onPress={mode === "signup" ? handleSignUp : handleSignIn}
            disabled={loading}
          >
            {loading
              ? <ActivityIndicator color="#000" />
              : <Text style={styles.submitText}>
                  {mode === "signup" ? "Create Account" : "Sign In"}
                </Text>
            }
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0D0D0D" },
  scroll: { flexGrow: 1, justifyContent: "center", padding: 24 },
  logo: {
    color: "#FFFFFF",
    fontSize: 48,
    fontWeight: "900",
    letterSpacing: 8,
    textAlign: "center",
    marginBottom: 8,
  },
  tagline: {
    color: "#555",
    fontSize: 14,
    textAlign: "center",
    letterSpacing: 2,
    marginBottom: 32,
  },
  demoNote: {
    backgroundColor: "#1A1A00",
    borderWidth: 1,
    borderColor: "#333300",
    borderRadius: 10,
    padding: 12,
    marginBottom: 28,
  },
  demoNoteText: { color: "#888", fontSize: 13, textAlign: "center", lineHeight: 18 },
  toggle: {
    flexDirection: "row",
    backgroundColor: "#1A1A1A",
    borderRadius: 12,
    padding: 4,
    marginBottom: 28,
  },
  toggleBtn: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  toggleActive: { backgroundColor: "#4CAF50" },
  toggleText: { color: "#666", fontSize: 15, fontWeight: "600" },
  toggleTextActive: { color: "#000" },
  form: { gap: 8 },
  label: { color: "#888", fontSize: 13, marginBottom: 2, marginTop: 8 },
  input: {
    backgroundColor: "#1A1A1A",
    borderWidth: 1,
    borderColor: "#2A2A2A",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: "#FFFFFF",
    fontSize: 16,
  },
  errorText: { color: "#FF5555", fontSize: 13, marginTop: 8 },
  submitBtn: {
    backgroundColor: "#4CAF50",
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 20,
  },
  submitBtnDisabled: { opacity: 0.5 },
  submitText: { color: "#000", fontSize: 16, fontWeight: "700" },
});
