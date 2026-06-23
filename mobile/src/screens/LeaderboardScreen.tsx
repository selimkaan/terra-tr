import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator, ScrollView, Alert, RefreshControl
} from "react-native";
import { router } from "expo-router";
import {
  leaderboardApi, battlesApi,
  LeaderboardTeam, LeaderboardPlayer,
  LegacyTeam, LegacyPlayer,
  LeaderboardScope, LegacyScope,
  Battle, BattleParticipant,
} from "../services/api";
import { useGameStore } from "../store/useGameStore";
import * as C from "../theme/colors";

type Tab = "teams" | "players" | "legacy" | "battles";

// Cache keyed by "teams:district:city-id", "teams:global", etc.
const _cache = new Map<string, { data: any[]; ts: number }>();
const CACHE_TTL = 60_000;
const STICKY_HEIGHT = 72;

// ── Reusable pieces ───────────────────────────────────────────────────────────

function TrophyBadge({ count }: { count: number }) {
  if (!count) return null;
  return (
    <View style={s.trophyPill}>
      <Text style={s.trophyPillText}>🏆×{count}</Text>
    </View>
  );
}

function StickyGap() {
  return (
    <View style={s.stickyGap}>
      <View style={s.stickyGapLine} />
      <Text style={s.stickyGapDots}>· · ·</Text>
      <View style={s.stickyGapLine} />
    </View>
  );
}

