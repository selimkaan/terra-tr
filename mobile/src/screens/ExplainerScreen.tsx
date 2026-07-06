/**
 * Terra — Animated Explainer Video
 * Standalone component. No app store / API imports.
 * Auto-plays through 10 scenes (~45s total), then loops.
 *
 * To use: drop this into any Expo screen and navigate to it, or create a
 * minimal Expo app that renders <ExplainerScreen /> as the root.
 * Screen-record on device or simulator to produce the video.
 *
 * Scenes:
 *   0  Intro          3.5 s  — TERRA logo + tagline
 *   1  The Map        4.5 s  — bases scattered across a city
 *   2  Capture        5.0 s  — player walks up, claims a base
 *   3  Earn           4.0 s  — passive pts every hour
 *   4  Attack         5.0 s  — enemy takes your base (shake)
 *   5  Fortify        4.5 s  — zig-zag ring locks it down
 *   6  Corridor       5.5 s  — connect bases for up to ×2.00 bonus
 *   7  Team           5.5 s  — 3 players dominate the district
 *   8  Season         3.5 s  — monthly reset, trophy awarded
 *   9  CTA            4.0 s  — "Capture Your City"
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Theme from "../theme/colors";

export const EXPLAINER_SEEN_KEY = "terra_explainer_seen";
import {
  AppState,
  Animated,
  Dimensions,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

const { width: W, height: H } = Dimensions.get("window");
const CX = W / 2;

// ── Palette ───────────────────────────────────────────────────────────────────
const C = {
  bg:      "#080808",
  green:   "#4CAF50",
  red:     "#EF5350",
  blue:    "#2196F3",
  orange:  "#FF9800",
  gold:    "#FFD700",
  ice:     "#7B8CDE",
  grey:    "#444444",
  white:   "#FFFFFF",
  dim:     "#AAAAAA",
  panel:   "#141414",
};

// ── Scene durations (ms) ──────────────────────────────────────────────────────
const DURATIONS = [3500, 4500, 5000, 4000, 5000, 4500, 5500, 5500, 3500, 4000];
const FADE_MS   = 350;

// ── Tiny helpers ──────────────────────────────────────────────────────────────
function useLoop(
  build: (go: (anim: Animated.CompositeAnimation) => void) => void,
  deps: any[] = [],
) {
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    build((a) => { loop = Animated.loop(a); loop.start(); });
    return () => loop?.stop();
  }, deps);
}

function Base({
  color, size = 20, glow = false,
}: { color: string; size?: number; glow?: boolean }) {
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2,
      backgroundColor: color, opacity: 0.9,
      ...(glow ? { shadowColor: color, shadowOpacity: 0.9, shadowRadius: 10, shadowOffset: { width: 0, height: 0 } } : {}),
    }} />
  );
}

function PlayerDot({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2,
      backgroundColor: color,
      shadowColor: color, shadowOpacity: 0.8, shadowRadius: 6, shadowOffset: { width: 0, height: 0 },
    }} />
  );
}

// ── Scene 0: Intro ────────────────────────────────────────────────────────────
function SceneIntro() {
  const logoScale  = useRef(new Animated.Value(0.2)).current;
  const logoOp     = useRef(new Animated.Value(0)).current;
  const tagOp      = useRef(new Animated.Value(0)).current;
  const dotScale   = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.parallel([
        Animated.spring(logoScale, { toValue: 1, friction: 5, useNativeDriver: true }),
        Animated.timing(logoOp, { toValue: 1, duration: 600, useNativeDriver: true }),
      ]),
      Animated.delay(400),
      Animated.timing(tagOp, { toValue: 1, duration: 700, useNativeDriver: true }),
    ]).start();
  }, []);

  useLoop((go) => go(Animated.sequence([
    Animated.timing(dotScale, { toValue: 1.4, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    Animated.timing(dotScale, { toValue: 1.0, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
  ])));

  return (
    <View style={s.scene}>
      {/* Background pulsing dots */}
      {[[-80,-120],[80,-80],[-110,60],[110,100],[0,150],[-60,200],[120,-160]].map(([x,y], i) => (
        <Animated.View key={i} style={{
          position: "absolute",
          left: CX + x - 5, top: H / 2 + y - 5,
          transform: [{ scale: dotScale }],
          opacity: 0.15 + (i % 3) * 0.07,
        }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.green }} />
        </Animated.View>
      ))}
      <Animated.Text style={[s.logo, { opacity: logoOp, transform: [{ scale: logoScale }] }]}>
        TERRA
      </Animated.Text>
      <Animated.Text style={[s.tagline, { opacity: tagOp }]}>
        Capture Your City
      </Animated.Text>
    </View>
  );
}

