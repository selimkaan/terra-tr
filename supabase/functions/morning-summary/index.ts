/**
 * Terra — Morning Summary Edge Function
 * Triggered hourly by pg_cron — processes cities where local time is 07:45–08:04.
 * This city-aware approach replaces the original UTC-fixed schedule.
 *
 * For each active player in a matching city:
 *   - Counts bases held (solo capture or team)
 *   - Counts unfortified bases vulnerable today
 *   - Sends one Expo push notification
 *
 * Skips players inactive for 7+ days (no spam to churned users).
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

Deno.serve(async (req) => {
  // Auth: only pg_cron (service role) may call this function.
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
  const { data: cities } = await supabase
    .from("cities")
    .select("id, timezone");

  if (!cities?.length) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_cities" }), { status: 200 });
  }

  // Filter to cities where it's currently 07:45-08:04 local time
  const now = new Date();
  const targetCityIds = cities.filter((city) => {
    try {
      const localTime = new Date(now.toLocaleString("en-US", { timeZone: city.timezone }));
      const hour = localTime.getHours();
      const minute = localTime.getMinutes();
      return hour === 7 && minute >= 45 || hour === 8 && minute < 5;
    } catch {
      return false;
    }
  }).map((c) => c.id);

  if (targetCityIds.length === 0) {
    return new Response(JSON.stringify({ sent: 0, reason: "no_cities_at_0745" }), { status: 200 });
  }

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Fetch active players in cities where it's morning
  const { data: players, error } = await supabase
    .from("players")
    .select("id, username, push_token, season_points, team_id, city_id")
    .in("city_id", targetCityIds)
    .not("push_token", "is", null)
    .gt("last_active_at", sevenDaysAgo);

  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  if (!players?.length) return new Response(JSON.stringify({ sent: 0 }), { status: 200 });

  const messages: object[] = [];

  for (const player of players) {
    const today = new Date().toISOString().slice(0, 10);

    let heldCount = 0;
    let vulnCount = 0;

    if (player.team_id) {
      const { count: c1 } = await supabase
        .from("base_ownership")
        .select("base_id", { count: "exact", head: true })
        .or(`captured_by.eq.${player.id},team_id.eq.${player.team_id}`);
      heldCount = c1 ?? 0;

      const { count: c2 } = await supabase
        .from("base_ownership")
        .select("base_id", { count: "exact", head: true })
        .or(`captured_by.eq.${player.id},team_id.eq.${player.team_id}`)
        .or(`fortified_until.is.null,fortified_until.lt.${today}`);
      vulnCount = c2 ?? 0;
    } else {
      const { count: c1 } = await supabase
        .from("base_ownership")
        .select("base_id", { count: "exact", head: true })
        .eq("captured_by", player.id);
      heldCount = c1 ?? 0;

      const { count: c2 } = await supabase
        .from("base_ownership")
        .select("base_id", { count: "exact", head: true })
        .eq("captured_by", player.id)
        .or(`fortified_until.is.null,fortified_until.lt.${today}`);
      vulnCount = c2 ?? 0;
    }

    if (!heldCount) continue;

    let body = `You hold ${heldCount} base${heldCount !== 1 ? "s" : ""} · ${player.season_points} pts this season`;
    if (vulnCount > 0) {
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
