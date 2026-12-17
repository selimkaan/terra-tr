/**
 * LoginScreen — username + password auth.
 * Constructs a synthetic email (username@terra.game) for Supabase auth.
 * Includes age gate (13+) before signup per COPPA/GDPR requirements.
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
import { playersApi, clearAuthCache } from "../src/services/api";
import Constants from "expo-constants";
import { useGameStore } from "../src/store/useGameStore";

const USERNAME_RE = /^[A-Za-z0-9_\-]{3,20}$/;
const toEmail = (u: string) => `${u.toLowerCase()}@terra.game`;
const DEFAULT_CITY: string =
  (Constants.expoConfig?.extra?.defaultCityId as string | undefined) ?? "palo-alto-ca";

export default function LoginScreen() {
  const setPlayer = useGameStore((s) => s.setPlayer);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ageConfirmed, setAgeConfirmed] = useState(false);

  const handleSignUp = async () => {
    setError(null);
    if (!ageConfirmed) {
      setError("You must confirm you are 13 or older to create an account.");
      return;
    }
    const name = username.trim();
    if (!USERNAME_RE.test(name)) {
      setError("Username: 3-20 chars, letters/numbers/underscore/dash only.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setLoading(true);
    try {
      const email = toEmail(name);
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      const isAnonymous = currentSession?.user?.is_anonymous ?? false;

      if (isAnonymous) {
        // Upgrade anonymous session to a real account
        const { error: updateError } = await supabase.auth.updateUser({ email, password });
        if (updateError) throw new Error(updateError.message);
        clearAuthCache();
        await playersApi.createAccount(name);
      } else {
        // Fresh sign-up (no existing session)
        const { data, error: authError } = await supabase.auth.signUp({ email, password });
        if (authError) throw new Error(authError.message);
        if (!data.session) throw new Error("Account created. Please sign in.");
        clearAuthCache();
        // Try to detect the real city; fall back to store or default.
        // MapScreen will auto-correct via nearestCity on first GPS fix.
        let cityId = useGameStore.getState().player?.city_id;
        if (!cityId) {
          try {
            const loc = await import("expo-location");
            const pos = await loc.getCurrentPositionAsync({ accuracy: loc.Accuracy.Balanced });
            const result = await playersApi.nearestCity(pos.coords.latitude, pos.coords.longitude);
            cityId = result.city_id;
          } catch {
            cityId = DEFAULT_CITY;
          }
        }
        await playersApi.register(name, cityId);
      }
      const player = await playersApi.getMe();
      setPlayer(player);
      router.replace("/");
    } catch (e: any) {
      setError(e.message ?? "Sign up failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async () => {
    setError(null);
    const name = username.trim();
    if (!name || !password) {
      setError("Enter your username and password.");
      return;
    }
    setLoading(true);
    try {
      const email = toEmail(name);
      const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
      if (authError) throw new Error("Invalid username or password.");
      clearAuthCache();

      let player;
      try {
        player = await playersApi.getMe();
      } catch {
        const existing = useGameStore.getState().player;
        const cityId = existing?.city_id ?? DEFAULT_CITY;
        player = await playersApi.register(name, cityId);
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
          <Text style={styles.label}>Username</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            placeholder="your_name"
            placeholderTextColor="#555"
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={styles.label}>Password</Text>
          <View style={styles.passwordRow}>
            <TextInput
              style={styles.passwordInput}
              value={password}
              onChangeText={setPassword}
              placeholder="6+ characters"
              placeholderTextColor="#555"
              secureTextEntry={!showPassword}
            />
            <Pressable
              style={styles.eyeBtn}
              onPress={() => setShowPassword(!showPassword)}
              accessibilityLabel={showPassword ? "Hide password" : "Show password"}
              accessibilityRole="button"
            >
              <Text style={styles.eyeIcon}>{showPassword ? "🙈" : "👁"}</Text>
            </Pressable>
          </View>

          {/* Age gate — signup only */}
          {mode === "signup" && (
            <Pressable
              style={styles.ageRow}
              onPress={() => setAgeConfirmed(!ageConfirmed)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: ageConfirmed }}
              accessibilityLabel="I am 13 years or older"
            >
              <View style={[styles.checkbox, ageConfirmed && styles.checkboxChecked]}>
                {ageConfirmed && <Text style={styles.checkmark}>✓</Text>}
              </View>
              <Text style={styles.ageText}>
                I am 13 years or older
              </Text>
            </Pressable>
          )}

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

        {/* Privacy policy link */}
        <Pressable onPress={() => router.push("/privacy")} style={styles.privacyLink} accessibilityRole="link">
          <Text style={styles.privacyText}>
            By continuing, you agree to our Privacy Policy
          </Text>
        </Pressable>

        <Text style={styles.hint}>
          {mode === "signup"
            ? "Pick a unique username. You can change it later."
            : "Use the username you signed up with."}
        </Text>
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
    marginBottom: 40,
  },
  toggle: {
    flexDirection: "row",
    backgroundColor: "#1A1A1A",
    borderRadius: 12,
    padding: 4,
    marginBottom: 28,
  },
  toggleBtn: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  toggleActive: { backgroundColor: "#00E676" },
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
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1A1A1A",
    borderWidth: 1,
    borderColor: "#2A2A2A",
    borderRadius: 12,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: "#FFFFFF",
    fontSize: 16,
  },
  eyeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  eyeIcon: {
    fontSize: 20,
  },
  ageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 12,
    paddingVertical: 4,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: "#555",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: {
    backgroundColor: "#00E676",
    borderColor: "#00E676",
  },
  checkmark: { color: "#000", fontSize: 14, fontWeight: "800" },
  ageText: { color: "#AAA", fontSize: 14 },
  errorText: { color: "#FF5555", fontSize: 13, marginTop: 8 },
  submitBtn: {
    backgroundColor: "#00E676",
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: 20,
  },
  submitBtnDisabled: { opacity: 0.5 },
  submitText: { color: "#000", fontSize: 16, fontWeight: "700" },
  privacyLink: { marginTop: 16, alignItems: "center" },
  privacyText: { color: "#666", fontSize: 12, textDecorationLine: "underline" },
  hint: {
    color: "#555",
    fontSize: 12,
    textAlign: "center",
    marginTop: 12,
  },
});
