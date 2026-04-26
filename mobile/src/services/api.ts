import Constants from "expo-constants";
import { supabase } from "./supabase";

const BASE_URL = Constants.expoConfig?.extra?.apiUrl as string;

async function getAuthHeader(): Promise<Record<string, string>> {
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  params?: Record<string, string | number>
): Promise<T> {
  const headers = await getAuthHeader();
  const url = new URL(`${BASE_URL}${path}`);
  if (params) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  }

  const res = await fetch(url.toString(), {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const text = await res.text();
    console.log("[API]", method, path, "→", res.status, text);
    let err: any = {};
    try { err = JSON.parse(text); } catch {}
    throw new Error(err.detail || text || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Players ──────────────────────────────────────────────────────────────────
export const playersApi = {
  bootstrap: (cityId: string) =>
    request<{ player_id: string }>("POST", "/v1/players/bootstrap", { city_id: cityId }),
  register: (username: string, cityId: string) =>
    request<Player>("POST", "/v1/players/register", { username, city_id: cityId }),
  createAccount: (username: string) =>
    request<{ username: string; player_id: string }>("POST", "/v1/players/me/account", { username }),
  getMe: () => request<Player>("GET", "/v1/players/me"),
  getStats: (playerId: string) =>
    request<PlayerStats>("GET", `/v1/players/${playerId}/stats`),
  activatePremium: () =>
    request<Player>("POST", "/v1/players/me/premium"),
  search: (username: string) =>
    request<{ players: Player[] }>("GET", "/v1/players/search", undefined, { username }),
};

// ── Bases ────────────────────────────────────────────────────────────────────
export const basesApi = {
  list: (cityId: string, lat: number, lon: number, radiusM = 5000) =>
    request<{ bases: Base[] }>("GET", "/v1/bases", undefined, {
      city_id: cityId, lat, lon, radius_m: radiusM,
    }),
  get: (baseId: string) => request<Base>("GET", `/v1/bases/${baseId}`),
};

// ── Capture ──────────────────────────────────────────────────────────────────
export const captureApi = {
  start: (baseId: string, lat: number, lon: number) =>
    request<CaptureStartResponse>("POST", "/v1/capture/start", { base_id: baseId, lat, lon }),
  heartbeat: (sessionId: string, lat: number, lon: number, isMoving: boolean) =>
    request<HeartbeatResponse>("POST", "/v1/capture/heartbeat", {
      session_id: sessionId, lat, lon, is_moving: isMoving,
    }),
  complete: (sessionId: string, lat: number, lon: number) =>
    request<CaptureCompleteResponse>("POST", "/v1/capture/complete", {
      session_id: sessionId, lat, lon,
    }),
  abandon: (sessionId: string) =>
    request<{ outcome: string; partial_points: number }>("POST", "/v1/capture/abandon", undefined, {
      session_id: sessionId,
    }),
};

// ── Teams ────────────────────────────────────────────────────────────────────
export const teamsApi = {
  create: (name: string, color: string, cityId: string, lat: number, lon: number) =>
    request<Team>("POST", "/v1/teams", { name, color, city_id: cityId, lat, lon }),
  get: (teamId: string) => request<TeamDetail>("GET", `/v1/teams/${teamId}`),
  requestJoin: (teamId: string, lat: number, lon: number) =>
    request<{ request_id: string; status: string }>("POST", `/v1/teams/${teamId}/join`, { team_id: teamId, lat, lon }),
  approveJoin: (teamId: string, requestId: string) =>
    request<{ status: string }>("POST", `/v1/teams/${teamId}/approve/${requestId}`),
  leave: (teamId: string) =>
    request<{ status: string }>("DELETE", `/v1/teams/${teamId}/leave`),
};

// ── Chat ─────────────────────────────────────────────────────────────────────
export const chatApi = {
  getMessages: (teamId: string) =>
    request<{ messages: ChatMessage[] }>("GET", `/v1/chat/${teamId}`),
  send: (teamId: string, body: string) =>
    request<ChatMessage>("POST", `/v1/chat/${teamId}`, { body }),
};

// ── Leaderboard ──────────────────────────────────────────────────────────────
export const leaderboardApi = {
  teams: (cityId: string, lat: number, lon: number) =>
    request<{ teams: LeaderboardTeam[] }>("GET", "/v1/leaderboard/teams", undefined, {
      city_id: cityId, lat, lon,
    }),
  players: (cityId: string, lat: number, lon: number) =>
    request<{ players: LeaderboardPlayer[] }>("GET", "/v1/leaderboard/players", undefined, {
      city_id: cityId, lat, lon,
    }),
};

// ── Visit ────────────────────────────────────────────────────────────────────
export const visitApi = {
  checkin: (baseId: string, lat: number, lon: number) =>
    request<VisitCheckinResponse>("POST", "/v1/visit/checkin", { base_id: baseId, lat, lon }),
  claim: (baseId: string, lat: number, lon: number) =>
    request<{ points_awarded: number }>("POST", "/v1/visit/claim", { base_id: baseId, lat, lon }),
};

// ── Friends ──────────────────────────────────────────────────────────────────
export const friendsApi = {
  send: (username: string) =>
    request<{ request_id: string }>("POST", "/v1/friends/request", { addressee_username: username }),
  accept: (requestId: string) =>
    request<{ status: string }>("POST", `/v1/friends/${requestId}/accept`),
  list: () => request<{ friends: Friend[] }>("GET", "/v1/friends"),
};

// ── Types ────────────────────────────────────────────────────────────────────
export interface Player {
  id: string;
  username: string | null;
  city_id: string;
  team_id: string | null;
  xp: number;
  total_points: number;
  season_points: number;
  capture_tokens: number;
  ftue_completed: boolean;
  is_premium: boolean;
}

export interface PlayerStats extends Player {
  all_time_captures: number;
  distance_walked_m: number;
  trophies: Trophy[];
}

export interface Base {
  id: string;
  name: string;
  type: "park" | "garden" | "pedestrian";
  city_id: string;
  lat: number;
  lon: number;
  team_id: string | null;
  team_name: string | null;
  team_color: string | null;
  is_stronghold: boolean;
  consecutive_days: number;
  lock_expires_at: string | null;
}

export interface Team {
  id: string;
  city_id: string;
  name: string;
  color: string;
  captain_id: string;
  total_points: number;
  season_points: number;
  member_count: number;
}

export interface TeamDetail extends Team {
  members: Player[];
}

export interface ChatMessage {
  id: string;
  team_id: string;
  player_id: string | null;
  type: "text" | "system";
  body: string;
  created_at: string;
  players?: { username: string };
}

export interface LeaderboardTeam extends Team {
  per_capita_points: number;
  bases_held: number;
}

export interface LeaderboardPlayer {
  id: string;
  username: string;
  season_points: number;
  total_points: number;
  xp: number;
  team_name: string | null;
  team_color: string | null;
}

export interface Trophy {
  id: string;
  type: "district_champions" | "most_efficient";
  awarded_at: string;
}

export interface Friend {
  id: string;
  status: string;
  requester: { id: string; username: string };
  addressee: { id: string; username: string };
}

export interface CaptureStartResponse {
  completed: boolean;
  // instant mode — these are present when completed=true
  outcome?: string;
  points_awarded?: number;
  was_stronghold?: boolean;
  base_id?: string;
  // normal mode — these are present when completed=false
  session_id?: string;
  target_walk_secs?: number;
  message?: string;
}

export interface HeartbeatResponse {
  status: "active" | "out_of_range";
  cumulative_walk_secs: number;
  target_walk_secs: number;
  ready_to_complete: boolean;
}

export interface CaptureCompleteResponse {
  outcome: "success";
  points_awarded: number;
  was_stronghold: boolean;
  base_id: string;
}

export interface VisitCheckinResponse {
  eligible: boolean;
  reason?: string;
  dwell_required_secs?: number;
  points?: number;
}
