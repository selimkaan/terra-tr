/**
 * Terra — Morning Summary Edge Function
 * Triggered by Supabase pg_cron at 15:45 UTC (07:45 PST) — wired in migration 005.
 *
 * For each player with a push token active in the last 7 days:
 *   - Counts bases held (solo capture or team)
 *   - Counts unfortified bases vulnerable today
 *   - Sends one Expo push notification
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const today = new Date().toISOString().slice(0, 10);

  const { data: players, error } = await supabase
    .from("players")
    .select("id, username, push_token, season_points, team_id")
    .not("push_token", "is", null)
    .gt("last_active_at", sevenDaysAgo);

  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  if (!players?.length) return new Response(JSON.stringify({ sent: 0 }), { status: 200 });

  const messages: object[] = [];

  for (const player of players) {
    // Bases held — solo captures OR any base held by the player's team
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
        .or(`fortified_until.is.null,fortified_until.neq.${today}`);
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
        .or(`fortified_until.is.null,fortified_until.neq.${today}`);
      vulnCount = c2 ?? 0;
    }

    if (!heldCount) continue;

    const held = heldCount;
    const vuln = vulnCount;

    let body = `You hold ${held} base${held !== 1 ? "s" : ""} · ${player.season_points} pts this season`;
    if (vuln > 0) {
      body += ` · ⚠️ ${vuln} unfortified — at risk today`;
    } else if (held > 0) {
      body += " · All bases fortified";
    }

    messages.push({
      to: player.push_token,
      title: "Good morning, Terra",
      body,
      sound: "default",
      data: { type: "morning_summary" },
    });
  }

  // Expo accepts up to 100 messages per batch
  let sent = 0;
  for (let i = 0; i < messages.length; i += 100) {
    await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages.slice(i, i + 100)),
    });
    sent += Math.min(100, messages.length - i);
  }

  return new Response(JSON.stringify({ sent }), {
    headers: { "Content-Type": "application/json" },
  });
});
