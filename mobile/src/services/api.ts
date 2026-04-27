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
  savePushToken: (token: string) =>
    request<{ status: string }>("POST", "/v1/players/me/push-token", { token }),
  setColor: (color: string) =>
    request<Player>("POST", "/v1/players/me/color", { color }),
  search: (username: string) =>
    request<{ players: Player[] }>("GET", "/v1/players/search", undefined, { username }),
};

// ── Bases ────────────────────────────────────────────────────────────────────
export const basesApi = {
  list: (cityId: string, lat: number, lon: number, radiusM = 5000) =>
    request<{ bases: Base[] }>("GET", "/v1/bases", undefined, {
      city_id: cityId, lat, lon, radius_m: radiusM,
    }),
  rising: (cityId: string, lat: number, lon: number) =>
    request<{ bases: Base[] }>("GET", "/v1/bases/rising", undefined, {
      city_id: cityId, lat, lon,
    }),
  get: (baseId: string) => request<Base>("GET", `/v1/bases/${baseId}`),
};

// ── Capture ──────────────────────────────────────────────────────────────────
export const captureApi = {
  start: (baseId: string, lat: number, lon: number) =>
    request<CaptureResult>("POST", "/v1/capture/start", { base_id: baseId, lat, lon }),
  fortify: (baseId: string, lat: number, lon: number) =>
    request<FortifyResult>("POST", "/v1/capture/fortify", { base_id: baseId, lat, lon }),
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
  getJoinRequests: (teamId: string) =>
    request<{ requests: JoinRequest[] }>("GET", `/v1/teams/${teamId}/join-requests`),
  leave: (teamId: string) =>
    request<{ status: string }>("DELETE", `/v1/teams/${teamId}/leave`),
  lookupByCode: (code: string) =>
    request<{ id: string; name: string; color: string; member_count: number; city_id: string }>(
      "GET", `/v1/teams/code/${code.toUpperCase()}`
    ),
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
  color: string | null;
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
  captured_by: string | null;
  captured_by_username: string | null;
  captured_at: string | null;
  capture_bonus_pts: number;
  bonus_claimed_date: string | null;
  fortified_until: string | null;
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
  join_code?: string;
}

export interface TeamDetail extends Team {
  members: Player[];
}

export interface JoinRequest {
  id: string;
  player_id: string;
  username: string | null;
  created_at: string;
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
  pts_per_hour: number;
}

export interface LeaderboardPlayer {
  id: string;
  username: string;
  season_points: number;
  total_points: number;
  xp: number;
  team_id: string | null;
  team_name: string | null;
  team_color: string | null;
  bases_held: number;
  pts_per_hour: number;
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

export interface CaptureResult {
  outcome: "success";
  points_awarded: number;
  bonus_already_claimed: boolean;
  base_id: string;
}

export interface FortifyResult {
  outcome: "fortified";
  base_id: string;
  fortified_until: string;
  points_awarded: number;
}

export interface VisitCheckinResponse {
  eligible: boolean;
  reason?: string;
  dwell_required_secs?: number;
  points?: number;
}