// ── Scene 1: The Map ──────────────────────────────────────────────────────────
const MAP_BASES = [
  { x: -130, y: -120, color: C.green  },
  { x:  -50, y: -150, color: C.grey   },
  { x:   70, y: -110, color: C.blue   },
  { x:  130, y:  -60, color: C.grey   },
  { x:  -90, y:  -20, color: C.grey   },
  { x:   20, y:  -30, color: C.orange },
  { x:  100, y:   40, color: C.grey   },
  { x: -140, y:   80, color: C.green  },
  { x:  -20, y:  120, color: C.grey   },
  { x:   90, y:  130, color: C.blue   },
  { x:  -80, y:  180, color: C.grey   },
  { x:   40, y:  170, color: C.orange },
];

function SceneMap() {
  const anims = useRef(MAP_BASES.map(() => new Animated.Value(0))).current;
  const lineOp = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.stagger(160, [
      ...anims.map((a) => Animated.spring(a, { toValue: 1, friction: 5, useNativeDriver: true })),
    ]).start(() => {
      Animated.timing(lineOp, { toValue: 1, duration: 500, useNativeDriver: true }).start();
    });
  }, []);

  // Corridor edges between close bases (hardcoded for layout)
  const edges = [[0,7],[1,4],[2,5],[5,9],[7,8]];

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Real city landmarks. Real territory.</Text>

      {/* Corridor lines */}
      {edges.map(([ai, bi], i) => {
        const a = MAP_BASES[ai], b = MAP_BASES[bi];
        const cx1 = CX + a.x, cy1 = H/2 + a.y;
        const cx2 = CX + b.x, cy2 = H/2 + b.y;
        const len = Math.sqrt((cx2-cx1)**2 + (cy2-cy1)**2);
        const angle = Math.atan2(cy2-cy1, cx2-cx1) * 180 / Math.PI;
        if (a.color === C.grey || b.color === C.grey) return null;
        return (
          <Animated.View key={i} style={{
            position: "absolute",
            left: cx1, top: cy1 - 1,
            width: len, height: 2,
            backgroundColor: a.color,
            opacity: Animated.multiply(lineOp, 0.4) as any,
            transform: [{ rotate: `${angle}deg` }, { translateX: 0 }],
            transformOrigin: "left center" as any,
          }} />
        );
      })}

      {MAP_BASES.map((b, i) => (
        <Animated.View key={i} style={{
          position: "absolute",
          left: CX + b.x - 10, top: H/2 + b.y - 10,
          opacity: anims[i],
          transform: [{ scale: anims[i].interpolate({ inputRange: [0,1], outputRange: [0.3,1] }) }],
        }}>
          <Base color={b.color} size={20} glow={b.color !== C.grey} />
        </Animated.View>
      ))}

      <Text style={s.sceneSub}>Parks · Trails · Plazas · Transit</Text>
    </View>
  );
}

// ── Scene 2: Capture ──────────────────────────────────────────────────────────
function SceneCapture() {
  const playerX   = useRef(new Animated.Value(0)).current;
  const baseColor = useRef(new Animated.Value(0)).current;
  const ptsOp     = useRef(new Animated.Value(0)).current;
  const ptsY      = useRef(new Animated.Value(0)).current;
  const pulseS    = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.delay(300),
      Animated.timing(playerX, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.parallel([
        Animated.timing(baseColor, { toValue: 1, duration: 400, useNativeDriver: false }),
        Animated.spring(pulseS, { toValue: 1.35, friction: 3, useNativeDriver: true }),
      ]),
      Animated.spring(pulseS, { toValue: 1, friction: 4, useNativeDriver: true }),
      Animated.parallel([
        Animated.timing(ptsOp, { toValue: 1, duration: 300, useNativeDriver: true }),
        Animated.timing(ptsY, { toValue: -50, duration: 900, easing: Easing.out(Easing.ease), useNativeDriver: true }),
      ]),
    ]).start();
  }, []);

  const translateX = playerX.interpolate({ inputRange: [0,1], outputRange: [110, 0] });
  const bgColor    = baseColor.interpolate({ inputRange: [0,1], outputRange: [C.grey, C.green] });

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Walk up. Tap Capture.</Text>

      <View style={{ alignItems: "center", marginTop: -20 }}>
        {/* Base */}
        <Animated.View style={{ transform: [{ scale: pulseS }], marginBottom: 8 }}>
          <Animated.View style={{
            width: 64, height: 64, borderRadius: 32,
            backgroundColor: bgColor,
            alignItems: "center", justifyContent: "center",
            shadowColor: C.green, shadowOpacity: 0.7, shadowRadius: 16, shadowOffset: { width: 0, height: 0 },
          }}>
            <Text style={{ fontSize: 26 }}>⬡</Text>
          </Animated.View>
        </Animated.View>

        {/* +50 pts */}
        <Animated.View style={{
          position: "absolute", top: -30,
          opacity: ptsOp, transform: [{ translateY: ptsY }],
          backgroundColor: C.green, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 10,
        }}>
          <Text style={{ color: C.white, fontWeight: "800", fontSize: 18 }}>+50 pts</Text>
        </Animated.View>
      </View>

      {/* Player dot */}
      <Animated.View style={{
        position: "absolute",
        left: CX - 7, top: H/2 + 30,
        transform: [{ translateX }],
      }}>
        <PlayerDot color={C.green} size={18} />
      </Animated.View>

      <Text style={s.sceneSub}>Earn a capture bonus instantly</Text>
    </View>
  );
}

