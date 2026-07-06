/**
 * Central game state store using Zustand.
 * Holds: player, bases, location, squad presence, FTUE step.
 */
import { create } from "zustand";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Base, Player, Team } from "../services/api";

const FTUE_STEP_KEY = "terra_ftue_step";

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
  gpsAccuracy: number | null;  // metres — null until first GPS fix
  heading: number | null;       // compass heading in degrees (0 = north) — null until first reading

  // Squad (real-time presence — never stored)
  squadPresence: Record<string, SquadMember>;

  // FTUE — persisted to AsyncStorage so mid-FTUE restart resumes correctly
  ftueStep: number;

  // Actions
  setPlayer: (p: Player | null) => void;
  setTeam: (t: Team | null) => void;
  setBases: (b: Base[]) => void;
  /** Merge freshly fetched bases into the session's base set.
   *  Fetched bases replace stale copies by id; bases discovered earlier this
   *  session but outside the current fetch radius are KEPT, so the map never
   *  wipes while moving or while a region is still generating. */
  mergeBases: (b: Base[]) => void;
  updateBase: (b: Base) => void;
  setUserLocation: (lat: number, lon: number, accuracy?: number) => void;
  setHeading: (heading: number) => void;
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
  gpsAccuracy: null,
  heading: null,
  squadPresence: {},
  ftueStep: 0,

  setPlayer: (p) => set({ player: p }),
  setTeam: (t) => set({ team: t }),
  setBases: (b) => set({ bases: b }),
  mergeBases: (fetched) =>
    set((s) => {
      if (fetched.length === 0) return s; // never wipe on a transient empty result
      const byId = new Map(s.bases.map((b) => [b.id, b]));
      for (const b of fetched) byId.set(b.id, b);
      return { bases: Array.from(byId.values()) };
    }),
  updateBase: (updated) =>
    set((s) => ({ bases: s.bases.map((b) => (b.id === updated.id ? updated : b)) })),
  setUserLocation: (lat, lon, accuracy) => set({ userLat: lat, userLon: lon, gpsAccuracy: accuracy ?? null }),
  setHeading: (heading) => set({ heading }),

  updateSquadMember: (member) =>
    set((s) => ({
      squadPresence: { ...s.squadPresence, [member.playerId]: member },
    })),

  removeSquadMember: (playerId) =>
    set((s) => {
      const { [playerId]: _, ...rest } = s.squadPresence;
      return { squadPresence: rest };
    }),

  setFtueStep: (step) => {
    set({ ftueStep: step });
    AsyncStorage.setItem(FTUE_STEP_KEY, String(step)).catch(() => {});
  },
}));

// Hydrate ftueStep from AsyncStorage on app start
AsyncStorage.getItem(FTUE_STEP_KEY).then((val) => {
  if (val != null) {
    const step = parseInt(val, 10);
    if (!isNaN(step)) useGameStore.setState({ ftueStep: step });
  }
}).catch(() => {});