function ScopePicker<T extends string>({
  options, value, onChange,
}: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.scopeRow}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          style={[s.scopePill, value === o.value && s.scopePillActive]}
          onPress={() => onChange(o.value)}
        >
          <Text style={[s.scopeText, value === o.value && s.scopeTextActive]}>
            {o.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

// ── Battles tab component ────────────────────────────────────────────────────

const MEDAL = ["🥇", "🥈", "🥉"];

function BattleCard({
  battle,
  playerId,
  onRespond,
  actionLoading,
}: {
  battle: Battle;
  playerId: string;
  onRespond: (id: string, accept: boolean) => void;
  actionLoading: string | null;
}) {
  const { participants, status, type, winner_participant_id, needs_my_approval } = battle;

  // Sort participants: for active/completed show by pts desc; pending show initiator first
  const sorted = [...participants].sort((a, b) => {
    if (status === "pending") return a.is_initiator ? -1 : 1;
    return b.pts - a.pts;
  });

  const typeLabel =
    type === "personal"
      ? participants.length > 2 ? `${participants.length}-Way Personal` : "Personal 1v1"
      : participants.length > 2 ? `${participants.length}-Team League` : "Team 1v1";

  const myPart = participants.find(
    (p) => p.player_id === playerId || p.captain_id === playerId,
  );

  const didWin =
    status === "completed" &&
    winner_participant_id != null &&
    myPart?.id === winner_participant_id;

  const didLose =
    status === "completed" &&
    winner_participant_id != null &&
    myPart != null &&
    myPart.id !== winner_participant_id &&
    myPart.status === "accepted";

  const statusColor =
    status === "active"    ? C.BRAND_GREEN :
    status === "pending"   ? C.TEXT_SECONDARY :
    status === "declined"  ? C.BORDER :
    didWin  ? C.GOLD :
    didLose ? C.RED : C.TEXT_SECONDARY;

  const statusLabel =
    status === "active"   ? "Active" :
    status === "pending"  ? "Pending" :
    status === "declined" ? "Declined" :
    didWin  ? "Won" :
    didLose ? "Lost" : "Completed";

  const pendingCount = participants.filter((p) => p.status === "pending").length;
  const isLoading = actionLoading === battle.id;

  return (
    <View style={s.battleCard}>
      {/* Header */}
      <View style={s.battleHeader}>
        <Text style={s.battleTypePill}>{typeLabel}</Text>
        <Text style={[s.battleStatus, { color: statusColor }]}>{statusLabel}</Text>
      </View>

      {/* Participant list — ranked by pts when active/completed */}
      {sorted.map((p, i) => {
        const isWinner  = status === "completed" && p.id === winner_participant_id;
        const isLeading = status === "active"    && i === 0 && sorted.length > 1;
        const isMe      = p.player_id === playerId || p.captain_id === playerId;
        const dotColor  = p.color ?? C.TEXT_TERTIARY;

        return (
          <View
            key={p.id}
            style={[
              s.battleParticipant,
              isLeading && s.battleParticipantLeading,
              isWinner  && s.battleParticipantWinner,
              isMe      && s.battleParticipantMe,
            ]}
          >
            <Text style={s.battleRank}>
              {status === "pending"
                ? (p.status === "accepted" ? "✓" : p.status === "declined" ? "✗" : "…")
                : (MEDAL[i] ?? `${i + 1}`)}
            </Text>
            <View style={[s.battleDot, { backgroundColor: dotColor }]} />
            <Text style={s.battlePartName} numberOfLines={1}>
              {p.name}{isMe ? " (you)" : ""}
            </Text>
            <View style={s.battlePartRight}>
              {status !== "pending" && (
                <>
                  <Text style={[s.battlePartPts, isWinner && { color: C.GOLD }]}>
                    {p.pts.toLocaleString()}
                  </Text>
                  <Text style={s.battlePartSub}>pts</Text>
                </>
              )}
              {status === "pending" && p.status === "pending" && !p.is_initiator && (
                <Text style={{ color: C.TEXT_SECONDARY, fontSize: 11 }}>awaiting</Text>
              )}
            </View>
          </View>
        );
      })}

      {/* Actions or waiting message */}
      {needs_my_approval && (
        <View style={s.battleActions}>
          <Pressable
            style={[s.battleDeclineBtn, isLoading && { opacity: 0.5 }]}
            onPress={() => onRespond(battle.id, false)}
            disabled={isLoading}
          >
            <Text style={s.battleDeclineTxt}>{isLoading ? "…" : "Decline"}</Text>
          </Pressable>
          <Pressable
            style={[s.battleApproveBtn, isLoading && { opacity: 0.5 }]}
            onPress={() => onRespond(battle.id, true)}
            disabled={isLoading}
          >
            <Text style={s.battleApproveTxt}>{isLoading ? "…" : "Accept"}</Text>
          </Pressable>
        </View>
      )}

      {status === "pending" && !needs_my_approval && pendingCount > 0 && (
        <Text style={s.battlePendingNote}>
          Waiting for {pendingCount} more acceptance{pendingCount > 1 ? "s" : ""}
        </Text>
      )}
    </View>
  );
}

function BattlesTab({
  battles,
  loading,
  playerId,
  onRespond,
  actionLoading,
  refreshing,
  onRefresh,
}: {
  battles: Battle[];
  loading: boolean;
  playerId: string;
  onRespond: (id: string, accept: boolean) => void;
  actionLoading: string | null;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  if (loading) return <ActivityIndicator color={C.BRAND_GREEN} style={{ marginTop: 32 }} />;

  const pending   = battles.filter((b) => b.status === "pending");
  const active    = battles.filter((b) => b.status === "active");
  const completed = battles.filter((b) => b.status === "completed" || b.status === "declined");

  if (battles.length === 0) {
    return (
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 32 }}>
        <Text style={{ fontSize: 32, marginBottom: 12 }}>⚔️</Text>
        <Text style={[s.empty, { textAlign: "center" }]}>No battles yet</Text>
        <Pressable
          onPress={() => router.push("/(tabs)/profile")}
          style={{ marginTop: 12, backgroundColor: C.BRAND_GREEN_BG, borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12, borderWidth: 1, borderColor: "#2A4A2A" }}
        >
          <Text style={{ color: C.BRAND_GREEN, fontSize: 14, fontWeight: "700" }}>Find Friends to Challenge</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor="#00E676"
        />
      }
    >
      {pending.length > 0 && (
        <>
          <Text style={s.legacySection}>Awaiting Approval</Text>
          {pending.map((b) => (
            <BattleCard key={b.id} battle={b} playerId={playerId} onRespond={onRespond} actionLoading={actionLoading} />
          ))}
        </>
      )}
      {active.length > 0 && (
        <>
          <Text style={s.legacySection}>Active This Season</Text>
          {active.map((b) => (
            <BattleCard key={b.id} battle={b} playerId={playerId} onRespond={onRespond} actionLoading={actionLoading} />
          ))}
        </>
      )}
      {completed.length > 0 && (
        <>
          <Text style={s.legacySection}>History</Text>
          {completed.map((b) => (
            <BattleCard key={b.id} battle={b} playerId={playerId} onRespond={onRespond} actionLoading={actionLoading} />
          ))}
        </>
      )}
    </ScrollView>
  );
}