// ── Scene 3: Earn Every Hour ──────────────────────────────────────────────────
function SceneEarn() {
  const ptsTick  = useRef(new Animated.Value(0)).current;
  const clockRot = useRef(new Animated.Value(0)).current;
  const glow     = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(ptsTick, { toValue: 6, duration: 3000, easing: Easing.linear, useNativeDriver: false }),
      Animated.timing(clockRot, { toValue: 1, duration: 3000, easing: Easing.linear, useNativeDriver: true }),
      Animated.loop(Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.3, duration: 600, useNativeDriver: true }),
      ])),
    ]).start();
  }, []);

  const ptsDisplay = ptsTick.interpolate({ inputRange: [0,6], outputRange: ["0","6"] });
  const rotation   = clockRot.interpolate({ inputRange: [0,1], outputRange: ["0deg", "360deg"] });

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Hold bases. Earn every hour.</Text>

      <View style={{ alignItems: "center", gap: 24 }}>
        {/* Clock */}
        <Animated.Text style={{ fontSize: 52, transform: [{ rotate: rotation }] }}>🕐</Animated.Text>

        {/* Pts counter */}
        <Animated.View style={[s.statBox, { opacity: glow.interpolate({ inputRange: [0,1], outputRange: [0.6,1] }) }]}>
          <Animated.Text style={s.bigNumber}>{ptsDisplay}</Animated.Text>
          <Text style={s.statLabel}>pts earned this hour</Text>
        </Animated.View>

        {/* 3 bases earning */}
        <View style={{ flexDirection: "row", gap: 20, alignItems: "center" }}>
          {[C.green, C.green, C.green].map((c,i) => (
            <View key={i} style={{ alignItems: "center", gap: 6 }}>
              <Base color={c} size={22} glow />
              <Text style={{ color: C.green, fontSize: 11, fontWeight: "700" }}>+2/hr</Text>
            </View>
          ))}
        </View>
      </View>

      <Text style={s.sceneSub}>No need to stay — just hold the base</Text>
    </View>
  );
}

// ── Scene 4: Enemy Attack ─────────────────────────────────────────────────────
function SceneAttack() {
  const enemyX  = useRef(new Animated.Value(0)).current;
  const shakeX  = useRef(new Animated.Value(0)).current;
  const redFill = useRef(new Animated.Value(0)).current;
  const warnOp  = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.delay(400),
      Animated.timing(enemyX, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.parallel([
        Animated.timing(redFill, { toValue: 1, duration: 350, useNativeDriver: false }),
        Animated.sequence([
          Animated.timing(shakeX, { toValue: 10, duration: 60, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: -10, duration: 60, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: 7, duration: 60, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: -7, duration: 60, useNativeDriver: true }),
          Animated.timing(shakeX, { toValue: 0, duration: 60, useNativeDriver: true }),
        ]),
      ]),
      Animated.timing(warnOp, { toValue: 1, duration: 400, useNativeDriver: true }),
    ]).start();
  }, []);

  const translateX = enemyX.interpolate({ inputRange: [0,1], outputRange: [130, 0] });
  const bgColor    = redFill.interpolate({ inputRange: [0,1], outputRange: [C.green, C.red] });

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Enemies can take it back.</Text>

      <View style={{ alignItems: "center", marginTop: -20 }}>
        <Animated.View style={{ transform: [{ translateX: shakeX }] }}>
          <Animated.View style={{
            width: 64, height: 64, borderRadius: 32,
            backgroundColor: bgColor,
            alignItems: "center", justifyContent: "center",
            shadowColor: C.red, shadowOpacity: 0.7, shadowRadius: 16, shadowOffset: { width: 0, height: 0 },
          }}>
            <Text style={{ fontSize: 26 }}>⬡</Text>
          </Animated.View>
        </Animated.View>
      </View>

      {/* Enemy dot */}
      <Animated.View style={{
        position: "absolute",
        left: CX - 9, top: H/2 + 20,
        transform: [{ translateX }],
      }}>
        <PlayerDot color={C.red} size={18} />
      </Animated.View>

      {/* Warning */}
      <Animated.View style={[s.warningBox, { opacity: warnOp }]}>
        <Text style={s.warningText}>⚠️  Base lost to enemy</Text>
      </Animated.View>

      <Text style={s.sceneSub}>Every base is always up for grabs</Text>
    </View>
  );
}

