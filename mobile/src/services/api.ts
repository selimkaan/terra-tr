import Constants from "expo-constants";
import { supabase } from "./supabase";

const BASE_URL = Constants.expoConfig?.extra?.apiUrl as string;

// Cache the auth header for 30s to avoid N×getSession() calls per batch.
let _authCache: { headers: Record<string, string>; at: number } | null = null;
const AUTH_CACHE_TTL = 30_000;

async function getAuthHeader(): Promise<Record<string, string>> {
  const now = Date.now();
  if (_authCache && now - _authCache.at < AUTH_CACHE_TTL) return _authCache.headers;
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  _authCache = { headers, at: now };
  return headers;
}

export function clearAuthCache() { _authCache = null; }

const REQUEST_TIMEOUT_MS = 10_000; // 10s — outdoor GPS use means slow/flaky connections
const MAX_RETRIES = 1;            // retry once on network errors (not on 4xx/5xx)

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

  let lastError: Error | null = null;
  const isIdempotent = method === "GET";
  const attempts = isIdempotent ? MAX_RETRIES + 1 : 1;

  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(url.toString(), {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const text = await res.text();
        if (__DEV__) console.log("[API]", method, path, "→", res.status, text);
        // Clear stale auth cache on 401 so next request gets a fresh token
        if (res.status === 401) clearAuthCache();
        let err: any = {};
        try { err = JSON.parse(text); } catch {}
        throw new Error(err.detail || text || `HTTP ${res.status}`);
      }
      return res.json();
    } catch (e: any) {
      clearTimeout(timer);
      lastError = e;
      // Only retry on network/timeout errors for idempotent requests
      const isNetworkError = e.name === "AbortError" || e.name === "TypeError";
      if (!isIdempotent || !isNetworkError || attempt >= attempts - 1) throw e;
      // Brief backoff before retry
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastError!;
}