const SEASONAL_SCOPES: { value: LeaderboardScope; label: string }[] = [
  { value: "district", label: "District" },
  { value: "city",     label: "City" },
  { value: "global",   label: "Global" },
];

const LEGACY_SCOPES: { value: LegacyScope; label: string }[] = [
  { value: "city",   label: "City" },
  { value: "global", label: "Global" },
];

// ── Main screen ───────────────────────────────────────────────────────────────

export default function LeaderboardScreen() {
  const player  = useGameStore((s) => s.player);
  const userLat = useGameStore((s) => s.userLat);
  const userLon = useGameStore((s) => s.userLon);

  const [tab, setTab]                         = useState<Tab>("teams");
  const [seasonalScope, setSeasonalScope]     = useState<LeaderboardScope>("district");
  const [legacyScope, setLegacyScope]         = useState<LegacyScope>("global");

  const [teams, setTeams]                     = useState<LeaderboardTeam[]>([]);
  const [players, setPlayers]                 = useState<LeaderboardPlayer[]>([]);
  const [legacyTeams, setLegacyTeams]         = useState<LegacyTeam[]>([]);
  const [legacyPlayers, setLegacyPlayers]     = useState<LegacyPlayer[]>([]);
  const [battles, setBattles]                         = useState<Battle[]>([]);
  const [battlesLoading, setBattlesLoading]           = useState(false);
  const [battleActionLoading, setBattleActionLoading] = useState<string | null>(null);
  const [loading, setLoading]                         = useState(false);
  const [refreshing, setRefreshing]                   = useState(false);
  const [refreshKey, setRefreshKey]                   = useState(0);

  const coordsRef = useRef({ lat: userLat, lon: userLon });
  useEffect(() => { coordsRef.current = { lat: userLat, lon: userLon }; }, [userLat, userLon]);

  // Fetch battles
  const loadBattles = useCallback(() => {
    setBattlesLoading(true);
    battlesApi.list()
      .then((r) => setBattles(r.battles))
      .catch(() => {})
      .finally(() => setBattlesLoading(false));
  }, []);

  useEffect(() => {
    if (tab === "battles") loadBattles();
  }, [tab]);

  const handleBattleRespond = async (battleId: string, accept: boolean) => {
    setBattleActionLoading(battleId);
    try {
      await battlesApi.respond(battleId, accept);
      loadBattles();
    } catch (e: any) {
      Alert.alert(accept ? "Could not accept" : "Could not decline", e.message ?? "Please try again");
    } finally {
      setBattleActionLoading(null);
    }
  };

  // Fetch when tab or scope changes
  useEffect(() => {
    const { lat, lon } = coordsRef.current;
    if (!player?.city_id) return;
    const cityId = player.city_id;

    const needsGps = tab !== "legacy" && seasonalScope === "district";
    if (needsGps && (!lat || !lon)) return;

    const fetchKey =
      tab === "legacy"
        ? `legacy:${legacyScope}:${cityId}`
        : `${tab}:${seasonalScope}:${cityId}`;

    const cached = _cache.get(fetchKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      if (tab === "teams") setTeams(cached.data as LeaderboardTeam[]);
      else if (tab === "players") setPlayers(cached.data as LeaderboardPlayer[]);
      else if (tab === "legacy") {
        // legacy cache stores {teams, players} together
        const c = _cache.get(`legacyTeams:${legacyScope}:${cityId}`);
        const cp = _cache.get(`legacyPlayers:${legacyScope}:${cityId}`);
        if (c) setLegacyTeams(c.data as LegacyTeam[]);
        if (cp) setLegacyPlayers(cp.data as LegacyPlayer[]);
      }
      return;
    }

    setLoading(true);

    if (tab === "teams") {
      leaderboardApi.teams(cityId, lat ?? 0, lon ?? 0, seasonalScope)
        .then((r) => {
          _cache.set(fetchKey, { data: r.teams, ts: Date.now() });
          setTeams(r.teams);
        })
        .finally(() => setLoading(false));

    } else if (tab === "players") {
      leaderboardApi.players(cityId, lat ?? 0, lon ?? 0, seasonalScope)
        .then((r) => {
          _cache.set(fetchKey, { data: r.players, ts: Date.now() });
          setPlayers(r.players);
        })
        .finally(() => setLoading(false));

    } else {
      const legacyCityId = legacyScope === "city" ? cityId : undefined;
      Promise.all([
        leaderboardApi.legacyTeams(legacyScope, legacyCityId),
        leaderboardApi.legacyPlayers(legacyScope, legacyCityId),
      ])
        .then(([rt, rp]) => {
          _cache.set(`legacyTeams:${legacyScope}:${cityId}`,    { data: rt.teams,   ts: Date.now() });
          _cache.set(`legacyPlayers:${legacyScope}:${cityId}`,  { data: rp.players, ts: Date.now() });
          setLegacyTeams(rt.teams);
          setLegacyPlayers(rp.players);
        })
        .finally(() => setLoading(false));
    }
  }, [tab, seasonalScope, legacyScope, player?.city_id, refreshKey]);

  // ── Split appended own entry from ranked list ────────────────────────────
  const ownTeam         = teams.find((t) => t.own_team);
  const ownPlayer       = players.find((p) => p.own_player);
  const ownLegacyPlayer = legacyPlayers.find((p) => p.own_player);
  const displayTeams         = teams.filter((t) => !t.own_team);
  const displayPlayers       = players.filter((p) => !p.own_player);
  const displayLegacyPlayers = legacyPlayers.filter((p) => !p.own_player);

  const seasonalScopeLabel =
    seasonalScope === "district" ? "5 km district" :
    seasonalScope === "city"     ? "your city" : "all cities";

  return (
    <View style={s.container}>
      <Text style={s.title}>Standings</Text>

      {/* Main tabs */}
      <View style={s.tabs}>
        {(["teams", "players", "legacy", "battles"] as Tab[]).map((t) => (
          <Pressable key={t} style={[s.tab, tab === t && s.tabActive]} onPress={() => setTab(t)}>
            <Text style={[s.tabText, tab === t && s.tabTextActive]}>
              {t === "teams" ? "Teams" : t === "players" ? "Players" : t === "legacy" ? "Legacy" : "Battles"}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Scope picker — hidden for Battles tab */}
      {tab === "battles" ? null : tab === "legacy" ? (
        <ScopePicker options={LEGACY_SCOPES} value={legacyScope} onChange={setLegacyScope} />
      ) : (
        <ScopePicker options={SEASONAL_SCOPES} value={seasonalScope} onChange={setSeasonalScope} />
      )}

      {/* Subtitle */}
      <Text style={s.subtitle}>
        {tab === "battles"
          ? "Seasonal rivalries · challenge friends · winner by season pts"
          : tab === "legacy"
          ? `Hall of fame · ${legacyScope === "global" ? "all cities" : "your city"} · ranked by trophies`
          : `Season pts · ${seasonalScopeLabel} · resets monthly`}
      </Text>

      {loading ? (
        <ActivityIndicator color={C.BRAND_GREEN} style={{ marginTop: 32 }} />

      ) : tab === "teams" ? (
        <View style={s.listArea}>
          <FlatList
            data={displayTeams}
            keyExtractor={(item) => item.id}
            contentContainerStyle={ownTeam ? { paddingBottom: STICKY_HEIGHT } : undefined}
            renderItem={({ item, index }) => (
              <View style={[s.row, item.id === player?.team_id && s.ownRow]}>
                <Text style={s.rank}>#{index + 1}</Text>
                <View style={[s.teamDot, { backgroundColor: item.color }]} />
                <View style={s.info}>
                  <View style={s.nameRow}>
                    <Text style={s.name}>{item.name}</Text>
                    <TrophyBadge count={item.trophy_count} />
                  </View>
                  <Text style={s.meta}>
                    {item.member_count} members · {item.bases_held} bases
                    {seasonalScope === "global" && item.city_id
                      ? <Text style={s.cityTag}> · {item.city_id}</Text> : null}
                  </Text>
                </View>
                <View style={s.scoreCol}>
                  <Text style={s.pts}>{item.season_points.toLocaleString()}</Text>
                  <Text style={s.pph}>{item.pts_per_hour ?? 0} pts/hr</Text>
                </View>
              </View>
            )}
            ListEmptyComponent={<Text style={s.empty}>No teams yet</Text>}
          />
          {ownTeam && (
            <View style={s.stickyOwn}>
              <StickyGap />
              <View style={[s.row, s.ownRow]}>
                <Text style={s.rankOwn}>&gt;#{displayTeams.length}</Text>
                <View style={[s.teamDot, { backgroundColor: ownTeam.color }]} />
                <View style={s.info}>
                  <View style={s.nameRow}>
                    <Text style={s.name}>{ownTeam.name}</Text>
                    <TrophyBadge count={ownTeam.trophy_count} />
                  </View>
                  <Text style={s.meta}>{ownTeam.member_count} members · {ownTeam.bases_held ?? 0} bases</Text>
                </View>
                <View style={s.scoreCol}>
                  <Text style={s.pts}>{ownTeam.season_points.toLocaleString()}</Text>
                  <Text style={s.pph}>{ownTeam.pts_per_hour ?? 0} pts/hr</Text>
                </View>
              </View>
            </View>
          )}
        </View>

      ) : tab === "players" ? (
        <View style={s.listArea}>
          <FlatList
            data={displayPlayers}
            keyExtractor={(item) => item.id}
            contentContainerStyle={ownPlayer ? { paddingBottom: STICKY_HEIGHT } : undefined}
            renderItem={({ item, index }) => (
              <View style={[s.row, item.id === player?.id && s.ownRow]}>
                <Text style={s.rank}>#{index + 1}</Text>
                <View style={s.info}>
                  <View style={s.nameRow}>
                    <Text style={s.name}>{item.username}</Text>
                    <TrophyBadge count={item.trophy_count} />
                  </View>
                  <Text style={s.meta}>
                    {item.bases_held ?? 0} bases
                    {item.team_name
                      ? <Text style={{ color: item.team_color ?? C.TEXT_SECONDARY }}> · {item.team_name}</Text>
                      : null}
                    {seasonalScope === "global" && item.team_id == null
                      ? <Text style={s.cityTag}> · Solo</Text> : null}
                  </Text>
                </View>
                <View style={s.scoreCol}>
                  <Text style={s.pts}>{item.season_points.toLocaleString()}</Text>
                  <Text style={s.pph}>{item.pts_per_hour ?? 0} pts/hr</Text>
                </View>
              </View>
            )}
            ListEmptyComponent={<Text style={s.empty}>No players found</Text>}
          />
          {ownPlayer && (
            <View style={s.stickyOwn}>
              <StickyGap />
              <View style={[s.row, s.ownRow]}>
                <Text style={s.rankOwn}>&gt;#{displayPlayers.length}</Text>
                <View style={s.info}>
                  <View style={s.nameRow}>
                    <Text style={s.name}>{ownPlayer.username}</Text>
                    <TrophyBadge count={ownPlayer.trophy_count} />
                  </View>
                  <Text style={s.meta}>
                    {ownPlayer.bases_held ?? 0} bases
                    {ownPlayer.team_name
                      ? <Text style={{ color: ownPlayer.team_color ?? C.TEXT_SECONDARY }}> · {ownPlayer.team_name}</Text>
                      : null}
                  </Text>
                </View>
                <View style={s.scoreCol}>
                  <Text style={s.pts}>{ownPlayer.season_points.toLocaleString()}</Text>
                  <Text style={s.pph}>{ownPlayer.pts_per_hour ?? 0} pts/hr</Text>
                </View>
              </View>
            </View>
          )}
        </View>

      ) : tab === "battles" ? (
        // ── Battles ─────────────────────────────────────────────────────────
        <BattlesTab
          battles={battles}
          loading={battlesLoading}
          playerId={player?.id ?? ""}
          onRespond={handleBattleRespond}
          actionLoading={battleActionLoading}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            _cache.clear();
            setRefreshKey((k) => k + 1);
            loadBattles();
            setTimeout(() => setRefreshing(false), 1000);
          }}
        />

      ) : (
        // ── Legacy ──────────────────────────────────────────────────────────
        <>
          <Text style={s.legacySection}>Teams</Text>
          <FlatList
            data={legacyTeams}
            keyExtractor={(item) => item.id}
            style={s.legacyList}
            renderItem={({ item, index }) => (
              <View style={[s.row, item.id === player?.team_id && s.ownRow]}>
                <Text style={[s.rank, index < 3 && s.rankTop]}>#{index + 1}</Text>
                <View style={[s.teamDot, { backgroundColor: item.color }]} />
                <View style={s.info}>
                  <Text style={s.name}>{item.name}</Text>
                  <Text style={s.meta}>
                    {item.member_count} members
                    {legacyScope === "global"
                      ? <Text style={s.cityTag}> · {item.city_id}</Text> : null}
                  </Text>
                </View>
                <View style={s.legacyScore}>
                  <Text style={s.trophyCount}>{item.trophy_count > 0 ? `🏆 ×${item.trophy_count}` : "—"}</Text>
                  <Text style={s.trophyLabel}>
                    {legacyScope === "global" ? "Global Champs" : "District Champs"}
                  </Text>
                </View>
              </View>
            )}
            ListEmptyComponent={<Text style={s.empty}>No teams have won a season yet</Text>}
          />

          <Text style={[s.legacySection, { marginTop: 8 }]}>Players</Text>
          <View style={s.listArea}>
            <FlatList
              data={displayLegacyPlayers}
              keyExtractor={(item) => item.id}
              contentContainerStyle={ownLegacyPlayer ? { paddingBottom: STICKY_HEIGHT } : undefined}
              renderItem={({ item, index }) => (
                <View style={[s.row, item.id === player?.id && s.ownRow]}>
                  <Text style={[s.rank, index < 3 && item.trophy_count > 0 && s.rankTop]}>
                    {item.trophy_count > 0 ? `#${index + 1}` : "—"}
                  </Text>
                  <View style={s.info}>
                    <Text style={s.name}>{item.username}</Text>
                    <Text style={[s.meta, item.team_color ? { color: item.team_color } : null]}>
                      {item.team_name ?? "Solo"}
                      {legacyScope === "global"
                        ? <Text style={s.cityTag}> · {item.city_id}</Text> : null}
                    </Text>
                  </View>
                  <View style={s.legacyScore}>
                    <Text style={s.trophyCount}>{item.trophy_count > 0 ? `⚡ ×${item.trophy_count}` : "—"}</Text>
                    <Text style={s.trophyLabel}>Most Efficient</Text>
                  </View>
                </View>
              )}
              ListEmptyComponent={<Text style={s.empty}>No players have won a season yet</Text>}
            />
            {ownLegacyPlayer && (
              <View style={s.stickyOwn}>
                <StickyGap />
                <View style={[s.row, s.ownRow]}>
                  <Text style={s.rankOwn}>—</Text>
                  <View style={s.info}>
                    <Text style={s.name}>{ownLegacyPlayer.username}</Text>
                    <Text style={[s.meta, ownLegacyPlayer.team_color ? { color: ownLegacyPlayer.team_color } : null]}>
                      {ownLegacyPlayer.team_name ?? "Solo"}
                    </Text>
                  </View>
                  <View style={s.legacyScore}>
                    <Text style={[s.trophyCount, { color: C.NEUTRAL, fontSize: 13 }]}>No trophies yet</Text>
                    <Text style={s.trophyLabel}>Win a season to earn one</Text>
                  </View>
                </View>
              </View>
            )}
          </View>
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container:    { flex: 1, backgroundColor: C.BG_PRIMARY, paddingTop: 56 },
  title:        { color: C.TEXT_PRIMARY, fontSize: 22, fontWeight: "800", paddingHorizontal: 20, marginBottom: 4 },
  subtitle:     { color: C.NEUTRAL, fontSize: 12, paddingHorizontal: 20, marginBottom: 8 },
  tabs:         { flexDirection: "row", marginHorizontal: 20, marginBottom: 6, gap: 8 },
  tab:          { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: "center", backgroundColor: C.BG_ELEVATED },
  tabActive:    { backgroundColor: C.BORDER },
  tabText:      { color: C.TEXT_SECONDARY, fontSize: 14, fontWeight: "600" },
  tabTextActive:{ color: C.TEXT_PRIMARY },

  // Scope picker
  scopeRow:       { flexDirection: "row", paddingHorizontal: 20, marginBottom: 10, gap: 6 },
  scopePill:      { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.BG_ELEVATED, borderWidth: 1, borderColor: "#222" },
  scopePillActive:{ backgroundColor: C.BRAND_GREEN_BG, borderColor: C.BRAND_GREEN },
  scopeText:      { color: C.TEXT_TERTIARY, fontSize: 12, fontWeight: "600" },
  scopeTextActive:{ color: C.BRAND_GREEN },

  listArea:     { flex: 1 },
  row: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: C.BG_ELEVATED, gap: 10,
  },
  ownRow:       { backgroundColor: C.BRAND_GREEN_BG },
  rank:         { color: C.TEXT_TERTIARY, fontSize: 14, width: 36 },
  rankTop:      { color: C.GOLD, fontWeight: "700" },
  rankOwn:      { color: C.BRAND_GREEN, fontSize: 12, width: 36 },
  teamDot:      { width: 10, height: 10, borderRadius: 5 },
  info:         { flex: 1 },
  nameRow:      { flexDirection: "row", alignItems: "center" },
  name:         { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "600" },
  meta:         { color: C.TEXT_SECONDARY, fontSize: 13, marginTop: 2 },
  cityTag:      { color: C.NEUTRAL, fontSize: 12 },
  scoreCol:     { alignItems: "flex-end" },
  pts:          { color: C.BRAND_GREEN, fontSize: 16, fontWeight: "700" },
  pph:          { color: C.NEUTRAL, fontSize: 11, marginTop: 2 },

  trophyPill:     { backgroundColor: "#2A2200", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 6 },
  trophyPillText: { color: C.GOLD, fontSize: 11, fontWeight: "700" },

  stickyOwn:    { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: C.BG_PRIMARY },
  stickyGap:    { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 4, gap: 8 },
  stickyGapLine:{ flex: 1, height: 1, backgroundColor: C.DIVIDER },
  stickyGapDots:{ color: C.BORDER_LIGHT, fontSize: 13 },

  // Battle card styles
  battleCard: {
    marginHorizontal: 20, marginBottom: 12,
    backgroundColor: C.BG_CARD, borderRadius: 14,
    padding: 14, borderWidth: 1, borderColor: "#222",
  },
  battleHeader: { flexDirection: "row", justifyContent: "space-between", marginBottom: 10 },
  battleTypePill: { color: C.TEXT_SECONDARY, fontSize: 11, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.8 },
  battleStatus: { fontSize: 12, fontWeight: "700" },

  // Participant rows
  battleParticipant: {
    flexDirection: "row", alignItems: "center", gap: 8,
    paddingVertical: 8, paddingHorizontal: 10,
    borderRadius: 10, marginBottom: 4,
    backgroundColor: C.BG_ELEVATED,
  },
  battleParticipantLeading: { backgroundColor: C.BRAND_GREEN_BG, borderWidth: 1, borderColor: "#2A4A2A" },
  battleParticipantWinner:  { backgroundColor: "#1A1800", borderWidth: 1, borderColor: "#4A3A00" },
  battleParticipantMe:      { borderLeftWidth: 2, borderLeftColor: C.BRAND_GREEN },
  battleRank:       { color: C.TEXT_TERTIARY, fontSize: 14, width: 22, textAlign: "center" },
  battleDot:        { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  battlePartName:   { color: C.TEXT_PRIMARY, fontSize: 14, fontWeight: "600", flex: 1 },
  battlePartRight:  { alignItems: "flex-end" },
  battlePartPts:    { color: C.BRAND_GREEN, fontSize: 15, fontWeight: "700" },
  battlePartSub:    { color: C.NEUTRAL, fontSize: 10 },

  battleActions: { flexDirection: "row", gap: 10, marginTop: 12 },
  battleApproveBtn: { flex: 1, backgroundColor: C.BRAND_GREEN_BG, borderRadius: 10, paddingVertical: 10, alignItems: "center", borderWidth: 1, borderColor: "#2A4A2A" },
  battleApproveTxt: { color: C.BRAND_GREEN, fontWeight: "700", fontSize: 14 },
  battleDeclineBtn: { flex: 1, backgroundColor: C.RED_BG, borderRadius: 10, paddingVertical: 10, alignItems: "center", borderWidth: 1, borderColor: "#4A2A2A" },
  battleDeclineTxt: { color: C.RED, fontWeight: "700", fontSize: 14 },
  battlePendingNote: { color: C.NEUTRAL, fontSize: 12, marginTop: 10, textAlign: "center" },

  legacySection: {
    color: C.TEXT_SECONDARY, fontSize: 11, fontWeight: "700",
    textTransform: "uppercase", letterSpacing: 0.8,
    paddingHorizontal: 20, paddingVertical: 8,
  },
  legacyList:   { maxHeight: "38%" },
  legacyScore:  { alignItems: "flex-end" },
  trophyCount:  { color: C.GOLD, fontSize: 15, fontWeight: "700" },
  trophyLabel:  { color: C.NEUTRAL, fontSize: 10, marginTop: 2 },
  empty:        { color: C.NEUTRAL, textAlign: "center", marginTop: 32, fontSize: 15, paddingHorizontal: 20 },
});