// ── Scene 5: Fortify ──────────────────────────────────────────────────────────
function SceneFortify() {
  const TEETH = 10, INNER = 40, OUTER = 58;
  const ringProgress = useRef(new Animated.Value(0)).current;
  const lockOp       = useRef(new Animated.Value(0)).current;
  const labelOp      = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.delay(300),
      Animated.timing(ringProgress, { toValue: 1, duration: 1200, easing: Easing.out(Easing.ease), useNativeDriver: false }),
      Animated.parallel([
        Animated.spring(lockOp, { toValue: 1, friction: 4, useNativeDriver: true }),
        Animated.timing(labelOp, { toValue: 1, duration: 400, useNativeDriver: true }),
      ]),
    ]).start();
  }, []);

  // Generate zig-zag points
  const pts: { x: number; y: number; out: boolean }[] = [];
  for (let i = 0; i <= TEETH * 2; i++) {
    const angle = (i / (TEETH * 2)) * 2 * Math.PI - Math.PI / 2;
    const r = i % 2 === 0 ? OUTER : INNER;
    pts.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), out: i % 2 === 0 });
  }

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Fortify to protect it.</Text>

      <View style={{ alignItems: "center", justifyContent: "center", width: 160, height: 160 }}>
        {/* Green base */}
        <View style={{
          width: 64, height: 64, borderRadius: 32,
          backgroundColor: C.green,
          alignItems: "center", justifyContent: "center",
          shadowColor: C.green, shadowOpacity: 0.6, shadowRadius: 14, shadowOffset: { width: 0, height: 0 },
        }}>
          <Animated.Text style={{ fontSize: 26, opacity: lockOp }}>🔒</Animated.Text>
        </View>

        {/* Zig-zag ring drawn as small line segments */}
        {pts.slice(0, -1).map((p, i) => {
          const next = pts[i + 1];
          const segOp = ringProgress.interpolate({
            inputRange: [i / (pts.length - 1), Math.min(1, (i + 1.2) / (pts.length - 1))],
            outputRange: [0, 1],
            extrapolate: "clamp",
          });
          const len = Math.sqrt((next.x - p.x) ** 2 + (next.y - p.y) ** 2);
          const angle = Math.atan2(next.y - p.y, next.x - p.x) * 180 / Math.PI;
          return (
            <Animated.View key={i} style={{
              position: "absolute",
              left: 80 + p.x, top: 80 + p.y,
              width: len, height: 2,
              backgroundColor: C.ice,
              opacity: segOp,
              transform: [{ rotate: `${angle}deg` }],
              transformOrigin: "left center" as any,
            }} />
          );
        })}
      </View>

      <Animated.View style={[s.infoBox, { opacity: labelOp }]}>
        <Text style={s.infoText}>🔒 Protected until midnight</Text>
        <Text style={[s.infoSub, { color: C.dim }]}>No one can capture this today</Text>
      </Animated.View>

      <Text style={s.sceneSub}>Visit your base. Tap Fortify. Done.</Text>
    </View>
  );
}

// ── Scene 6: Corridor ─────────────────────────────────────────────────────────
const CORR_BASES = [
  { x: -120, y: -30 },
  { x:  -35, y: -80 },
  { x:   55, y: -25 },
  { x:  120, y:  40 },
];
const CORR_EDGES = [[0,1],[1,2],[2,3]];