// ── Players ──────────────────────────────────────────────────────────────────
export const playersApi = {
  nearestCity: (lat: number, lon: number) =>
    request<{ city_id: string; name: string }>("GET", "/v1/players/nearest-city", undefined, { lat, lon }),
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
  changeUsername: (username: string) =>
    request<{ username: string }>("POST", "/v1/players/me/username", { username }),
  updateCity: (cityId: string) =>
    request<{ city_id: string }>("POST", "/v1/players/me/city", { city_id: cityId }),
  deleteAccount: () =>
    request<{ status: string }>("DELETE", "/v1/players/me"),
  search: (username: string) =>
    request<{ players: Player[] }>("GET", "/v1/players/search", undefined, { username }),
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
  create: (name: string, color: string, cityId: string) =>
    request<Team>("POST", "/v1/teams", { name, color, city_id: cityId }),
  get: (teamId: string) => request<TeamDetail>("GET", `/v1/teams/${teamId}`),
  requestJoin: (teamId: string, lat: number, lon: number) =>
    request<{ request_id: string; status: string }>("POST", `/v1/teams/${teamId}/join`, { team_id: teamId, lat, lon }),
  approveJoin: (teamId: string, requestId: string) =>
    request<{ status: string }>("POST", `/v1/teams/${teamId}/approve/${requestId}`),
  denyJoin: (teamId: string, requestId: string) =>
    request<{ status: string }>("POST", `/v1/teams/${teamId}/deny/${requestId}`),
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
export type LeaderboardScope = "district" | "city" | "global";
export type LegacyScope = "city" | "global";

export const leaderboardApi = {
  teams: (cityId: string, lat: number, lon: number, scope: LeaderboardScope = "district") =>
    request<{ teams: LeaderboardTeam[] }>("GET", "/v1/leaderboard/teams", undefined, {
      city_id: cityId, lat, lon, scope,
    }),
  players: (cityId: string, lat: number, lon: number, scope: LeaderboardScope = "district") =>
    request<{ players: LeaderboardPlayer[] }>("GET", "/v1/leaderboard/players", undefined, {
      city_id: cityId, lat, lon, scope,
    }),
  legacyTeams: (scope: LegacyScope = "global", cityId?: string) =>
    request<{ teams: LegacyTeam[] }>("GET", "/v1/leaderboard/legacy/teams", undefined, {
      scope, ...(cityId ? { city_id: cityId } : {}),
    }),
  legacyPlayers: (scope: LegacyScope = "global", cityId?: string) =>
    request<{ players: LegacyPlayer[] }>("GET", "/v1/leaderboard/legacy/players", undefined, {
      scope, ...(cityId ? { city_id: cityId } : {}),
    }),
};

// ── Visit ────────────────────────────────────────────────────────────────────
export const visitApi = {
  claim: (baseId: string, lat: number, lon: number) =>
    request<{ points_awarded: number }>("POST", "/v1/visit/claim", { base_id: baseId, lat, lon }),
};

// ── Friends ──────────────────────────────────────────────────────────────────
export const friendsApi = {
  send: (username: string) =>
    request<{ request_id: string }>("POST", "/v1/friends/request", { addressee_username: username }),
  accept: (requestId: string) =>
    request<{ status: string }>("POST", `/v1/friends/${requestId}/accept`),
  decline: (requestId: string) =>
    request<{ status: string }>("POST", `/v1/friends/${requestId}/decline`),
  list: () => request<{ friends: Friend[]; incoming: Friend[]; outgoing: Friend[] }>("GET", "/v1/friends"),
};

// ── Base history / special bases ─────────────────────────────────────────────
export const basesApi = {
  list: (cityId: string | null, lat: number, lon: number, radiusM = 5000) =>
    request<{ bases: Base[]; generating?: boolean }>("GET", "/v1/bases", undefined, {
      lat, lon, radius_m: radiusM, ...(cityId ? { city_id: cityId } : {}),
    }),
  rising: (cityId: string | null, lat: number, lon: number) =>
    request<{ bases: Base[] }>("GET", "/v1/bases/rising", undefined, {
      lat, lon, ...(cityId ? { city_id: cityId } : {}),
    }),
  owned: () =>
    request<{ bases: any[] }>("GET", "/v1/bases/owned"),
  get: (baseId: string) => request<Base>("GET", `/v1/bases/${baseId}`),
  history: (baseId: string) =>
    request<{ history: BaseHistoryEntry[] }>("GET", `/v1/bases/${baseId}/history`),
  lucky: (cityId: string) =>
    request<{ lucky_base: LuckyBase | null }>("GET", "/v1/bases/lucky", undefined, { city_id: cityId }),
  koth: (cityId: string) =>
    request<{ bases: KothBase[] }>("GET", "/v1/bases/koth", undefined, { city_id: cityId }),
  setName: (baseId: string, customName: string) =>
    request<{ status: string }>("POST", `/v1/bases/${baseId}/name`, { custom_name: customName }),
  flag: (baseId: string, reason: string, comment?: string) =>
    request<{ status: string; flag_count: number }>("POST", `/v1/bases/${baseId}/flag`, { reason, comment }),
};

// ── Notifications ─────────────────────────────────────────────────────────────
export const notificationsApi = {
  list: (limit = 50) =>
    request<{ notifications: Notification[] }>("GET", "/v1/notifications", undefined, { limit }),
  unreadCount: () =>
    request<{ count: number }>("GET", "/v1/notifications/unread-count"),
  markRead: (id: string) =>
    request<{ status: string }>("POST", `/v1/notifications/${id}/read`),
  markAllRead: () =>
    request<{ status: string }>("POST", "/v1/notifications/read-all"),
};

// ── Titles ────────────────────────────────────────────────────────────────────
export const titlesApi = {
  available: () =>
    request<{ titles: TitleInfo[]; current_title: string | null }>("GET", "/v1/titles/available"),
  equip: (title: string) =>
    request<{ status: string; title: string }>("POST", "/v1/titles/equip", { title }),
};

// ── Awards ────────────────────────────────────────────────────────────────────
export const awardsApi = {
  current: () =>
    request<{ awards: SeasonAward[]; season_id: string }>("GET", "/v1/awards"),
  history: () =>
    request<{ awards: SeasonAward[] }>("GET", "/v1/awards/history"),
};

// ── Battles ──────────────────────────────────────────────────────────────────
export const battlesApi = {
  /**
   * Create a battle.
   * Personal 1v1:  type="personal", invitedPlayerIds=[friendId]
   * Team 1v1:      type="team",     invitedTeamIds=[friendTeamId]
   * Team League:   type="team",     invitedTeamIds=[teamA, teamB, ...]  (2–3 extra teams)
   */
  create: (
    type: "personal" | "team",
    invitedPlayerIds: string[] = [],
    invitedTeamIds: string[] = [],
  ) =>
    request<{ battle_id: string; status: string }>("POST", "/v1/battles", {
      type,
      invited_player_ids: invitedPlayerIds,
      invited_team_ids:   invitedTeamIds,
    }),
  /** Accept or decline a pending battle (unified endpoint). */
  respond: (battleId: string, accept: boolean) =>
    request<{ status: string }>("POST", `/v1/battles/${battleId}/respond`, { accept }),
  /** Backward-compat alias for respond(true). */
  approve: (battleId: string) =>
    request<{ status: string }>("POST", `/v1/battles/${battleId}/approve`),
  /** Backward-compat alias for respond(false). */
  decline: (battleId: string) =>
    request<{ status: string }>("POST", `/v1/battles/${battleId}/decline`),
  list: () => request<{ battles: Battle[] }>("GET", "/v1/battles"),
};

// ── Stickers ─────────────────────────────────────────────────────────────────
export const stickersApi = {
  list: () =>
    request<{ stickers: Sticker[]; earned_count: number }>("GET", "/v1/stickers"),
  check: () =>
    request<{ new_stickers: Sticker[] }>("POST", "/v1/stickers/check"),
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
  battle_wins: number;
  battle_losses: number;
  /** Consecutive active days (any capture/fortify/visit). 0 until migration 067. */
  daily_streak?: number;
}

export interface PlayerStats extends Player {
  all_time_captures: number;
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
  is_ghost: boolean;
  is_lucky: boolean;
  is_koth: boolean;
  has_bounty: boolean;
  bounty_bonus: number;
  custom_name: string | null;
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
  trophy_count: number;
  own_team?: boolean; // true when appended outside top-N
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
  trophy_count: number;
  own_player?: boolean; // true when appended outside top-N
}

export interface LegacyTeam {
  id: string;
  name: string;
  color: string;
  city_id: string;
  member_count: number;
  trophy_count: number;
}

export interface LegacyPlayer {
  id: string;
  username: string;
  city_id: string;
  team_id: string | null;
  team_name: string | null;
  team_color: string | null;
  trophy_count: number;
  own_player?: boolean;
}

export interface Trophy {
  id: string;
  type: "district_champions" | "global_champions" | "most_efficient";
  awarded_at: string;
}

export interface FriendPlayer {
  id: string;
  username: string;
  team_id: string | null;
  color: string | null;
  team_name: string | null;
  team_color: string | null;
  team_captain_id: string | null;
}

export interface Friend {
  id: string;
  status: string;
  requester: FriendPlayer;
  addressee: FriendPlayer;
}

/** One participant slot in a battle (player for personal, team for team battles). */
export interface BattleParticipant {
  id: string;
  battle_id: string;
  player_id: string | null;
  team_id: string | null;
  is_initiator: boolean;
  status: "pending" | "accepted" | "declined";
  responded_at: string | null;
  // Enriched by backend:
  name: string;           // username or team name
  color: string | null;   // player color or team color
  pts: number;            // current season_points
  captain_id?: string;    // only present for team participants
}

export interface Battle {
  id: string;
  created_at: string;
  type: "personal" | "team";
  status: "pending" | "active" | "completed" | "declined";
  winner_participant_id: string | null;
  season_year: number;
  season_month: number;
  participants: BattleParticipant[];
  /** True when this player has a pending approval row. */
  needs_my_approval: boolean;
  /** ID of this player's own participant row. */
  my_participant_id: string | null;
}

export interface CaptureResult {
  outcome: "success";
  points_awarded: number;
  bonus_already_claimed: boolean;
  base_id: string;
  daily_bonus?: number;
  is_lucky?: boolean;
  is_koth?: boolean;
  bounty_bonus?: number;
  is_ghost?: boolean;
  multiplier?: number;
}

export interface FortifyResult {
  outcome: "fortified";
  base_id: string;
  fortified_until: string;
  points_awarded: number;
}

export interface BaseHistoryEntry {
  id: string;
  base_id: string;
  player_id: string | null;
  team_id: string | null;
  action: "captured" | "fortified" | "lost" | "neutralized";
  points: number;
  created_at: string;
  players?: { username: string };
}

export interface LuckyBase {
  id: string;
  city_id: string;
  base_id: string;
  active_date: string;
  multiplier: number;
  claimed_by: string | null;
}

export interface KothBase {
  id: string;
  base_id: string;
  base_name: string;
  multiplier: number;
}

export interface Notification {
  id: string;
  player_id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  read: boolean;
  created_at: string;
}

export interface TitleInfo {
  title: string;
  earned: boolean;
  progress: number;
  current: number;
  required: number;
}

export interface Sticker {
  id: string;
  name: string;
  tier: "bronze" | "silver" | "gold" | "emerald" | "prismatic";
  category: string;
  required: number;
  earned: boolean;
  earned_at: string | null;
}

export interface SeasonAward {
  id: string;
  season_id: string;
  city_id: string;
  category: string;
  player_id: string | null;
  team_id: string | null;
  value: number;
  created_at: string;
  players?: { username: string; color: string | null };
  teams?: { name: string; color: string };
}

