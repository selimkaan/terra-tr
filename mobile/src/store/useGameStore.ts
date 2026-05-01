/**
 * Central game state store using Zustand.
 * Holds: player, bases, location, squad presence, FTUE step.
 */
import { create } from "zustand";
import { Base, Player, Team } from "../services/api";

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

  // FTUE
  // TODO: ftueStep is not persisted to AsyncStorage — a mid-FTUE app restart resets to step 0.
  // This is acceptable for now because player.ftue_completed (from the server) guards re-entry
  // once the player finishes step 4. Only players who quit between steps 1-3 are affected.
  ftueStep: number;

  // Actions
  setPlayer: (p: Player | null) => void;
  setTeam: (t: Team | null) => void;
  setBases: (b: Base[]) => void;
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

  setFtueStep: (step) => set({ ftueStep: step }),
}));
