/**
 * Full-screen overlay shown during an active capture.
 * - Displays walking progress (circular ring, seconds accumulated).
 * - Abandon button with confirmation.
 * - Auto-completes when 180s accumulated.
 */
import React, { useCallback, useEffect } from "react";
import { View, Text, StyleSheet, Pressable, Alert } from "react-native";
import { useGameStore } from "../store/useGameStore";
import { captureApi } from "../services/api";

export default function CaptureOverlay() {
  const activeCapture = useGameStore((s) => s.activeCapture);
  const endCapture = useGameStore((s) => s.endCapture);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);

  const session = activeCapture!;
  const progress = Math.min(session.cumulativeWalkSecs / session.targetWalkSecs, 1);
  const secsLeft = Math.max(0, session.targetWalkSecs - session.cumulativeWalkSecs);
  const minsLeft = Math.floor(secsLeft / 60);
  const sLeft = secsLeft % 60;

  // Auto-complete when ready
  useEffect(() => {
    if (session.cumulativeWalkSecs >= session.targetWalkSecs && userLat && userLon) {
      (async () => {
        try {
          const res = await captureApi.complete(session.sessionId, userLat, userLon);
          endCapture();
          Alert.alert(
            "Base Captured!",
            `+${res.points_awarded} pts${res.was_stronghold ? " (Stronghold bonus!)" : ""}`,
            [{ text: "Nice!" }]
          );
        } catch (e: any) {
          Alert.alert("Capture failed", e.message);
          endCapture();
        }
      })();
    }
  }, [session.cumulativeWalkSecs]);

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

  const statusText =
    session.status === "out_of_range"
      ? "⚠ Move back into range"
      : "Keep walking!";

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <Text style={styles.title}>Capturing</Text>
        <Text style={styles.status}>{statusText}</Text>

        {/* Progress ring (simplified; use react-native-svg in production) */}
        <View style={styles.ringContainer}>
          <View
            style={[
              styles.ringFill,
              {
                width: 120 * progress,
                backgroundColor: progress >= 1 ? "#4CAF50" : "#2196F3",
              },
            ]}
          />
          <Text style={styles.progressText}>
            {minsLeft}:{String(sLeft).padStart(2, "0")}
          </Text>
        </View>

        <Text style={styles.subtext}>
          {Math.round(progress * 100)}% complete
        </Text>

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
    backgroundColor: "rgba(0,0,0,0.85)",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: 48,
  },
  card: {
    width: "90%",
    backgroundColor: "#1A1A1A",
    borderRadius: 20,
    padding: 28,
    alignItems: "center",
  },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "800", marginBottom: 4 },
  status: { color: "#AAAAAA", fontSize: 15, marginBottom: 20 },
  ringContainer: {
    width: 120,
    height: 16,
    backgroundColor: "#333",
    borderRadius: 8,
    overflow: "hidden",
    marginBottom: 12,
    justifyContent: "center",
  },
  ringFill: {
    height: "100%",
    borderRadius: 8,
    position: "absolute",
    left: 0,
  },
  progressText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
    alignSelf: "center",
  },
  subtext: { color: "#888888", fontSize: 13, marginBottom: 24 },
  abandonBtn: {
    borderWidth: 1,
    borderColor: "#666",
    borderRadius: 10,
    paddingHorizontal: 24,
    paddingVertical: 10,
  },
  abandonText: { color: "#AAAAAA", fontSize: 15 },
});