function SceneCorridor() {
  const baseAnims  = useRef(CORR_BASES.map(() => new Animated.Value(0))).current;
  const lineAnims  = useRef(CORR_EDGES.map(() => new Animated.Value(0))).current;
  const zoneAnims  = useRef(CORR_EDGES.map(() => new Animated.Value(0))).current;
  const multScale  = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.stagger(220, baseAnims.map((a) => Animated.spring(a, { toValue: 1, friction: 5, useNativeDriver: true }))),
      Animated.stagger(180, lineAnims.map((a) => Animated.timing(a, { toValue: 1, duration: 320, useNativeDriver: false }))),
      Animated.stagger(100, zoneAnims.map((a) => Animated.timing(a, { toValue: 1, duration: 400, useNativeDriver: false }))),
      Animated.spring(multScale, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start();
  }, []);

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Connect bases. Build a corridor.</Text>

      <View style={{ width: W * 0.9, height: 180, position: "relative" }}>
        {CORR_EDGES.map(([ai, bi], i) => {
          const a = CORR_BASES[ai], b = CORR_BASES[bi];
          const ox = W * 0.45, oy = 90;
          const x1 = ox + a.x, y1 = oy + a.y;
          const x2 = ox + b.x, y2 = oy + b.y;
          const len = Math.sqrt((x2-x1)**2 + (y2-y1)**2);
          const angle = Math.atan2(y2-y1, x2-x1) * 180 / Math.PI;
          const zoneH = 28;
          return (
            <React.Fragment key={i}>
              {/* Zone fill */}
              <Animated.View style={{
                position: "absolute", left: x1, top: y1 - zoneH/2,
                width: len, height: zoneH,
                backgroundColor: C.green,
                opacity: zoneAnims[i].interpolate({ inputRange: [0,1], outputRange: [0, 0.18] }) as any,
                transform: [{ rotate: `${angle}deg` }],
                transformOrigin: "left center" as any,
              }} />
              {/* Spine line */}
              <Animated.View style={{
                position: "absolute", left: x1, top: y1 - 1,
                width: len, height: 2.5,
                backgroundColor: C.green,
                opacity: lineAnims[i] as any,
                transform: [{ rotate: `${angle}deg` }],
                transformOrigin: "left center" as any,
              }} />
            </React.Fragment>
          );
        })}

        {CORR_BASES.map((b, i) => {
          const ox = W * 0.45, oy = 90;
          return (
            <Animated.View key={i} style={{
              position: "absolute",
              left: ox + b.x - 11, top: oy + b.y - 11,
              opacity: baseAnims[i],
              transform: [{ scale: baseAnims[i].interpolate({ inputRange: [0,1], outputRange: [0.2,1] }) }],
            }}>
              <Base color={C.green} size={22} glow />
            </Animated.View>
          );
        })}
      </View>

      <Animated.View style={[s.multBadge, { transform: [{ scale: multScale }] }]}>
        <Text style={s.multText}>×1.75 pts / hr</Text>
      </Animated.View>

      <Text style={s.sceneSub}>4 connected bases = ×1.75 · 5+ = ×2.00 max</Text>
    </View>
  );
}

// ── Scene 7: Team ─────────────────────────────────────────────────────────────
const TEAM_SETUP = [
  { player: C.green,  bases: [{ x: -110, y: -50 }, { x: -70, y: 30 }] },
  { player: C.blue,   bases: [{ x: 10,   y: -80 }, { x: 60, y: 10  }] },
  { player: C.orange, bases: [{ x: 90,   y: -40 }, { x: 130, y: 60 }] },
];

function SceneTeam() {
  const playerAnims = useRef(TEAM_SETUP.map(() => new Animated.Value(0))).current;
  const baseAnims   = useRef(TEAM_SETUP.map(() => new Animated.Value(0))).current;
  const labelOp     = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.stagger(300, TEAM_SETUP.map((_, i) => Animated.sequence([
        Animated.spring(playerAnims[i], { toValue: 1, friction: 5, useNativeDriver: true }),
        Animated.timing(baseAnims[i],   { toValue: 1, duration: 400, useNativeDriver: true }),
      ]))),
      Animated.timing(labelOp, { toValue: 1, duration: 500, useNativeDriver: true }),
    ]).start();
  }, []);

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Play as a team of up to 5.</Text>

      <View style={{ width: W * 0.9, height: 220, position: "relative" }}>
        {TEAM_SETUP.map(({ player: pc, bases }, ti) => (
          <React.Fragment key={ti}>
            {/* Player dot */}
            <Animated.View style={{
              position: "absolute",
              left: W * 0.45 + bases[0].x - 9,
              top: 110 + bases[0].y - 9,
              opacity: playerAnims[ti],
              transform: [{ scale: playerAnims[ti].interpolate({ inputRange: [0,1], outputRange: [0.2,1] }) }],
            }}>
              <PlayerDot color={pc} size={18} />
            </Animated.View>

            {/* Bases */}
            {bases.map((b, bi) => (
              <Animated.View key={bi} style={{
                position: "absolute",
                left: W * 0.45 + b.x - 11,
                top: 110 + b.y - 11,
                opacity: baseAnims[ti],
                transform: [{ scale: baseAnims[ti].interpolate({ inputRange: [0,1], outputRange: [0.3,1] }) }],
              }}>
                <Base color={pc} size={22} glow />
              </Animated.View>
            ))}
          </React.Fragment>
        ))}
      </View>

      <Animated.View style={[s.infoBox, { opacity: labelOp }]}>
        <Text style={s.infoText}>Each player: 5 captures / day</Text>
        <Text style={s.infoSub}>5 players = 25 captures across the city</Text>
      </Animated.View>

      <Text style={s.sceneSub}>Join with a 6-character team code</Text>
    </View>
  );
}

