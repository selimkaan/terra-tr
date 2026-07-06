/**
 * FTUE (First Time User Experience) overlay.
 *
 * Steps:
 *   0 — inactive (explainer not yet seen)
 *   1 — "Find your nearest base" — pulsing arrow + distance to nearest capturable base
 *   2 — "Get closer" — shown when player is moving toward nearest base but not yet in range
 *   3 — "Capture it!" — shown when player is within 100m of a capturable base
 *   4 — post-first-capture celebration + account creation
 *   5 — done (never show again)
 */
import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  Animated,
} from "react-native";
import { useGameStore } from "../store/useGameStore";
import { playersApi, Base, clearAuthCache } from "../services/api";
import { supabase } from "../services/supabase";
import { distanceM } from "../utils/geo";
import { bearing, arrowChar } from "../utils/bearing";
import * as C from "../theme/colors";

export default function FtueOverlay() {
  const ftueStep = useGameStore((s) => s.ftueStep);
  const setFtueStep = useGameStore((s) => s.setFtueStep);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const player = useGameStore((s) => s.player);
  const bases = useGameStore((s) => s.bases);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [usernameError, setUsernameError] = useState("");
  // Must be declared before any early return — hooks after a conditional
  // return crash React ("Rendered more hooks...") the first time step 4 renders.
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Pulse animation for the guide banner
  const pulseAnim = useMemo(() => new Animated.Value(1), []);
  useEffect(() => {
    if (ftueStep >= 1 && ftueStep <= 3) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.08, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
  }, [ftueStep]);

  // Find nearest capturable base
  const nearest = useMemo(() => {
    if (!userLat || !userLon || bases.length === 0) return null;
    const today = new Date().toISOString().slice(0, 10);
    const capturable = bases.filter(
      (b) =>
        b.captured_by !== player?.id &&
        !(player?.team_id && b.team_id === player.team_id) &&
        b.fortified_until !== today
    );
    if (capturable.length === 0) return null;
    let best: Base | null = null;
    let bestDist = Infinity;
    for (const b of capturable) {
      const d = distanceM(userLat, userLon, b.lat, b.lon);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best ? { base: best, dist: Math.round(bestDist) } : null;
  }, [bases, userLat, userLon, player?.id, player?.team_id]);

  // Auto-advance FTUE steps 1-3 based on proximity
  useEffect(() => {
    if (ftueStep < 1 || ftueStep > 3 || !nearest) return;
    if (nearest.dist <= 100) {
      if (ftueStep !== 3) setFtueStep(3);
    } else if (nearest.dist <= 200) {
      if (ftueStep !== 2) setFtueStep(2);
    } else {
      if (ftueStep > 1) setFtueStep(1); // moved far away, back to initial
    }
  }, [nearest?.dist, ftueStep]);

  // Skip completely if FTUE is done
  if (ftueStep === 0 || ftueStep >= 5) return null;
  if (player?.ftue_completed && ftueStep < 4) return null;

  // ── Steps 1-3: Guided walk to first base ────────────────────────────────
  if (ftueStep >= 1 && ftueStep <= 3 && nearest) {
    const dir =
      userLat && userLon
        ? bearing(userLat, userLon, nearest.base.lat, nearest.base.lon)
        : 0;
    const arrow = arrowChar(dir);
    const inRange = nearest.dist <= 100;
    // Captures only work 08:00–20:00 — don't send a night-time installer on a
    // walk that ends in a server rejection.
    const hourNow = new Date().getHours();
    const windowOpen = hourNow >= 8 && hourNow < 20;

    if (!windowOpen) {
      return (
        <Animated.View style={[styles.guideBanner, { transform: [{ scale: pulseAnim }] }]} pointerEvents="box-none">
          <Pressable style={styles.guideClose} onPress={() => setFtueStep(5)} hitSlop={12}>
            <Text style={styles.guideCloseText}>✕</Text>
          </Pressable>
          <Text style={styles.guideArrow}>🌙</Text>
          <View style={styles.guideTextCol}>
            <Text style={styles.guideTitle}>Captures open at 08:00</Text>
            <Text style={styles.guideSub}>
              Your first target is {nearest.base.name}, {nearest.dist}m away. Scout the map
              tonight — capture it in the morning.
            </Text>
          </View>
        </Animated.View>
      );
    }

    return (
      <Animated.View
        style={[
          styles.guideBanner,
          inRange && styles.guideBannerReady,
          { transform: [{ scale: pulseAnim }] },
        ]}
        pointerEvents="box-none"
      >
        <Pressable style={styles.guideClose} onPress={() => setFtueStep(5)} hitSlop={12}>
          <Text style={styles.guideCloseText}>✕</Text>
        </Pressable>
        <Text style={styles.guideArrow}>{inRange ? "✓" : arrow}</Text>
        <View style={styles.guideTextCol}>
          <Text style={styles.guideTitle}>
            {inRange
              ? "You're here! Tap the base to capture it"
              : `${nearest.base.name} — ${nearest.dist}m`}
          </Text>
          <Text style={styles.guideSub}>
            {inRange
              ? "Tap the green dot on the map, then press Capture"
              : ftueStep === 1
              ? "Walk to this base to capture your first territory"
              : "Getting closer — keep going!"}
          </Text>
        </View>
      </Animated.View>
    );
  }

  // ── Step 4: Post-first-capture celebration ──────────────────────────────
  if (ftueStep !== 4) return null;

  if (player?.username) {
    return (
      <View style={styles.celebration}>
        <Text style={styles.celebrationTitle}>First base captured! 🎉</Text>
        <Text style={styles.body}>
          You just walked to earn that. Keep capturing bases — hold them to earn
          points every hour.
        </Text>
        <View style={styles.nextTips}>
          <Text style={styles.nextTip}>→ Fortify it tomorrow to start a streak</Text>
          <Text style={styles.nextTip}>→ Capture nearby bases to form a corridor (×1.25-×2.00 bonus)</Text>
          <Text style={styles.nextTip}>→ Check the leaderboard to see your rank</Text>
        </View>
        <Pressable style={styles.btn} onPress={() => setFtueStep(5)}>
          <Text style={styles.btnText}>Let's go</Text>
        </Pressable>
      </View>
    );
  }

  const handleFinish = async () => {
    const name = username.trim();
    if (!ageConfirmed) {
      setUsernameError("You must confirm you are 13 or older.");
      return;
    }
    if (!name || !/^[A-Za-z0-9_\-]{3,20}$/.test(name)) {
      setUsernameError("Username: 3-20 chars, letters/numbers/underscore/dash.");
      return;
    }
    if (password.length < 6) {
      setUsernameError("Password must be at least 6 characters");
      return;
    }
    setSaving(true);
    setUsernameError("");
    try {
      // Upgrade anonymous session with email + password for future sign-in
      const email = `${name.toLowerCase()}@terra.game`;
      const { error: updateError } = await supabase.auth.updateUser({ email, password });
      if (updateError) throw new Error(updateError.message);
      clearAuthCache();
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
        You just walked to earn that. Keep capturing bases — hold them to earn
        points every hour.
      </Text>
      <View style={styles.nextTips}>
        <Text style={styles.nextTip}>→ Fortify it tomorrow to start a streak</Text>
        <Text style={styles.nextTip}>→ Capture nearby bases for corridor bonuses</Text>
        <Text style={styles.nextTip}>→ Check the leaderboard to see your rank</Text>
      </View>
      <Text style={styles.label}>Choose your username</Text>
      <TextInput
        style={styles.input}
        placeholder="e.g. nighthawk, atlas…"
        placeholderTextColor={C.NEUTRAL}
        value={username}
        onChangeText={(t) => {
          setUsername(t);
          setUsernameError("");
        }}
        autoCapitalize="none"
        maxLength={20}
      />
      <Text style={styles.label}>Create a password</Text>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          placeholder="6+ characters"
          placeholderTextColor={C.NEUTRAL}
          value={password}
          onChangeText={setPassword}
          secureTextEntry={!showPassword}
        />
        <Pressable onPress={() => setShowPassword(!showPassword)} style={{ paddingHorizontal: 12 }}>
          <Text style={{ fontSize: 20 }}>{showPassword ? "🙈" : "👁"}</Text>
        </Pressable>
      </View>
      <Pressable
        style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}
        onPress={() => setAgeConfirmed(!ageConfirmed)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: ageConfirmed }}
        accessibilityLabel="I am 13 years or older"
      >
        <View style={{
          width: 20, height: 20, borderRadius: 5, borderWidth: 2,
          borderColor: ageConfirmed ? C.BRAND_GREEN : "#555",
          backgroundColor: ageConfirmed ? C.BRAND_GREEN : "transparent",
          alignItems: "center", justifyContent: "center",
        }}>
          {ageConfirmed && <Text style={{ color: "#000", fontSize: 12, fontWeight: "800" }}>✓</Text>}
        </View>
        <Text style={{ color: "#AAA", fontSize: 13 }}>I am 13 years or older</Text>
      </Pressable>
      {usernameError ? (
        <Text style={styles.error}>{usernameError}</Text>
      ) : null}
      <Pressable
        style={[styles.btn, saving && { opacity: 0.5 }]}
        onPress={handleFinish}
        disabled={saving}
      >
        <Text style={styles.btnText}>
          {saving ? "Saving..." : "Start playing"}
        </Text>
      </Pressable>
      <Pressable onPress={() => { const { router } = require("expo-router"); router.push("/privacy"); }} style={{ marginTop: 8 }}>
        <Text style={{ color: "#666", fontSize: 11, textAlign: "center", textDecorationLine: "underline" }}>
          By continuing, you agree to our Privacy Policy
        </Text>
      </Pressable>
      {/* Never trap the player in the signup modal — the map's anon banner
          keeps offering account creation later. */}
      <Pressable
        onPress={() => setFtueStep(5)}
        style={{ marginTop: 14, padding: 8 }}
        accessibilityRole="button"
        accessibilityLabel="Skip account creation for now"
      >
        <Text style={{ color: C.TEXT_SECONDARY, fontSize: 14, textAlign: "center" }}>
          Maybe later
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // ── Guide banner (steps 1-3) ──────────────────────────────────────────
  guideBanner: {
    position: "absolute",
    top: 280,
    left: 16,
    right: 16,
    backgroundColor: "rgba(0,0,0,0.88)",
    borderRadius: 16,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderWidth: 1.5,
    borderColor: C.BRAND_GREEN,
    shadowColor: C.BRAND_GREEN,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  guideBannerReady: {
    borderColor: C.GOLD,
    shadowColor: C.GOLD,
  },
  guideClose: {
    position: "absolute",
    top: 10,
    right: 10,
    zIndex: 1,
  },
  guideCloseText: {
    color: C.TEXT_TERTIARY,
    fontSize: 16,
    fontWeight: "600",
  },
  guideArrow: {
    fontSize: 32,
    color: C.BRAND_GREEN,
    fontWeight: "800",
    width: 40,
    textAlign: "center",
  },
  guideTextCol: { flex: 1 },
  guideTitle: {
    color: C.TEXT_PRIMARY,
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 3,
  },
  guideSub: {
    color: C.TEXT_SECONDARY,
    fontSize: 13,
    lineHeight: 18,
  },
  // ── Celebration (step 4) ──────────────────────────────────────────────
  celebration: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  celebrationTitle: {
    color: C.BRAND_GREEN,
    fontSize: 24,
    fontWeight: "800",
    marginBottom: 12,
  },
  body: {
    color: C.TEXT_SECONDARY,
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 16,
    textAlign: "center",
  },
  nextTips: {
    width: "100%",
    backgroundColor: C.BG_CARD,
    borderRadius: 12,
    padding: 14,
    marginBottom: 20,
    gap: 8,
  },
  nextTip: {
    color: C.TEXT_PRIMARY,
    fontSize: 14,
    lineHeight: 20,
  },
  label: {
    color: C.TEXT_PRIMARY,
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 8,
    alignSelf: "flex-start",
  },
  input: {
    width: "100%",
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 10,
    padding: 14,
    color: C.TEXT_PRIMARY,
    fontSize: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.BORDER_LIGHT,
  },
  error: {
    color: C.RED,
    fontSize: 13,
    marginBottom: 8,
    alignSelf: "flex-start",
  },
  btn: {
    width: "100%",
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 4,
  },
  btnText: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700" },
});
