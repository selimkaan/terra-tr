/**
 * OnboardingModal — shown once on first launch.
 * Four animated slides teaching the core Terra mechanics.
 * Seen state persisted via AsyncStorage — never shows again after dismiss.
 */
import React, { useEffect, useRef, useState } from "react";
import {
  Modal,
  View,
  Text,
  Pressable,
  StyleSheet,
  Animated,
  Dimensions,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const { width } = Dimensions.get("window");
const STORAGE_KEY = "terra_onboarding_seen";

// ─── Scene: player dot approaches a neutral base, claims it ──────────────────
function CaptureScene() {
  const playerX = useRef(new Animated.Value(0)).current; // 0=far right, 1=at base
  const baseGreen = useRef(new Animated.Value(0)).current; // 0=grey, 1=green
  const ptsOpacity = useRef(new Animated.Value(0)).current;
  const ptsY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        // player walks to base
        Animated.timing(playerX, { toValue: 1, duration: 900, useNativeDriver: true }),
        // base captures
        Animated.timing(baseGreen, { toValue: 1, duration: 300, useNativeDriver: false }),
        // +pts floats up
        Animated.parallel([
          Animated.timing(ptsOpacity, { toValue: 1, duration: 250, useNativeDriver: true }),
          Animated.timing(ptsY, { toValue: -28, duration: 600, useNativeDriver: true }),
        ]),
        Animated.delay(700),
        // reset
        Animated.parallel([
          Animated.timing(ptsOpacity, { toValue: 0, duration: 200, useNativeDriver: true }),
          Animated.timing(playerX, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(baseGreen, { toValue: 0, duration: 0, useNativeDriver: false }),
          Animated.timing(ptsY, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
        Animated.delay(400),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  const playerTranslate = playerX.interpolate({ inputRange: [0, 1], outputRange: [72, 0] });
  const baseColor = baseGreen.interpolate({ inputRange: [0, 1], outputRange: ["#444444", "#4CAF50"] });

  return (
    <View style={scene.box}>
      {/* Base */}
      <View style={scene.baseArea}>
        <Animated.View style={[scene.base, { backgroundColor: baseColor }]}>
          <Text style={scene.baseIcon}>⬡</Text>
        </Animated.View>
        {/* +50 pts badge */}
        <Animated.View style={[scene.ptsBadge, { opacity: ptsOpacity, transform: [{ translateY: ptsY }] }]}>
          <Text style={scene.ptsText}>+50 pts</Text>
        </Animated.View>
      </View>
      {/* Player dot */}
      <Animated.View style={[scene.playerDot, { backgroundColor: "#4CAF50", transform: [{ translateX: playerTranslate }] }]}>
        <Text style={scene.dotLabel}>YOU</Text>
      </Animated.View>
    </View>
  );
}

// ─── Scene: your base gets taken, showing the threat ─────────────────────────
function DefenseScene() {
  const enemyX = useRef(new Animated.Value(0)).current; // 0=far right, 1=at base
  const baseRed = useRef(new Animated.Value(0)).current; // 0=green, 1=red
  const shakeX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(400),
        // enemy approaches
        Animated.timing(enemyX, { toValue: 1, duration: 900, useNativeDriver: true }),
        // base captured by enemy — shake + color change
        Animated.parallel([
          Animated.timing(baseRed, { toValue: 1, duration: 300, useNativeDriver: false }),
          Animated.sequence([
            Animated.timing(shakeX, { toValue: 6, duration: 60, useNativeDriver: true }),
            Animated.timing(shakeX, { toValue: -6, duration: 60, useNativeDriver: true }),
            Animated.timing(shakeX, { toValue: 4, duration: 60, useNativeDriver: true }),
            Animated.timing(shakeX, { toValue: 0, duration: 60, useNativeDriver: true }),
          ]),
        ]),
        Animated.delay(900),
        // reset
        Animated.parallel([
          Animated.timing(enemyX, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(baseRed, { toValue: 0, duration: 0, useNativeDriver: false }),
        ]),
        Animated.delay(400),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  const enemyTranslate = enemyX.interpolate({ inputRange: [0, 1], outputRange: [72, 0] });
  const baseColor = baseRed.interpolate({ inputRange: [0, 1], outputRange: ["#4CAF50", "#EF5350"] });

  return (
    <View style={scene.box}>
      <View style={scene.baseArea}>
        <Animated.View style={[scene.base, { backgroundColor: baseColor, transform: [{ translateX: shakeX }] }]}>
          <Text style={scene.baseIcon}>⬡</Text>
        </Animated.View>
      </View>
      {/* Enemy dot from right */}
      <Animated.View style={[scene.playerDot, { backgroundColor: "#EF5350", transform: [{ translateX: enemyTranslate }] }]}>
        <Text style={scene.dotLabel}>FOE</Text>
      </Animated.View>
    </View>
  );
}

// ─── Scene: bases connect into a corridor, multiplier appears ─────────────────
function CorridorScene() {
  const b1 = useRef(new Animated.Value(0)).current;
  const b2 = useRef(new Animated.Value(0)).current;
  const b3 = useRef(new Animated.Value(0)).current;
  const lineW = useRef(new Animated.Value(0)).current;
  const multScale = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(b1, { toValue: 1, duration: 350, useNativeDriver: true }),
        Animated.timing(b2, { toValue: 1, duration: 350, useNativeDriver: true }),
        Animated.timing(b3, { toValue: 1, duration: 350, useNativeDriver: true }),
        Animated.timing(lineW, { toValue: 1, duration: 400, useNativeDriver: false }),
        Animated.spring(multScale, { toValue: 1, friction: 5, useNativeDriver: true }),
        Animated.delay(1200),
        Animated.parallel([
          Animated.timing(b1, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(b2, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(b3, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(lineW, { toValue: 0, duration: 0, useNativeDriver: false }),
          Animated.timing(multScale, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
        Animated.delay(400),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  const lineWidth = lineW.interpolate({ inputRange: [0, 1], outputRange: [0, 58] });

  return (
    <View style={[scene.box, { justifyContent: "center", alignItems: "center" }]}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Animated.View style={[scene.smallBase, { opacity: b1, transform: [{ scale: b1.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]} />
        <Animated.View style={[scene.corridorLine, { width: lineWidth }]} />
        <Animated.View style={[scene.smallBase, { opacity: b2, transform: [{ scale: b2.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]} />
        <Animated.View style={[scene.corridorLine, { width: lineWidth }]} />
        <Animated.View style={[scene.smallBase, { opacity: b3, transform: [{ scale: b3.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]} />
      </View>
      <Animated.View style={[scene.multBadge, { transform: [{ scale: multScale }] }]}>
        <Text style={scene.multText}>×1.35 pts/hr</Text>
      </Animated.View>
    </View>
  );
}

// ─── Scene: 3 teammates each capture a different base ─────────────────────────
function TeamScene() {
  const p1 = useRef(new Animated.Value(0)).current;
  const p2 = useRef(new Animated.Value(0)).current;
  const p3 = useRef(new Animated.Value(0)).current;
  const c1 = useRef(new Animated.Value(0)).current;
  const c2 = useRef(new Animated.Value(0)).current;
  const c3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const captureSeq = (pAnim: Animated.Value, cAnim: Animated.Value, delay: number) =>
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(pAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.timing(cAnim, { toValue: 1, duration: 300, useNativeDriver: true }),
      ]);

    const loop = Animated.loop(
      Animated.sequence([
        Animated.parallel([
          captureSeq(p1, c1, 0),
          captureSeq(p2, c2, 300),
          captureSeq(p3, c3, 600),
        ]),
        Animated.delay(1000),
        Animated.parallel([
          Animated.timing(p1, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(p2, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(p3, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(c1, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(c2, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(c3, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
        Animated.delay(500),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  const TEAM_COLORS = ["#4CAF50", "#2196F3", "#FF9800"];

  return (
    <View style={[scene.box, { flexDirection: "row", justifyContent: "space-around", alignItems: "flex-end", paddingBottom: 12 }]}>
      {[
        { pAnim: p1, cAnim: c1, color: TEAM_COLORS[0] },
        { pAnim: p2, cAnim: c2, color: TEAM_COLORS[1] },
        { pAnim: p3, cAnim: c3, color: TEAM_COLORS[2] },
      ].map(({ pAnim, cAnim, color }, i) => (
        <View key={i} style={{ alignItems: "center", gap: 8 }}>
          <Animated.View style={[scene.smallBase, { backgroundColor: color, opacity: cAnim }]} />
          <Animated.View style={[scene.teamDot, { backgroundColor: color, opacity: pAnim, transform: [{ scale: pAnim.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }] }]} />
        </View>
      ))}
    </View>
  );
}

// ─── Slide data ───────────────────────────────────────────────────────────────
const SLIDES = [
  {
    id: "capture",
    Scene: CaptureScene,
    title: "Capture Bases",
    body: "Walk within 30m of a base and tap Capture. You earn a bonus on the spot and start earning points every hour.",
  },
  {
    id: "defend",
    Scene: DefenseScene,
    title: "Enemies Strike Back",
    body: "Anyone can take your base the next day. Fortify it by visiting — that locks it until midnight so no one can steal it.",
  },
  {
    id: "corridor",
    Scene: CorridorScene,
    title: "Build Corridors",
    body: "Bases within 1km of each other form a corridor. Connect 4+ to earn ×1.35 pts every hour — without doing anything extra.",
  },
  {
    id: "team",
    Scene: TeamScene,
    title: "Dominate as a Team",
    body: "Form a team of up to 5. Each player has 5 daily captures, so together you can cover the whole city. Use a join code to invite friends.",
  },
];

// ─── Main modal ───────────────────────────────────────────────────────────────
interface Props {
  visible: boolean;
  onDone: () => void;
}

export default function OnboardingModal({ visible, onDone }: Props) {
  const [slide, setSlide] = useState(0);
  const slideAnim = useRef(new Animated.Value(0)).current;

  const goTo = (next: number) => {
    Animated.timing(slideAnim, { toValue: -next * width, duration: 280, useNativeDriver: true }).start();
    setSlide(next);
  };

  const handleNext = () => {
    if (slide < SLIDES.length - 1) {
      goTo(slide + 1);
    } else {
      AsyncStorage.setItem(STORAGE_KEY, "1").catch(() => {});
      onDone();
    }
  };

  const handleSkip = () => {
    AsyncStorage.setItem(STORAGE_KEY, "1").catch(() => {});
    onDone();
  };

  // Reset to slide 0 when modal opens
  useEffect(() => {
    if (visible) {
      setSlide(0);
      slideAnim.setValue(0);
    }
  }, [visible]);

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent transparent>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          {/* Skip */}
          <Pressable style={styles.skipBtn} onPress={handleSkip} hitSlop={12}>
            <Text style={styles.skipText}>Skip</Text>
          </Pressable>

          {/* Slide reel */}
          <View style={styles.reel}>
            <Animated.View style={[styles.reelInner, { transform: [{ translateX: slideAnim }] }]}>
              {SLIDES.map(({ id, Scene }) => (
                <View key={id} style={[styles.slide, { width }]}>
                  <View style={styles.sceneBox}>
                    <Scene />
                  </View>
                </View>
              ))}
            </Animated.View>
          </View>

          {/* Text */}
          <Text style={styles.title}>{SLIDES[slide].title}</Text>
          <Text style={styles.body}>{SLIDES[slide].body}</Text>

          {/* Dots */}
          <View style={styles.dots}>
            {SLIDES.map((_, i) => (
              <View key={i} style={[styles.dot, i === slide && styles.dotActive]} />
            ))}
          </View>

          {/* CTA */}
          <Pressable style={styles.btn} onPress={handleNext}>
            <Text style={styles.btnText}>
              {slide < SLIDES.length - 1 ? "Next →" : "Start Playing"}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export { STORAGE_KEY };

// ─── Styles ───────────────────────────────────────────────────────────────────
const scene = StyleSheet.create({
  box: {
    width: "100%",
    height: 160,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 0,
  },
  baseArea: { alignItems: "center", justifyContent: "center" },
  base: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#4CAF50",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 12,
  },
  baseIcon: { fontSize: 28, color: "#fff" },
  playerDot: {
    position: "absolute",
    right: 24,
    bottom: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
  },
  dotLabel: { color: "#fff", fontSize: 8, fontWeight: "800" },
  ptsBadge: {
    position: "absolute",
    top: -16,
    backgroundColor: "#4CAF50",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  ptsText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  smallBase: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#4CAF50",
    shadowColor: "#4CAF50",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
  },
  corridorLine: {
    height: 3,
    backgroundColor: "#4CAF50",
    opacity: 0.7,
  },
  multBadge: {
    marginTop: 20,
    backgroundColor: "#1A2A1A",
    borderWidth: 1,
    borderColor: "#4CAF50",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
  },
  multText: { color: "#4CAF50", fontSize: 16, fontWeight: "800" },
  teamDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.88)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 0,
  },
  card: {
    width: "100%",
    backgroundColor: "#0D0D0D",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderColor: "#1E1E1E",
    paddingBottom: 40,
    position: "absolute",
    bottom: 0,
    overflow: "hidden",
  },
  skipBtn: {
    position: "absolute",
    top: 16,
    right: 20,
    zIndex: 10,
    padding: 4,
  },
  skipText: { color: "#555", fontSize: 14 },
  reel: { overflow: "hidden", width: "100%" },
  reelInner: { flexDirection: "row" },
  slide: { alignItems: "center", paddingTop: 24, paddingHorizontal: 24 },
  sceneBox: {
    width: "100%",
    height: 160,
    borderRadius: 16,
    backgroundColor: "#141414",
    borderWidth: 1,
    borderColor: "#222",
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
  },
  title: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
    marginTop: 20,
    paddingHorizontal: 24,
  },
  body: {
    color: "#888",
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
    marginTop: 10,
    paddingHorizontal: 28,
  },
  dots: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
    marginTop: 20,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#333",
  },
  dotActive: { backgroundColor: "#4CAF50", width: 20 },
  btn: {
    marginTop: 20,
    marginHorizontal: 24,
    backgroundColor: "#4CAF50",
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
  },
  btnText: { color: "#000", fontSize: 16, fontWeight: "800" },
});