// ── Scene 8: Season ───────────────────────────────────────────────────────────
function SceneSeason() {
  const trophyScale = useRef(new Animated.Value(0)).current;
  const row1Op      = useRef(new Animated.Value(0)).current;
  const row2Op      = useRef(new Animated.Value(0)).current;
  const row3Op      = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.stagger(200, [
        Animated.timing(row1Op, { toValue: 1, duration: 350, useNativeDriver: true }),
        Animated.timing(row2Op, { toValue: 1, duration: 350, useNativeDriver: true }),
        Animated.timing(row3Op, { toValue: 1, duration: 350, useNativeDriver: true }),
      ]),
      Animated.delay(300),
      Animated.spring(trophyScale, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start();
  }, []);

  const rows = [
    { rank: "#1", name: "Alpha Squad",   pts: "3,241", color: C.gold  },
    { rank: "#2", name: "Night Wolves",  pts: "2,890", color: C.dim   },
    { rank: "#3", name: "Iron District", pts: "2,105", color: C.dim   },
  ];
  const anims = [row1Op, row2Op, row3Op];

  return (
    <View style={s.scene}>
      <Text style={s.sceneLabel}>Win the month. Earn the trophy.</Text>

      <View style={{ width: W * 0.82, gap: 10 }}>
        {rows.map((r, i) => (
          <Animated.View key={i} style={[s.leaderRow, { opacity: anims[i], borderColor: i === 0 ? C.gold : "#222" }]}>
            <Text style={[s.leaderRank, { color: r.color }]}>{r.rank}</Text>
            <Text style={s.leaderName}>{r.name}</Text>
            <Text style={[s.leaderPts, { color: r.color }]}>{r.pts} pts</Text>
          </Animated.View>
        ))}
      </View>

      <Animated.View style={{ transform: [{ scale: trophyScale }], marginTop: 20 }}>
        <View style={s.trophyBox}>
          <Text style={{ fontSize: 32 }}>🏆</Text>
          <Text style={s.trophyText}>District Champions</Text>
          <Text style={[s.trophyText, { color: C.dim, fontSize: 12, marginTop: 2 }]}>Season resets 1st of every month</Text>
        </View>
      </Animated.View>
    </View>
  );
}

