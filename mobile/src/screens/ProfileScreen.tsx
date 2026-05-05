import React, { useEffect, useState, useCallback } from "react";
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable, Alert, TextInput, Modal } from "react-native";
import { router } from "expo-router";
import { playersApi, PlayerStats, friendsApi, battlesApi, titlesApi, awardsApi, stickersApi, Friend, Battle, TitleInfo, SeasonAward, Sticker } from "../services/api";
import { useGameStore } from "../store/useGameStore";
import { supabase } from "../services/supabase";
import * as C from "../theme/colors";

// Module-level caches — persist across tab switches, cleared on logout.
const STATS_TTL_MS   = 2 * 60 * 1000;  // 2 min
const FRIENDS_TTL_MS = 30 * 1000;       // 30 s

let _statsCache: { playerId: string; data: PlayerStats; at: number } | null = null;
let _friendsCache: {
  friends: Friend[]; incoming: Friend[]; outgoing: Friend[]; battles: Battle[]; at: number;
} | null = null;

const COLOR_PALETTE = [
  "#E53935", "#F4511E", "#F6BF26", "#33B679",
  "#039BE5", "#3F51B5", "#8E24AA", "#E91E63",
];

function ptsToLevel(pts: number): { level: number; progress: number; nextXp: number } {
  const level = Math.floor(Math.sqrt(pts / 100)) + 1;
  const currentThreshold = Math.pow(level - 1, 2) * 100;
  const nextThreshold = Math.pow(level, 2) * 100;
  const progress = (pts - currentThreshold) / (nextThreshold - currentThreshold);
  return { level, progress: Math.min(progress, 1), nextXp: nextThreshold - pts };
}

