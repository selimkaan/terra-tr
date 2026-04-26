/**
 * Central game state store using Zustand.
 * Holds: player, bases, active capture session, squad presence.
 */
import { create } from "zustand";
import { Base, Player, Team, CaptureStartResponse } from "../services/api";

interface CaptureSession {
  sessionId: string;
  baseId: string;
  cumulativeWalkSecs: number;
  targetWalkSecs: number;
  status: "active" | "success" | "abandoned" | "out_of_range";
}

interface SquadMember {
  playerId: string;
  username: string;
  lat: number;
  lon: number;
  updatedAt: number;
}

interface GameState {
  // Auth / identity
  player: Player | null;
  team: Team | null;

  // Map
  bases: Base[];
  userLat: number | null;
  userLon: number | null;

  // Capture
  activeCapture: CaptureSession | null;
  isMoving: boolean;

  // Squad (real-time presence — never stored)
  squadPresence: Record<string, SquadMember>;

  // FTUE
  ftueStep: number;  // 0=not started, 1=tooltip, 2=walk-to-base, 3=capture, 4=done

  // Actions
  setPlayer: (p: Player | null) => void;
  setTeam: (t: Team | null) => void;
  setBases: (b: Base[]) => void;
  updateBase: (b: Base) => void;
  setUserLocation: (lat: number, lon: number) => void;
  startCapture: (session: CaptureStartResponse, baseId: string) => void;
  updateCaptureProgress: (cumulativeSecs: number, status: CaptureSession["status"]) => void;
  endCapture: () => void;
  setIsMoving: (v: boolean) => void;
  updateSquadMember: (member: SquadMember) => void;
  removeSquadMember: (playerId: string) => void;
  setFtueStep: (step: number) => void;
}

export const useGameStore = create<GameState>((set) => ({
  player: null,
  team: null,
  bases: [],
  userLat: null,
  userLon: null,
  activeCapture: null,
  isMoving: false,
  squadPresence: {},
  ftueStep: 0,

  setPlayer: (p) => set({ player: p }),
  setTeam: (t) => set({ team: t }),
  setBases: (b) => set({ bases: b }),
  updateBase: (updated) =>
    set((s) => ({ bases: s.bases.map((b) => (b.id === updated.id ? updated : b)) })),
  setUserLocation: (lat, lon) => set({ userLat: lat, userLon: lon }),

  startCapture: (session, baseId) =>
    set({
      activeCapture: {
        sessionId: session.session_id,
        baseId,
        cumulativeWalkSecs: 0,
        targetWalkSecs: session.target_walk_secs,
        status: "active",
      },
    }),

  updateCaptureProgress: (cumulativeSecs, status) =>
    set((s) => ({
      activeCapture: s.activeCapture
        ? { ...s.activeCapture, cumulativeWalkSecs: cumulativeSecs, status }
        : null,
    })),

  endCapture: () => set({ activeCapture: null, isMoving: false }),
  setIsMoving: (v) => set({ isMoving: v }),

  updateSquadMember: (member) =>
    set((s) => ({
      squadPresence: { ...s.squadPresence, [member.playerId]: member },
    })),

  removeSquadMember: (playerId) =>
    set((s) => {
      const { [playerId]: _, ...rest } = s.squadPresence;
      return { squadPresence: rest };
    }),

  setFtueStep: (step) => set({ ftueStep: step }),
}));
