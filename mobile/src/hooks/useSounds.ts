/**
 * Sound effects hook.
 * Provides play functions for game events.
 * Uses vibration patterns as stand-ins until real audio files are added.
 * Silently no-ops if Vibration is unavailable.
 *
 * To add real audio later:
 *   1. Drop MP3s into mobile/assets/audio/ (capture.mp3, fortify.mp3, base-lost.mp3, level-up.mp3)
 *   2. Replace the Vibration calls below with Audio.Sound.createAsync from expo-av.
 */
import { useCallback, useEffect, useRef } from "react";

let ExpoAudio: any = null;
try {
  ExpoAudio = require("expo-av").Audio;
} catch {
  // expo-av not installed or not available in this environment
}

let RNVibration: any = null;
try {
  RNVibration = require("react-native").Vibration;
} catch {
  // react-native not available (unit test environment, etc.)
}

/**
 * Vibration patterns used as haptic stand-ins for each sound event.
 * Format: [delay, vibrateMs, pauseMs, vibrateMs, ...]
 * Replace or extend when real audio files land.
 */
const PATTERNS = {
  capture:  [0, 50, 30, 80],      // quick double-pulse — success
  fortify:  [0, 40, 20, 40],      // steady double-tap — defensive
  baseLost: [0, 200, 100, 200],   // two long buzzes — warning
  levelUp:  [0, 30, 20, 30, 20, 60], // triple-tap crescendo — celebration
} as const;

type SoundKey = keyof typeof PATTERNS;

export function useSounds() {
  const audioReady = useRef(false);

  useEffect(() => {
    if (!ExpoAudio) return;
    ExpoAudio.setAudioModeAsync({
      playsInSilentModeIOS: false,
      staysActiveInBackground: false,
    })
      .then(() => { audioReady.current = true; })
      .catch(() => {
        // Device may not support audio mode config — non-fatal
      });
  }, []);

  const playTone = useCallback((key: SoundKey) => {
    if (!RNVibration) return;
    try {
      RNVibration.vibrate(PATTERNS[key]);
    } catch {
      // Vibration not supported on this device/environment
    }
  }, []);

  return {
    playCapture:  useCallback(() => playTone("capture"),  [playTone]),
    playFortify:  useCallback(() => playTone("fortify"),  [playTone]),
    playBaseLost: useCallback(() => playTone("baseLost"), [playTone]),
    playLevelUp:  useCallback(() => playTone("levelUp"),  [playTone]),
  };
}