export default function ProfileScreen() {
  const player = useGameStore((s) => s.player);
  const setPlayer = useGameStore((s) => s.setPlayer);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [premiumLoading, setPremiumLoading] = useState(false);
  const [colorLoading, setColorLoading] = useState(false);

  // Friends + battles state
  const [friends, setFriends] = useState<Friend[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<Friend[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<Friend[]>([]);
  const [battles, setBattles] = useState<Battle[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [addFriendInput, setAddFriendInput] = useState("");
  const [addFriendLoading, setAddFriendLoading] = useState(false);
  const [challengeTarget, setChallengeTarget]         = useState<Friend | null>(null);
  // "type" | "league-pick" — two-step modal for league creation
  const [challengeStep, setChallengeStep]             = useState<"type" | "league-pick">("type");
  const [leagueExtra, setLeagueExtra]                 = useState<string[]>([]); // extra team ids
  const [challengeLoading, setChallengeLoading]       = useState(false);
  const [acceptLoading, setAcceptLoading]             = useState<string | null>(null);
  const [battleActionLoading, setBattleActionLoading] = useState<string | null>(null);

  // Titles
  const [titles, setTitles]           = useState<TitleInfo[]>([]);
  const [currentTitle, setCurrentTitle] = useState<string | null>(null);
  const [titlesLoading, setTitlesLoading] = useState(false);
  const [equipLoading, setEquipLoading]   = useState<string | null>(null);

  // Stickers
  const [stickers, setStickers]         = useState<Sticker[]>([]);
  const [stickersLoading, setStickersLoading] = useState(false);
  const [earnedCount, setEarnedCount]   = useState(0);

  // Awards
  const [awards, setAwards]           = useState<SeasonAward[]>([]);
  const [awardsLoading, setAwardsLoading] = useState(false);

  const loadFriends = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && _friendsCache && now - _friendsCache.at < FRIENDS_TTL_MS) {
      setFriends(_friendsCache.friends);
      setIncomingRequests(_friendsCache.incoming);
      setOutgoingRequests(_friendsCache.outgoing);
      setBattles(_friendsCache.battles);
      return;
    }
    setFriendsLoading(true);
    try {
      const [fr, br] = await Promise.all([friendsApi.list(), battlesApi.list()]);
      _friendsCache = {
        friends: fr.friends,
        incoming: fr.incoming ?? [],
        outgoing: fr.outgoing ?? [],
        battles: br.battles,
        at: Date.now(),
      };
      setFriends(_friendsCache.friends);
      setIncomingRequests(_friendsCache.incoming);
      setOutgoingRequests(_friendsCache.outgoing);
      setBattles(_friendsCache.battles);
    } catch {}
    setFriendsLoading(false);
  }, []);

  const handleApproveBattle = async (battleId: string) => {
    setBattleActionLoading(battleId);
    try {
      await battlesApi.approve(battleId);
      await loadFriends(true);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setBattleActionLoading(null);
    }
  };

  const handleDeclineBattle = async (battleId: string) => {
    setBattleActionLoading(battleId);
    try {
      await battlesApi.decline(battleId);
      await loadFriends(true);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setBattleActionLoading(null);
    }
  };

  const handleAcceptFriend = async (requestId: string) => {
    setAcceptLoading(requestId);
    try {
      await friendsApi.accept(requestId);
      await loadFriends(true);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setAcceptLoading(null);
    }
  };

  // Fetch all profile data in parallel — single round of concurrent requests
  useEffect(() => {
    if (!player?.id) return;
    loadFriends();
    setTitlesLoading(true);
    setAwardsLoading(true);
    setStickersLoading(true);
    Promise.all([
      titlesApi.available().catch(() => null),
      awardsApi.history().catch(() => null),
      stickersApi.list().catch(() => null),
    ]).then(([titlesRes, awardsRes, stickersRes]) => {
      if (titlesRes) { setTitles(titlesRes.titles); setCurrentTitle(titlesRes.current_title); }
      if (awardsRes) { setAwards(awardsRes.awards); }
      if (stickersRes) { setStickers(stickersRes.stickers); setEarnedCount(stickersRes.earned_count); }
    }).finally(() => { setTitlesLoading(false); setAwardsLoading(false); setStickersLoading(false); });
  }, [player?.id]);

  const handleAddFriend = async () => {
    const username = addFriendInput.trim();
    if (!username) return;
    setAddFriendLoading(true);
    try {
      await friendsApi.send(username);
      Alert.alert("Request sent!", `Friend request sent to ${username}.`);
      setAddFriendInput("");
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setAddFriendLoading(false);
    }
  };

  const friendOf = (f: Friend) =>
    f.requester.id === player?.id ? f.addressee : f.requester;

  // Friends who are captains of different teams (for league picker)
  const leagueCandidates = friends.filter((f) => {
    const fp = friendOf(f);
    if (!fp.team_id || !fp.team_captain_id) return false;
    if (fp.team_captain_id !== fp.id) return false; // not a captain
    if (fp.team_id === player?.team_id) return false; // same team as me
    if (!challengeTarget) return true;
    return fp.team_id !== friendOf(challengeTarget).team_id; // exclude primary target
  });

  const handleChallenge = async (type: "personal" | "team", extraTeamIds: string[] = []) => {
    if (!challengeTarget) return;
    const fp = friendOf(challengeTarget);
    setChallengeLoading(true);
    try {
      if (type === "personal") {
        await battlesApi.create("personal", [fp.id]);
      } else {
        const primaryTeam = fp.team_id;
        if (!primaryTeam) throw new Error("Opponent is not in a team");
        await battlesApi.create("team", [], [primaryTeam, ...extraTeamIds]);
      }
      Alert.alert(
        extraTeamIds.length > 0 ? "League created!" : "Challenge sent!",
        "Waiting for acceptance.",
      );
      setChallengeTarget(null);
      setChallengeStep("type");
      setLeagueExtra([]);
      await loadFriends(true);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setChallengeLoading(false);
    }
  };

  // Build a map of active/pending battles keyed by opposing player/team id
  const activeBattleByOpponent = new Map<string, Battle>();
  for (const b of battles) {
    if (b.status !== "pending" && b.status !== "active") continue;
    const myPart = b.participants.find((p) => p.id === b.my_participant_id);
    for (const p of b.participants) {
      if (p.id === b.my_participant_id) continue;
      const key = p.player_id ?? p.team_id ?? "";
      if (key) activeBattleByOpponent.set(key, b);
    }
  }

  // W/L totals keyed by opposing player/team id
  const recordByOpponent = new Map<string, { w: number; l: number }>();
  for (const b of battles) {
    if (b.status !== "completed" || !b.winner_participant_id) continue;
    const myPart = b.participants.find((p) => p.id === b.my_participant_id);
    const iWon = myPart?.id === b.winner_participant_id;
    for (const p of b.participants) {
      if (p.id === b.my_participant_id) continue;
      const key = p.player_id ?? p.team_id ?? "";
      if (!key) continue;
      const rec = recordByOpponent.get(key) ?? { w: 0, l: 0 };
      if (iWon) rec.w++; else rec.l++;
      recordByOpponent.set(key, rec);
    }
  }

  const handleEquipTitle = async (title: string) => {
    setEquipLoading(title);
    try {
      await titlesApi.equip(title);
      setCurrentTitle(title);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setEquipLoading(null);
    }
  };

  const handleSignOut = () => {
    Alert.alert("Sign out?", "You'll need to sign back in to access your account.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: async () => {
          _statsCache = null;
          _friendsCache = null;
          await supabase.auth.signOut();
          setPlayer(null);
          router.replace("/login");
        },
      },
    ]);
  };

  useEffect(() => {
    if (!player?.id) return;
    const now = Date.now();
    if (_statsCache && _statsCache.playerId === player.id && now - _statsCache.at < STATS_TTL_MS) {
      setStats(_statsCache.data);
      setLoading(false);
      return;
    }
    setLoading(true);
    playersApi.getStats(player.id).then((s) => {
      _statsCache = { playerId: player.id, data: s, at: Date.now() };
      setStats(s);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [player?.id]);

  const handleActivatePremium = async () => {
    setPremiumLoading(true);
    try {
      const updated = await playersApi.activatePremium();
      setPlayer(updated);
      Alert.alert("Premium activated!", "Unlimited capture tokens. Go dominate.");
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setPremiumLoading(false);
    }
  };

  const handleSetColor = async (color: string) => {
    setColorLoading(true);
    try {
      const updated = await playersApi.setColor(color);
      setPlayer(updated);
    } catch (e: any) {
      Alert.alert("Error", e.message);
    } finally {
      setColorLoading(false);
    }
  };

  if (!player) {
    return <ActivityIndicator color={C.BRAND_GREEN} style={{ flex: 1, backgroundColor: C.BG_PRIMARY }} />;
  }

  const { level, progress, nextXp } = ptsToLevel(player.total_points);
  const isPremium = player.is_premium ?? false;

  return (
    <ScrollView style={styles.container}>
      <View style={styles.usernameRow}>
        <Text style={styles.username}>{player.username ?? "Anonymous"}</Text>
        {isPremium && <View style={styles.premiumBadge}><Text style={styles.premiumBadgeText}>PREMIUM</Text></View>}
      </View>
      {currentTitle ? (
        <Text style={styles.equippedTitle}>"{currentTitle}"</Text>
      ) : null}

      {/* Premium card */}
      <View style={[styles.premiumCard, isPremium && styles.premiumCardActive]}>
        <View style={styles.premiumCardHeader}>
          <View style={styles.premiumCardLeft}>
            <Text style={styles.premiumIcon}>⚡</Text>
            <Text style={styles.premiumTitle}>{isPremium ? "Premium Active" : "Terra Premium"}</Text>
          </View>
          {!isPremium && (
            <Pressable
              style={[styles.premiumBtn, premiumLoading && { opacity: 0.5 }]}
              onPress={handleActivatePremium}
              disabled={premiumLoading}
            >
              <Text style={styles.premiumBtnText}>{premiumLoading ? "..." : "Activate"}</Text>
            </Pressable>
          )}
        </View>
        <View style={styles.premiumFeatures}>
          <Text style={styles.premiumFeature}>
            {"🎯  Auto-capture — walk within 30 m of any capturable base and it's yours instantly. No tap needed."}
          </Text>
          <Text style={styles.premiumFeature}>
            {"🔒  Auto-fortify — walk within 30 m of any base you own or your team holds and it fortifies automatically. Keeps your streak alive without lifting a finger."}
          </Text>
          <Text style={styles.premiumFeature}>
            {"🦶  Auto-visit — walk within 30 m of any held base and your visit starts automatically. Earn +10 pts on arrival, then +1 pt/hr while you stay."}
          </Text>
          <Text style={styles.premiumFeature}>
            {"🪙  Unlimited capture tokens — no daily cap, capture as many bases as you can reach."}
          </Text>
        </View>
      </View>

      {/* Solo color picker — shown only when not in a team */}
      {!player?.team_id && (
        <View style={styles.card}>
          <View style={styles.colorHeader}>
            <View>
              <Text style={styles.cardTitle}>Your Color</Text>
              <Text style={styles.cardSub}>
                {player?.color ? "Shown on bases you capture" : "Pick a color — shown on bases you capture"}
              </Text>
            </View>
            {player?.color && (
              <View style={[styles.colorPreview, { backgroundColor: player.color }]} />
            )}
          </View>
          <View style={styles.colorRow}>
            {COLOR_PALETTE.map((c) => (
              <Pressable
                key={c}
                style={[
                  styles.colorSwatch,
                  { backgroundColor: c },
                  player?.color === c && styles.colorSwatchActive,
                ]}
                onPress={() => !colorLoading && handleSetColor(c)}
              />
            ))}
          </View>
        </View>
      )}

      {/* Level — based on total_points */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Level {level}</Text>
        <View style={styles.xpBar}>
          <View style={[styles.xpFill, { width: `${progress * 100}%` }]} />
        </View>
        <Text style={styles.cardSub}>{nextXp.toLocaleString()} pts to Level {level + 1}</Text>
      </View>

      {/* Stats grid */}
      <View style={styles.grid}>
        {[
          { label: "All-time captures", val: stats ? stats.all_time_captures : "—" },
          { label: "Season points", val: player.season_points.toLocaleString() },
          { label: "Total points", val: player.total_points.toLocaleString() },
          { label: "Distance walked", val: stats ? `${(stats.distance_walked_m / 1000).toFixed(1)} km` : "—" },
        ].map((s) => (
          <View key={s.label} style={styles.statCard}>
            <Text style={styles.statVal}>{s.val}</Text>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </View>

      {/* Pending battle approvals */}
      {battles.filter((b) => b.needs_my_approval).map((b) => {
        const initiator = b.participants.find((p) => p.is_initiator);
        const typeLabel =
          b.type === "personal" ? "Personal 1v1" :
          b.participants.length > 2 ? `${b.participants.length}-Team League` : "Team 1v1";
        return (
          <View key={b.id} style={[styles.card, { marginBottom: 12 }]}>
            <Text style={[styles.cardTitle, { fontSize: 15 }]}>⚔️ {typeLabel} Challenge</Text>
            <Text style={{ color: C.TEXT_SECONDARY, fontSize: 13, marginTop: 4, marginBottom: 10 }}>
              {initiator?.name ?? "Someone"} challenged you
            </Text>
            {/* Participants preview */}
            {b.participants.map((p) => (
              <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <View style={[styles.colorSwatch, { width: 8, height: 8, borderRadius: 4, backgroundColor: p.color ?? C.TEXT_TERTIARY }]} />
                <Text style={{ color: p.is_initiator ? C.TEXT_PRIMARY : C.TEXT_SECONDARY, fontSize: 13 }}>
                  {p.name}{p.is_initiator ? " (challenger)" : ""}
                </Text>
              </View>
            ))}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
              <Pressable
                style={[styles.addFriendBtn, { flex: 1, paddingVertical: 10 }, battleActionLoading === b.id && { opacity: 0.5 }]}
                onPress={() => handleApproveBattle(b.id)}
                disabled={battleActionLoading === b.id}
              >
                <Text style={[styles.addFriendBtnText, { textAlign: "center" }]}>
                  {battleActionLoading === b.id ? "…" : "Accept"}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.addFriendBtn, { flex: 1, paddingVertical: 10, backgroundColor: C.RED_BG }, battleActionLoading === b.id && { opacity: 0.5 }]}
                onPress={() => handleDeclineBattle(b.id)}
                disabled={battleActionLoading === b.id}
              >
                <Text style={[styles.addFriendBtnText, { textAlign: "center", color: C.RED }]}>
                  {battleActionLoading === b.id ? "…" : "Decline"}
                </Text>
              </Pressable>
            </View>
          </View>
        );
      })}

      {/* Friends */}
      <Text style={styles.sectionTitle}>Friends</Text>
      <View style={styles.addFriendRow}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          placeholder="Add by username"
          placeholderTextColor={C.NEUTRAL}
          value={addFriendInput}
          onChangeText={setAddFriendInput}
          autoCapitalize="none"
        />
        <Pressable
          style={[styles.addFriendBtn, addFriendLoading && { opacity: 0.5 }]}
          onPress={handleAddFriend}
          disabled={addFriendLoading}
        >
          <Text style={styles.addFriendBtnText}>{addFriendLoading ? "..." : "Add"}</Text>
        </Pressable>
      </View>

      {friendsLoading && <ActivityIndicator color={C.BRAND_GREEN} style={{ marginBottom: 16 }} />}

      {/* Incoming friend requests — need our action */}
      {incomingRequests.map((f) => {
        const from = f.requester;
        return (
          <View key={f.id} style={styles.friendRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.friendName}>{from.username}</Text>
              <Text style={{ color: C.TEXT_SECONDARY, fontSize: 12 }}>Wants to be friends</Text>
            </View>
            <Pressable
              style={[styles.addFriendBtn, { paddingVertical: 8 }, acceptLoading === f.id && { opacity: 0.5 }]}
              onPress={() => handleAcceptFriend(f.id)}
              disabled={acceptLoading === f.id}
            >
              <Text style={styles.addFriendBtnText}>{acceptLoading === f.id ? "..." : "Accept"}</Text>
            </Pressable>
          </View>
        );
      })}

      {/* Outgoing pending requests */}
      {outgoingRequests.map((f) => {
        const to = f.addressee;
        return (
          <View key={f.id} style={[styles.friendRow, { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.friendName}>{to.username}</Text>
              <Text style={{ color: C.TEXT_SECONDARY, fontSize: 12 }}>Request pending…</Text>
            </View>
          </View>
        );
      })}

      {friends.map((f) => {
        const friendPlayer = friendOf(f);
        // Look up by player id first, then by their team id
        const activeBattle =
          activeBattleByOpponent.get(friendPlayer.id) ??
          (friendPlayer.team_id ? activeBattleByOpponent.get(friendPlayer.team_id) : undefined);
        const rec =
          recordByOpponent.get(friendPlayer.id) ??
          (friendPlayer.team_id ? recordByOpponent.get(friendPlayer.team_id) : undefined);
        return (
          <View key={f.id} style={styles.friendRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.friendName}>{friendPlayer.username}</Text>
              {rec && (
                <Text style={styles.friendRecord}>
                  <Text style={{ color: C.BRAND_GREEN }}>{rec.w}W</Text>
                  {" · "}
                  <Text style={{ color: C.RED }}>{rec.l}L</Text>
                </Text>
              )}
            </View>
            <View style={styles.friendActions}>
              {activeBattle ? (
                <View style={styles.activeBattlePill}>
                  <Text style={styles.activeBattlePillText}>
                    {activeBattle.status === "pending" ? "⏳ Pending" : "⚔️ Active"}
                  </Text>
                </View>
              ) : (
                <Pressable
                  style={styles.challengeBtn}
                  onPress={() => setChallengeTarget(f)}
                >
                  <Text style={styles.challengeBtnText}>⚔️ Challenge</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      })}

      {!friendsLoading && friends.length === 0 && (
        <Text style={styles.emptyFriends}>No friends yet. Add someone by username above.</Text>
      )}

      {/* Challenge modal — two steps: type picker → league team picker */}
      <Modal
        visible={!!challengeTarget}
        transparent
        animationType="fade"
        onRequestClose={() => { setChallengeTarget(null); setChallengeStep("type"); setLeagueExtra([]); }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => { setChallengeTarget(null); setChallengeStep("type"); setLeagueExtra([]); }}
        >
          <Pressable style={styles.challengeSheet} onPress={() => {}}>

            {challengeStep === "type" ? (
              <>
                <Text style={styles.challengeSheetTitle}>Challenge</Text>
                <Text style={styles.challengeSheetSub}>
                  {challengeTarget ? friendOf(challengeTarget).username : ""}
                </Text>

                {/* Personal 1v1 */}
                <Pressable
                  style={[styles.challengeTypeBtn, challengeLoading && { opacity: 0.5 }]}
                  onPress={() => handleChallenge("personal")}
                  disabled={challengeLoading}
                >
                  <Text style={styles.challengeTypeBtnTitle}>Personal 1v1</Text>
                  <Text style={styles.challengeTypeBtnSub}>Your season points vs theirs · You both accept</Text>
                </Pressable>

                {/* Team 1v1 — only if both players are in teams */}
                {player?.team_id && challengeTarget && friendOf(challengeTarget).team_id && (
                  <Pressable
                    style={[styles.challengeTypeBtn, styles.challengeTypeBtnTeam, challengeLoading && { opacity: 0.5 }]}
                    onPress={() => handleChallenge("team")}
                    disabled={challengeLoading}
                  >
                    <Text style={styles.challengeTypeBtnTitle}>Team 1v1</Text>
                    <Text style={styles.challengeTypeBtnSub}>Captain accepts · Team season points decide winner</Text>
                  </Pressable>
                )}

                {/* Team League — only if you're a team captain and have other friends with teams */}
                {player?.team_id && challengeTarget && friendOf(challengeTarget).team_id && leagueCandidates.length > 0 && (
                  <Pressable
                    style={[styles.challengeTypeBtn, styles.challengeTypeBtnLeague, challengeLoading && { opacity: 0.5 }]}
                    onPress={() => setChallengeStep("league-pick")}
                    disabled={challengeLoading}
                  >
                    <Text style={styles.challengeTypeBtnTitle}>Team League</Text>
                    <Text style={styles.challengeTypeBtnSub}>Invite 2–4 teams · highest pts wins the season</Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={() => { setChallengeTarget(null); setChallengeStep("type"); setLeagueExtra([]); }}
                  style={{ marginTop: 10 }}
                >
                  <Text style={styles.cancelText}>Cancel</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.challengeSheetTitle}>Team League</Text>
                <Text style={styles.challengeSheetSub}>
                  {challengeTarget ? friendOf(challengeTarget).team_name ?? friendOf(challengeTarget).username : ""} is already in.
                  Pick 1–2 more teams to invite (up to 4 total).
                </Text>

                {leagueCandidates.map((f) => {
                  const fp = friendOf(f);
                  const isSelected = fp.team_id ? leagueExtra.includes(fp.team_id) : false;
                  const atMax = leagueExtra.length >= 2;
                  return (
                    <Pressable
                      key={f.id}
                      style={[
                        styles.leagueTeamRow,
                        isSelected && styles.leagueTeamRowSelected,
                        (!isSelected && atMax) && { opacity: 0.4 },
                      ]}
                      onPress={() => {
                        if (!fp.team_id) return;
                        if (isSelected) {
                          setLeagueExtra((prev) => prev.filter((id) => id !== fp.team_id));
                        } else if (!atMax) {
                          setLeagueExtra((prev) => [...prev, fp.team_id!]);
                        }
                      }}
                    >
                      <View style={[styles.leagueTeamDot, { backgroundColor: fp.team_color ?? C.TEXT_TERTIARY }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.leagueTeamName}>{fp.team_name ?? fp.username}</Text>
                        <Text style={styles.leagueTeamCap}>Captain: {fp.username}</Text>
                      </View>
                      <Text style={{ color: isSelected ? C.BRAND_GREEN : C.BORDER, fontSize: 18 }}>
                        {isSelected ? "✓" : "+"}
                      </Text>
                    </Pressable>
                  );
                })}

                <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
                  <Pressable
                    style={[styles.challengeTypeBtn, { flex: 1, marginBottom: 0 }, challengeLoading && { opacity: 0.5 }]}
                    onPress={() => handleChallenge("team", leagueExtra)}
                    disabled={challengeLoading}
                  >
                    <Text style={[styles.challengeTypeBtnTitle, { textAlign: "center" }]}>
                      {challengeLoading ? "Creating…" : `Create League (${leagueExtra.length + 2} teams)`}
                    </Text>
                  </Pressable>
                </View>

                <Pressable onPress={() => { setChallengeStep("type"); setLeagueExtra([]); }} style={{ marginTop: 10 }}>
                  <Text style={styles.cancelText}>← Back</Text>
                </Pressable>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Stickers */}
      {(stickersLoading || stickers.length > 0) && (
        <>
          <Text style={styles.sectionTitle}>
            Stickers ({earnedCount}/{stickers.length})
          </Text>
          {stickersLoading ? (
            <ActivityIndicator color={C.BRAND_GREEN} style={{ marginBottom: 16 }} />
          ) : (
            <View style={styles.stickerGrid}>
              {stickers.map((s) => (
                <View
                  key={s.id}
                  style={[
                    styles.stickerCell,
                    s.earned && styles.stickerCellEarned,
                    s.earned && {
                      borderColor:
                        s.tier === "prismatic" ? C.PURPLE :
                        s.tier === "emerald"   ? C.BRAND_GREEN :
                        s.tier === "gold"      ? C.GOLD :
                        s.tier === "silver"    ? "#B0BEC5" : "#8D6E63",
                    },
                  ]}
                >
                  <Text style={[
                    styles.stickerIcon,
                    !s.earned && styles.stickerIconLocked,
                  ]}>
                    {s.category === "capture"   ? (s.earned ? "\u2694" : "\u2694") :
                     s.category === "walking"   ? "\u{1F6B6}" :
                     s.category === "defense"   ? "\u{1F6E1}" :
                     s.category === "social"    ? "\u{1F91D}" :
                     s.category === "territory" ? "\u{1F3F4}" :
                     s.category === "season"    ? "\u{1F3C6}" :
                     s.category === "explore"   ? "\u{1F9ED}" :
                     s.category === "premium"   ? "\u26A1" : "\u2B50"}
                  </Text>
                  <Text
                    style={[
                      styles.stickerName,
                      !s.earned && styles.stickerNameLocked,
                    ]}
                    numberOfLines={2}
                  >
                    {s.name}
                  </Text>
                  {!s.earned && (
                    <Text style={styles.stickerTier}>{s.tier}</Text>
                  )}
                </View>
              ))}
            </View>
          )}
        </>
      )}

      {/* Titles */}
      {(titlesLoading || titles.length > 0) && (
        <>
          <Text style={styles.sectionTitle}>Titles</Text>
          {titlesLoading ? (
            <ActivityIndicator color={C.BRAND_GREEN} style={{ marginBottom: 16 }} />
          ) : (
            titles.map((t) => (
              <View key={t.title} style={styles.titleRow}>
                <View style={{ flex: 1 }}>
                  <View style={styles.titleNameRow}>
                    <Text style={[styles.titleName, !t.earned && styles.titleLocked]}>
                      {t.title}
                    </Text>
                    {currentTitle === t.title && (
                      <View style={styles.equippedBadge}>
                        <Text style={styles.equippedBadgeText}>Equipped</Text>
                      </View>
                    )}
                  </View>
                  {!t.earned ? (
                    <View style={{ marginTop: 6 }}>
                      <View style={styles.titleProgressBar}>
                        <View style={[styles.titleProgressFill, { width: `${Math.min(t.progress * 100, 100)}%` }]} />
                      </View>
                      <Text style={styles.titleProgressLabel}>
                        {t.current} / {t.required}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {t.earned && currentTitle !== t.title && (
                  <Pressable
                    style={[styles.equipBtn, equipLoading === t.title && { opacity: 0.5 }]}
                    onPress={() => handleEquipTitle(t.title)}
                    disabled={equipLoading === t.title}
                  >
                    <Text style={styles.equipBtnText}>
                      {equipLoading === t.title ? "…" : "Equip"}
                    </Text>
                  </Pressable>
                )}
              </View>
            ))
          )}
        </>
      )}

      {/* Awards */}
      {(awardsLoading || awards.length > 0) && (
        <>
          <Text style={styles.sectionTitle}>Awards</Text>
          {awardsLoading ? (
            <ActivityIndicator color={C.BRAND_GREEN} style={{ marginBottom: 16 }} />
          ) : (
            awards.map((a) => (
              <View key={a.id} style={styles.awardRow}>
                <Text style={styles.awardIcon}>
                  {a.category === "most_captures"  ? "🏴" :
                   a.category === "most_efficient" ? "⚡" :
                   a.category === "top_team"       ? "🏆" :
                                                     "🥇"}
                </Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.awardCategory}>
                    {a.category.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                  </Text>
                  <Text style={styles.awardDate}>
                    {new Date(a.created_at).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                  </Text>
                </View>
                {a.value > 0 && (
                  <Text style={styles.awardValue}>{a.value.toLocaleString()} pts</Text>
                )}
              </View>
            ))
          )}
        </>
      )}

      {/* Trophies — shown before housekeeping links */}
      {(stats?.trophies ?? []).length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Trophies</Text>
          {(stats?.trophies ?? []).map((t) => (
            <View key={t.id} style={styles.trophyRow}>
              <Text style={styles.trophyIcon}>
                {t.type === "global_champions" ? "🌍" : t.type === "district_champions" ? "🏆" : "⚡"}
              </Text>
              <View>
                <Text style={styles.trophyName}>
                  {t.type === "district_champions" ? "District Champions" :
                   t.type === "global_champions"   ? "Global Champions" : "Most Efficient"}
                </Text>
                <Text style={styles.trophyDate}>
                  {new Date(t.awarded_at).toLocaleDateString()}
                </Text>
              </View>
            </View>
          ))}
        </>
      )}

      {/* Sign out */}
      <Pressable style={styles.signOutBtn} onPress={handleSignOut}>
        <Text style={styles.signOutBtnText}>Sign Out</Text>
      </Pressable>

      {/* Delete account — required by Apple App Store */}
      <Pressable
        style={styles.deleteBtn}
        onPress={() => {
          Alert.alert(
            "Delete Account?",
            "This will permanently delete your account, stats, and team membership. This cannot be undone.",
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete Forever",
                style: "destructive",
                onPress: async () => {
                  try {
                    await playersApi.deleteAccount();
                    _statsCache = null;
                    _friendsCache = null;
                    await supabase.auth.signOut();
                    setPlayer(null);
                    router.replace("/login");
                  } catch (e: any) {
                    Alert.alert("Error", e.message);
                  }
                },
              },
            ],
          );
        }}
      >
        <Text style={styles.deleteBtnText}>Delete Account</Text>
      </Pressable>

      {/* How to play */}
      <Pressable style={styles.explainerBtn} onPress={() => router.push("/explainer")}>
        <Text style={styles.explainerBtnText}>How to play</Text>
      </Pressable>

      {/* Privacy policy */}
      <Pressable style={styles.privacyBtn} onPress={() => router.push("/privacy")}>
        <Text style={styles.privacyBtnText}>Privacy Policy</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.BG_PRIMARY, paddingTop: 56, paddingHorizontal: 20 },
  usernameRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 20 },
  username: { color: C.TEXT_PRIMARY, fontSize: 26, fontWeight: "800" },
  premiumBadge: { backgroundColor: C.GOLD, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  premiumBadgeText: { color: "#000", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  premiumCard: {
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  premiumCardActive: { borderColor: C.GOLD, backgroundColor: C.GOLD_BG },
  premiumCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  premiumCardLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  premiumIcon: { fontSize: 24 },
  premiumTitle: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "700" },
  premiumFeatures: { gap: 8 },
  premiumFeature: { color: C.TEXT_SECONDARY, fontSize: 13, lineHeight: 19 },
  premiumBtn: { backgroundColor: C.GOLD, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 8 },
  premiumBtnText: { color: "#000", fontSize: 14, fontWeight: "800" },
  card: { backgroundColor: C.BG_ELEVATED, borderRadius: 14, padding: 16, marginBottom: 16 },
  cardTitle: { color: C.TEXT_PRIMARY, fontSize: 18, fontWeight: "700", marginBottom: 4 },
  cardSub: { color: C.TEXT_SECONDARY, fontSize: 13, marginTop: 2 },
  colorHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  colorPreview: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: C.TEXT_PRIMARY },
  colorRow: { flexDirection: "row", gap: 10, flexWrap: "wrap" },
  colorSwatch: { width: 36, height: 36, borderRadius: 18 },
  colorSwatchActive: { borderWidth: 3, borderColor: C.TEXT_PRIMARY },
  xpBar: { height: 8, backgroundColor: C.BORDER_LIGHT, borderRadius: 4, overflow: "hidden" },
  xpFill: { height: "100%", backgroundColor: C.BRAND_GREEN, borderRadius: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 24 },
  statCard: {
    width: "47%",
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 12, padding: 14,
  },
  statVal: { color: C.BRAND_GREEN, fontSize: 20, fontWeight: "700" },
  statLabel: { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  sectionTitle: { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700", marginBottom: 12 },
  trophyRow: {
    flexDirection: "row", gap: 12, alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.BG_ELEVATED,
  },
  trophyIcon: { fontSize: 28 },
  trophyName: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "600" },
  trophyDate: { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  addFriendRow: { flexDirection: "row", gap: 10, marginBottom: 12 },
  addFriendBtn: {
    backgroundColor: C.BRAND_GREEN, borderRadius: 10,
    paddingHorizontal: 16, justifyContent: "center",
  },
  addFriendBtnText: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "700" },
  input: {
    backgroundColor: C.BG_ELEVATED, borderRadius: 10,
    padding: 12, color: C.TEXT_PRIMARY, fontSize: 15,
  },
  friendRow: {
    flexDirection: "row", alignItems: "center",
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.BG_ELEVATED,
  },
  friendName: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "600" },
  friendRecord: { fontSize: 12, marginTop: 2 },
  friendActions: { flexDirection: "row", gap: 8, alignItems: "center" },
  activeBattlePill: {
    backgroundColor: C.BRAND_GREEN_BG, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 5,
    borderWidth: 1, borderColor: "#2A4A2A",
  },
  activeBattlePillText: { color: C.BRAND_GREEN, fontSize: 12, fontWeight: "600" },
  challengeBtn: {
    backgroundColor: "#1A1530", borderRadius: 8,
    paddingHorizontal: 12, paddingVertical: 7,
    borderWidth: 1, borderColor: "#3A2A60",
  },
  challengeBtnText: { color: C.PURPLE, fontSize: 13, fontWeight: "700" },
  emptyFriends: { color: C.NEUTRAL, fontSize: 13, marginBottom: 20, textAlign: "center", paddingVertical: 12 },
  modalBackdrop: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "flex-end",
  },
  challengeSheet: {
    backgroundColor: C.BG_CARD, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 24, paddingBottom: 40,
  },
  challengeSheetTitle: { color: C.TEXT_PRIMARY, fontSize: 20, fontWeight: "800", marginBottom: 6 },
  challengeSheetSub: { color: C.TEXT_SECONDARY, fontSize: 13, marginBottom: 20 },
  challengeTypeBtn: {
    backgroundColor: C.BG_ELEVATED, borderRadius: 14, padding: 16,
    marginBottom: 10, borderWidth: 1, borderColor: C.BORDER,
  },
  challengeTypeBtnTeam:   { borderColor: "#3A2A60" },
  challengeTypeBtnLeague: { borderColor: "#1A3A2A" },
  challengeTypeBtnTitle:  { color: C.TEXT_PRIMARY, fontSize: 16, fontWeight: "700" },
  challengeTypeBtnSub:    { color: C.TEXT_TERTIARY, fontSize: 12, marginTop: 3 },
  cancelText: { color: "#999", textAlign: "center", paddingVertical: 10, fontSize: 15 },
  leagueTeamRow: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: C.BG_ELEVATED, borderRadius: 12, padding: 12, marginBottom: 8,
    borderWidth: 1, borderColor: "#222",
  },
  leagueTeamRowSelected: { borderColor: C.BRAND_GREEN, backgroundColor: "#0D1A0D" },
  leagueTeamDot: { width: 12, height: 12, borderRadius: 6 },
  leagueTeamName: { color: C.TEXT_PRIMARY, fontSize: 14, fontWeight: "700" },
  leagueTeamCap:  { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  signOutBtn: {
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 14,
    padding: 16,
    marginBottom: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.RED_BG,
  },
  signOutBtnText: { color: C.RED, fontSize: 15, fontWeight: "700" },
  deleteBtn: {
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 14,
    padding: 16,
    marginBottom: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.RED_BG,
  },
  deleteBtnText: { color: C.RED, fontSize: 13, fontWeight: "600", opacity: 0.7 },
  explainerBtn: {
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    alignItems: "center",
    borderWidth: 1,
    borderColor: C.BORDER,
  },
  explainerBtnText: { color: C.BRAND_GREEN, fontSize: 15, fontWeight: "700" },
  privacyBtn: {
    alignItems: "center",
    paddingVertical: 12,
    marginBottom: 16,
  },
  privacyBtnText: { color: C.NEUTRAL, fontSize: 13 },
  // Sticker grid
  stickerGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 24,
  },
  stickerCell: {
    width: "22%",
    aspectRatio: 1,
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
    borderWidth: 1.5,
    borderColor: C.BORDER,
    opacity: 0.5,
  },
  stickerCellEarned: {
    opacity: 1,
    borderWidth: 2,
  },
  stickerIcon: {
    fontSize: 22,
    marginBottom: 3,
  },
  stickerIconLocked: {
    opacity: 0.3,
  },
  stickerName: {
    color: C.TEXT_PRIMARY,
    fontSize: 9,
    fontWeight: "700",
    textAlign: "center",
    lineHeight: 11,
  },
  stickerNameLocked: {
    color: C.TEXT_TERTIARY,
  },
  stickerTier: {
    color: C.TEXT_MUTED,
    fontSize: 8,
    marginTop: 1,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  // Equipped title under username
  equippedTitle: {
    color: C.GOLD,
    fontSize: 14,
    fontStyle: "italic",
    marginTop: -14,
    marginBottom: 18,
    letterSpacing: 0.3,
  },
  // Titles section
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.BG_ELEVATED,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.BORDER,
    gap: 12,
  },
  titleNameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  titleName: { color: C.TEXT_PRIMARY, fontSize: 15, fontWeight: "700" },
  titleLocked: { color: C.NEUTRAL },
  equippedBadge: {
    backgroundColor: C.GOLD,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  equippedBadgeText: { color: "#000", fontSize: 10, fontWeight: "800" },
  titleProgressBar: {
    height: 5,
    backgroundColor: C.BORDER,
    borderRadius: 3,
    overflow: "hidden",
    marginBottom: 3,
  },
  titleProgressFill: {
    height: "100%",
    backgroundColor: C.BRAND_GREEN,
    borderRadius: 3,
  },
  titleProgressLabel: { color: C.TEXT_TERTIARY, fontSize: 11 },
  equipBtn: {
    backgroundColor: C.GOLD_BG,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: "#FFD70066",
  },
  equipBtnText: { color: C.GOLD, fontSize: 13, fontWeight: "700" },
  // Awards section
  awardRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.BG_ELEVATED,
  },
  awardIcon: { fontSize: 26 },
  awardCategory: { color: C.TEXT_PRIMARY, fontSize: 14, fontWeight: "600" },
  awardDate: { color: C.TEXT_SECONDARY, fontSize: 12, marginTop: 2 },
  awardValue: { color: C.GOLD, fontSize: 15, fontWeight: "700" },
});
