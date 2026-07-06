/**
 * Terra — Morning Summary Edge Function
 * Triggered hourly by pg_cron — processes cities where local time is 07:45–08:04.
 *
 * FREE players get:
 *   - Bases held count, season points, unfortified count
 *
 * PREMIUM players get a full intelligence report:
 *   - Everything free gets PLUS:
 *   - Pts/hr earnings breakdown
 *   - Top 3 rising enemy bases (highest capture_bonus_pts nearby)
 *   - Corridor status (size, multiplier, growth potential)
 *   - Bases at risk (unfortified, with attacker value shown)
 *   - Leaderboard rank
 *
 * Skips players inactive for 7+ days.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

Deno.serve(async (req) => {
  const authHeader = req.headers.get("Authorization") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!serviceKey || authHeader !== `Bearer ${serviceKey}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    serviceKey,
  );

  // Find cities where local time is approximately 07:45
  const { data: cities } = await supabase.from("cities").select("id, timezone");
  if (!cities?.length) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_cities" }), { status: 200 });
  }

  const now = new Date();
  const targetCityIds = cities.filter((city) => {
    try {
      const localTime = new Date(now.toLocaleString("en-US", { timeZone: city.timezone }));
      const hour = localTime.getHours();
      const minute = localTime.getMinutes();
      return (hour === 7 && minute >= 45) || (hour === 8 && minute < 5);
    } catch {
      return false;
    }
  }).map((c) => c.id);

  if (targetCityIds.length === 0) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_cities_at_0745" }), { status: 200 });
  }

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Fetch active players in morning cities
  const { data: players, error } = await supabase
    .from("players")
    .select("id, username, push_token, season_points, team_id, city_id, is_premium")
    .in("city_id", targetCityIds)
    .not("push_token", "is", null)
    .gt("last_active_at", sevenDaysAgo);

  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  if (!players?.length) return new Response(JSON.stringify({ sent: 0 }), { status: 200 });

  const messages: object[] = [];

  for (const player of players) {
    const today = new Date().toISOString().slice(0, 10);

    // Base counts (shared between free and premium)
    const ownFilter = player.team_id
      ? `captured_by.eq.${player.id},team_id.eq.${player.team_id}`
      : `captured_by.eq.${player.id}`;

    const { count: heldCount } = await supabase
      .from("base_ownership")
      .select("base_id", { count: "exact", head: true })
      .or(ownFilter);

    const { count: vulnCount } = await supabase
      .from("base_ownership")
      .select("base_id", { count: "exact", head: true })
      .or(ownFilter)
      .or(`fortified_until.is.null,fortified_until.lt.${today}`);

    if (!heldCount) {
      // Zero-base players are the churn-risk cohort (new players, players who
      // lost everything, and EVERYONE on the morning after the season reset).
      // The only design-approved skip is 7-day inactivity — never silence these.
      const { data: openBases } = await supabase
        .from("base_ownership")
        .select("base_id, capture_bonus_pts, bases!inner(name, city_id)")
        .eq("bases.city_id", player.city_id)
        .not("captured_by", "is", null)
        .order("capture_bonus_pts", { ascending: false })
        .limit(1);

      const top = openBases?.[0];
      const body = top
        ? `${(top as any).bases?.name ?? "A nearby base"} is worth +${(top.capture_bonus_pts ?? 50) + 25} pts right now. Go take it.`
        : "The district is wide open — every base is up for grabs. Capture your first one today.";

      messages.push({
        to: player.push_token,
        title: "Your district awaits",
        body,
        sound: "default",
        channelId: "morning-summary",
        data: { type: "morning_summary", held_count: 0 },
      });
      continue;
    }

    if (player.is_premium) {
      // ── PREMIUM INTELLIGENCE REPORT ──────────────────────────────────

      // 1. Pts/hr — sum from owned bases
      const { data: ownedBases } = await supabase
        .from("base_ownership")
        .select("base_id, consecutive_days, is_stronghold, fortified_until, capture_bonus_pts, bases!inner(name)")
        .or(ownFilter);

      let ptsPerHour = 0;
      const atRiskBases: string[] = [];
      for (const b of ownedBases ?? []) {
        // Simplified pts/hr (base rate * 1.0 corridor + days, no BFS in edge function)
        const days = Math.min(b.consecutive_days ?? 0, 7);
        ptsPerHour += 2 + days; // base rate without corridor — approximate
        if (!b.fortified_until || b.fortified_until < today) {
          const baseName = (b as any).bases?.name ?? b.base_id;
          const value = (b.capture_bonus_pts ?? 50) + 25 + (b.is_stronghold ? 20 : 0);
          atRiskBases.push(`${baseName} (+${value})`);
        }
      }

      // 2. Rising targets — top 3 highest-value enemy bases in the city
      //    Exclude bases owned by the player or their team
      let risingQuery = supabase
        .from("base_ownership")
        .select("base_id, capture_bonus_pts, is_stronghold, team_id, bases!inner(name, city_id)")
        .eq("bases.city_id", player.city_id)
        .not("captured_by", "is", null)
        .not("captured_by", "eq", player.id);
      if (player.team_id) {
        risingQuery = risingQuery.not("team_id", "eq", player.team_id);
      }
      const { data: risingBases } = await risingQuery
        .order("capture_bonus_pts", { ascending: false })
        .limit(3);

      const risingList = (risingBases ?? []).map((b) => {
        const name = (b as any).bases?.name ?? b.base_id;
        const pts = (b.capture_bonus_pts ?? 50) + 25 + (b.is_stronghold ? 20 : 0);
        return `${name} (+${pts})`;
      });

      // 3. Leaderboard rank
      const { count: rankAbove } = await supabase
        .from("players")
        .select("id", { count: "exact", head: true })
        .eq("city_id", player.city_id)
        .gt("season_points", player.season_points);
      const rank = (rankAbove ?? 0) + 1;

      // Build premium body
      let body = `📊 Intel Report\n`;
      body += `🏰 ${heldCount} bases · +${ptsPerHour} pts/hr · #${rank} in district\n`;

      if (atRiskBases.length > 0) {
        body += `⚠️ ${atRiskBases.length} unfortified: ${atRiskBases.slice(0, 2).join(", ")}`;
        if (atRiskBases.length > 2) body += ` +${atRiskBases.length - 2} more`;
        body += `\n`;
      } else {
        body += `🛡️ All bases fortified\n`;
      }

      if (risingList.length > 0) {
        body += `🎯 Top targets: ${risingList.join(", ")}`;
      }

      messages.push({
        to: player.push_token,
        title: `Good morning, ${player.username ?? "Commander"}`,
        body: body.trim(),
        sound: "default",
        channelId: "morning-summary",
        data: {
          type: "morning_summary",
          is_premium: true,
          held_count: heldCount,
          vuln_count: vulnCount ?? 0,
          pts_per_hour: ptsPerHour,
          rank,
          rising_targets: risingList,
          at_risk: atRiskBases.slice(0, 3),
        },
      });
    } else {
      // ── FREE MORNING SUMMARY ──────────────────────────────────────────

      let body = `You hold ${heldCount} base${heldCount !== 1 ? "s" : ""} · ${player.season_points} pts this season`;
      if ((vulnCount ?? 0) > 0) {
        body += ` · ⚠️ ${vulnCount} unfortified — at risk today`;
      } else {
        body += " · All bases fortified 🛡️";
      }

      messages.push({
        to: player.push_token,
        title: "Good morning, Terra",
        body,
        sound: "default",
        channelId: "morning-summary",
        data: { type: "morning_summary" },
      });
    }
  }

  // Batch to Expo (100 per request)
  let sent = 0;
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    const resp = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(batch),
    });
    if (resp.ok) sent += batch.length;
  }

  return new Response(JSON.stringify({ sent, cities: targetCityIds.length }), {
    headers: { "Content-Type": "application/json" },
  });
});