// ── Scene 9: CTA ──────────────────────────────────────────────────────────────
function SceneCta() {
  const logoOp  = useRef(new Animated.Value(0)).current;
  const line1Op = useRef(new Animated.Value(0)).current;
  const line2Op = useRef(new Animated.Value(0)).current;
  const dotPulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.timing(logoOp,  { toValue: 1, duration: 600, useNativeDriver: true }),
      Animated.timing(line1Op, { toValue: 1, duration: 500, useNativeDriver: true }),
      Animated.timing(line2Op, { toValue: 1, duration: 500, useNativeDriver: true }),
    ]).start();
  }, []);

  useLoop((go) => go(Animated.sequence([
    Animated.timing(dotPulse, { toValue: 1.6, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    Animated.timing(dotPulse, { toValue: 1.0, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
  ])));

  return (
    <View style={[s.scene, { gap: 16 }]}>
      {[[-100,-140],[120,-90],[-130,60],[100,110],[-60,180],[80,-160],[0,150]].map(([x,y],i) => (
        <Animated.View key={i} style={{
          position: "absolute",
          left: CX + x - 8, top: H/2 + y - 8,
          transform: [{ scale: dotPulse.interpolate({ inputRange: [1,1.6], outputRange: [1, 1 + i*0.08] }) }],
          opacity: 0.2 + (i % 3) * 0.1,
        }}>
          <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: [C.green,C.blue,C.orange,C.red][i%4] }} />
        </Animated.View>
      ))}

      <Animated.Text style={[s.logo, { opacity: logoOp }]}>TERRA</Animated.Text>
      <Animated.Text style={[s.ctaLine1, { opacity: line1Op }]}>
        Your neighborhood is the board.
      </Animated.Text>
      <Animated.Text style={[s.ctaLine2, { opacity: line2Op }]}>
        Everybody wants to win.
      </Animated.Text>
    </View>
  );
}

// ── Scene registry ────────────────────────────────────────────────────────────
const SCENES = [
  SceneIntro, SceneMap, SceneCapture, SceneEarn,
  SceneAttack, SceneFortify, SceneCorridor, SceneTeam,
  SceneSeason, SceneCta,
];

const SCENE_TITLES = [
  "", "The Map", "Capture", "Earn", "Attack", "Fortify", "Corridor", "Team", "Season", "",
];

// ── Progress bar ──────────────────────────────────────────────────────────────
function ProgressBar({ scene, total }: { scene: number; total: number }) {
  return (
    <View style={pb.row}>
      {Array.from({ length: total }).map((_, i) => (
        <View key={i} style={[pb.seg, i < scene && pb.done, i === scene && pb.active]} />
      ))}
    </View>
  );
}
const pb = StyleSheet.create({
  row:    { flexDirection: "row", gap: 3, paddingHorizontal: 20, paddingTop: 12 },
  seg:    { flex: 1, height: 2.5, borderRadius: 2, backgroundColor: Theme.BORDER_LIGHT },
  done:   { backgroundColor: C.green },
  active: { backgroundColor: C.white },
});

// ── Main screen ───────────────────────────────────────────────────────────────
export default function ExplainerScreen() {
  const [scene, setScene]     = useState(0);
  const [done, setDone]       = useState(false);
  const fadeAnim              = useRef(new Animated.Value(1)).current;
  const appActive             = useRef(true);

  // Pause auto-advance while app is backgrounded
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      appActive.current = state === "active";
    });
    return () => sub.remove();
  }, []);

  // Mark seen immediately — killing the app mid-explainer must never force a
  // full replay on next launch (the #1 first-run frustration).
  useEffect(() => {
    AsyncStorage.setItem(EXPLAINER_SEEN_KEY, "1").catch(() => {});
  }, []);

  const skip = useCallback(() => {
    AsyncStorage.setItem(EXPLAINER_SEEN_KEY, "1").catch(() => {});
    router.back();
  }, []);

  const advance = useCallback(() => {
    Animated.timing(fadeAnim, { toValue: 0, duration: FADE_MS, useNativeDriver: true }).start(() => {
      setScene((prev) => {
        const next = prev + 1;
        if (next >= SCENES.length) { setDone(true); return prev; }
        return next;
      });
      Animated.timing(fadeAnim, { toValue: 1, duration: FADE_MS, useNativeDriver: true }).start();
    });
  }, []);

  const restart = useCallback(() => {
    setDone(false);
    setScene(0);
    fadeAnim.setValue(1);
  }, []);

  // Auto-advance
  useEffect(() => {
    if (done) return;
    const t = setTimeout(() => {
      if (!appActive.current) return;
      advance();
    }, DURATIONS[scene]);
    return () => clearTimeout(t);
  }, [scene, done]);

  // Mark explainer seen as soon as the last scene completes so that killing
  // the app before pressing "Back to Game" still prevents a re-show.
  useEffect(() => {
    if (done) {
      AsyncStorage.setItem(EXPLAINER_SEEN_KEY, "1");
    }
  }, [done]);

  const SceneComponent = SCENES[scene];

  if (done) {
    return (
      <View style={[s.root, { justifyContent: "center", alignItems: "center", gap: 16 }]}>
        <Text style={s.logo}>TERRA</Text>
        <Text style={[s.tagline, { marginTop: 0 }]}>That's the game.</Text>
        <Pressable style={s.backBtn} onPress={() => { AsyncStorage.setItem(EXPLAINER_SEEN_KEY, "1"); router.back(); }}>
          <Text style={s.backBtnText}>Back to Game</Text>
        </Pressable>
        <Pressable onPress={restart}>
          <Text style={s.watchAgainText}>▶  Watch again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={s.root}>
      <ProgressBar scene={scene} total={SCENES.length} />

      {/* Scene title badge */}
      {SCENE_TITLES[scene] ? (
        <View style={s.badge}>
          <Text style={s.badgeText}>{SCENE_TITLES[scene].toUpperCase()}</Text>
        </View>
      ) : <View style={{ height: 28 }} />}

      <Animated.View style={{ flex: 1, opacity: fadeAnim }}>
        <SceneComponent />
      </Animated.View>

      {/* Tap anywhere to skip ahead */}
      <Pressable style={StyleSheet.absoluteFill} onPress={advance} />

      {/* Visible skip — rendered after the full-screen Pressable so it wins the touch */}
      <Pressable
        style={s.skipBtn}
        onPress={skip}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel="Skip intro"
      >
        <Text style={s.skipBtnText}>Skip ✕</Text>
      </Pressable>

      {/* Scene counter */}
      <Text style={s.counter}>{scene + 1} / {SCENES.length}</Text>
    </View>
  );
}

