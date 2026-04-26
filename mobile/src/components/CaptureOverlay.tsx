/**
 * Full-screen overlay shown during an active capture.
 * - Local 1s timer interpolates between 5s server heartbeats (smooth progress).
 * - Live moving/stopped indicator from accelerometer.
 * - Circular progress ring.
 * - Abandon with partial points.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet, Pressable, Alert } from "react-native";
import { useGameStore } from "../store/useGameStore";
import { captureApi } from "../services/api";

const RING_SIZE = 140;
const STROKE = 12;
const RADIUS = (RING_SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function CaptureOverlay() {
  const activeCapture = useGameStore((s) => s.activeCapture);
  const endCapture = useGameStore((s) => s.endCapture);
  const isMoving = useGameStore((s) => s.isMoving);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);

  const session = activeCapture!;

  // Local display seconds — ticks every second, syncs with server on heartbeat
  const [displaySecs, setDisplaySecs] = useState(session.cumulativeWalkSecs);
  const completingRef = useRef(false);

  // Sync display with server value on each heartbeat
  useEffect(() => {
    setDisplaySecs(session.cumulativeWalkSecs);
  }, [session.cumulativeWalkSecs]);

  // Local 1s tick so the bar moves smoothly between heartbeats
  useEffect(() => {
    if (session.status !== "active") return;
    const tick = setInterval(() => {
      setDisplaySecs((s) => Math.min(s + 1, session.targetWalkSecs));
    }, 1000);
    return () => clearInterval(tick);
  }, [session.status, session.targetWalkSecs]);

  // Auto-complete when target reached
  useEffect(() => {
    if (completingRef.current) return;
    if (displaySecs < session.targetWalkSecs) return;
    if (!userLat || !userLon) return;
    completingRef.current = true;
    (async () => {
      try {
        const res = await captureApi.complete(session.sessionId, userLat, userLon);
        endCapture();
        Alert.alert(
          "Base Captured!",
          `+${res.points_awarded} pts${res.was_stronghold ? "\nStronghold bonus!" : ""}`,
          [{ text: "Nice!" }]
        );
      } catch (e: any) {
        Alert.alert("Capture failed", e.message);
        endCapture();
      }
    })();
  }, [displaySecs]);

  const handleAbandon = useCallback(() => {
    Alert.alert("Abandon capture?", "You'll keep any partial points earned.", [
      { text: "Keep going", style: "cancel" },
      {
        text: "Abandon",
        style: "destructive",
        onPress: async () => {
          try {
            const res = await captureApi.abandon(session.sessionId);
            endCapture();
            if (res.partial_points > 0) {
              Alert.alert("Capture abandoned", `+${res.partial_points} partial pts`);
            }
          } catch {
            endCapture();
          }
        },
      },
    ]);
  }, [session.sessionId]);

  const progress = Math.min(displaySecs / session.targetWalkSecs, 1);
  const secsLeft = Math.max(0, session.targetWalkSecs - displaySecs);
  const minsLeft = Math.floor(secsLeft / 60);
  const sLeft = secsLeft % 60;

  const outOfRange = session.status === "out_of_range";
  const ringColor = outOfRange ? "#FF6B6B" : progress >= 1 ? "#4CAF50" : "#2196F3";

  // Simulate arc with a series of thin Views (no SVG dependency)
  const filledDash = CIRCUMFERENCE * progress;
  const emptyDash = CIRCUMFERENCE * (1 - progress);

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <Text style={styles.title}>Capturing</Text>

        {/* Status row */}
        <View style={styles.statusRow}>
          <View style={[styles.motionDot, { backgroundColor: outOfRange ? "#FF6B6B" : isMoving ? "#4CAF50" : "#888" }]} />
          <Text style={[styles.statusText, outOfRange && styles.statusDanger]}>
            {outOfRange ? "Out of range — move back in" : isMoving ? "Walking detected" : "Stand still — timer paused"}
          </Text>
        </View>

        {/* Circular ring using border trick */}
        <View style={styles.ringWrap}>
          <View style={[styles.ringTrack, { borderColor: "#2A2A2A" }]} />
          <View
            style={[
              styles.ringProgress,
              {
                borderColor: ringColor,
                transform: [{ rotate: `${progress * 360 - 90}deg` }],
                opacity: progress > 0 ? 1 : 0,
              },
            ]}
          />
          <View style={styles.ringInner}>
            <Text style={[styles.timerText, { color: ringColor }]}>
              {minsLeft}:{String(sLeft).padStart(2, "0")}
            </Text>
            <Text style={styles.timerLabel}>{Math.round(progress * 100)}%</Text>
          </View>
        </View>

        {/* Progress bar (secondary, under ring) */}
        <View style={styles.barTrack}>
          <View style={[styles.barFill, { width: `${progress * 100}%`, backgroundColor: ringColor }]} />
        </View>

        <Pressable style={styles.abandonBtn} onPress={handleAbandon}>
          <Text style={styles.abandonText}>Abandon</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.87)",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: 48,
  },
  card: {
    width: "90%",
    backgroundColor: "#141414",
    borderRadius: 24,
    padding: 28,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#222",
  },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "800", marginBottom: 14 },

  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 24,
  },
  motionDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: "#AAAAAA", fontSize: 14 },
  statusDanger: { color: "#FF6B6B" },

  // Ring — uses overlapping bordered Views as a visual hack
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 20,
  },
  ringTrack: {
    position: "absolute",
    width: RING_SIZE,
    height: RING_SIZE,
    borderRadius: RING_SIZE / 2,
    borderWidth: STROKE,
  },
  ringProgress: {
    position: "absolute",
    width: RING_SIZE,
    height: RING_SIZE,
    borderRadius: RING_SIZE / 2,
    borderWidth: STROKE,
    borderBottomColor: "transparent",
    borderLeftColor: "transparent",
  },
  ringInner: { alignItems: "center" },
  timerText: { fontSize: 32, fontWeight: "800" },
  timerLabel: { color: "#666", fontSize: 12, marginTop: 2 },

  barTrack: {
    width: "100%",
    height: 4,
    backgroundColor: "#222",
    borderRadius: 2,
    overflow: "hidden",
    marginBottom: 24,
  },
  barFill: { height: "100%", borderRadius: 2 },

  abandonBtn: {
    borderWidth: 1,
    borderColor: "#444",
    borderRadius: 10,
    paddingHorizontal: 28,
    paddingVertical: 10,
  },
  abandonText: { color: "#666", fontSize: 14 },
});