// ── Shared styles ─────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  scene: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingHorizontal: 24,
  },
  logo: {
    color: C.green,
    fontSize: 56,
    fontWeight: "900",
    letterSpacing: 8,
  },
  tagline: {
    color: C.dim,
    fontSize: 18,
    letterSpacing: 2,
    marginTop: 8,
  },
  sceneLabel: {
    color: C.white,
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
    letterSpacing: 0.3,
  },
  sceneSub: {
    color: Theme.TEXT_TERTIARY,
    fontSize: 14,
    textAlign: "center",
  },
  badge: {
    alignSelf: "center",
    marginTop: 6,
    marginBottom: 0,
    backgroundColor: Theme.BG_ELEVATED,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Theme.BORDER,
    height: 28,
    justifyContent: "center",
  },
  badgeText: {
    color: C.green,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2,
  },
  counter: {
    color: Theme.BORDER_LIGHT,
    fontSize: 11,
    textAlign: "center",
    paddingBottom: 14,
  },
  skipBtn: {
    position: "absolute",
    top: 34,
    right: 16,
    backgroundColor: "rgba(0,0,0,0.55)",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: Theme.BORDER_LIGHT,
  },
  skipBtnText: {
    color: "#CCCCCC",
    fontSize: 13,
    fontWeight: "600",
  },
  statBox: {
    backgroundColor: C.panel,
    borderRadius: 16,
    paddingHorizontal: 32,
    paddingVertical: 16,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#222",
  },
  bigNumber: {
    color: C.green,
    fontSize: 52,
    fontWeight: "900",
  },
  statLabel: {
    color: C.dim,
    fontSize: 13,
    marginTop: 4,
  },
  warningBox: {
    backgroundColor: "#2A0A0A",
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#4A1A1A",
  },
  warningText: {
    color: C.red,
    fontSize: 15,
    fontWeight: "700",
  },
  infoBox: {
    backgroundColor: C.panel,
    borderRadius: 14,
    paddingHorizontal: 24,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#222",
    gap: 4,
  },
  infoText: {
    color: C.white,
    fontSize: 15,
    fontWeight: "700",
  },
  infoSub: {
    color: C.dim,
    fontSize: 13,
  },
  multBadge: {
    backgroundColor: "#1A2A1A",
    borderWidth: 1.5,
    borderColor: C.green,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 14,
  },
  multText: {
    color: C.green,
    fontSize: 22,
    fontWeight: "900",
  },
  leaderRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.panel,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 1,
    gap: 12,
  },
  leaderRank: {
    fontSize: 15,
    fontWeight: "800",
    width: 30,
  },
  leaderName: {
    color: C.white,
    fontSize: 15,
    fontWeight: "600",
    flex: 1,
  },
  leaderPts: {
    fontSize: 14,
    fontWeight: "700",
  },
  trophyBox: {
    backgroundColor: "#1A1500",
    borderWidth: 1,
    borderColor: "#3A2A00",
    borderRadius: 16,
    paddingHorizontal: 28,
    paddingVertical: 14,
    alignItems: "center",
    gap: 4,
  },
  trophyText: {
    color: C.gold,
    fontSize: 15,
    fontWeight: "700",
  },
  ctaLine1: {
    color: C.dim,
    fontSize: 17,
    textAlign: "center",
    fontStyle: "italic",
  },
  ctaLine2: {
    color: C.white,
    fontSize: 17,
    textAlign: "center",
    fontWeight: "700",
    fontStyle: "italic",
  },
  restartBtn: {
    backgroundColor: C.green,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 40,
  },
  restartText: {
    color: "#000",
    fontSize: 16,
    fontWeight: "800",
  },
  backBtn: {
    backgroundColor: C.green,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 40,
  },
  backBtnText: {
    color: "#000",
    fontSize: 16,
    fontWeight: "800",
  },
  watchAgainText: {
    color: Theme.TEXT_SECONDARY,
    fontSize: 14,
    fontWeight: "600",
  },
});
