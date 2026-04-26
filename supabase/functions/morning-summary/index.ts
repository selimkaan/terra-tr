/**
 * Terra — Morning Summary Edge Function
 * Scheduled via pg_cron at 07:45 local time (proxied to 15:45 UTC for PST).
 * Sends one push notification per player who:
 *   - Has a push token
 *   - Has been active in the last 7 days
 *   - Has at least one team-held base OR is at risk of losing one
 *
 * Notification content:
 *   - Bases held + points earned overnight
 *   - Number of bases at risk (lock about to expire)
 */
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

serve(async () => {
  // Get all active players with push tokens who have teams
  const { data: players } = await supabase
    .from("players")
    .select("id, username, team_id, city_id, push_token, last_active_at")
    .not("push_token", "is", null)
    .not("team_id", "is", null)
    .gt("last_active_at", new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());

  if (!players?.length) {
    return new Response(JSON.stringify({ sent: 0 }), { status: 200 });
  }

  const notifications = [];

  for (const player of players) {
    // Count bases held by team
    const { count: basesHeld } = await supabase
      .from("base_ownership")
      .select("base_id", { count: "exact" })
      .eq("team_id", player.team_id);

    // Count bases with lock expiring in next 2 hours (vulnerable)
    const twoHoursFromNow = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const { count: vulnerable } = await supabase
      .from("base_ownership")
      .select("base_id", { count: "exact" })
      .eq("team_id", player.team_id)
      .lt("lock_expires_at", twoHoursFromNow)
      .gt("lock_expires_at", new Date().toISOString());

    // Get season points earned overnight (last 8 hours)
    const eightHoursAgo = new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString();
    const { data: ticks } = await supabase
      .from("passive_point_ticks")
      .select("points")
      .eq("team_id", player.team_id)
      .gt("tick_at", eightHoursAgo);

    const overnightPts = ticks?.reduce((sum, t) => sum + t.points, 0) ?? 0;

    let body = `You hold ${basesHeld ?? 0} base${basesHeld !== 1 ? "s" : ""}`;
    if (overnightPts > 0) body += ` · +${overnightPts} pts overnight`;
    if (vulnerable && vulnerable > 0) body += ` · ⚠ ${vulnerable} base${vulnerable !== 1 ? "s" : ""} vulnerable`;

    notifications.push({
      to: player.push_token,
      title: "Good morning, Terra",
      body,
      data: { type: "morning_summary", team_id: player.team_id },
      sound: "default",
    });
  }

  // Send via Expo Push API
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(notifications),
  });

  const result = await res.json();
  return new Response(JSON.stringify({ sent: notifications.length, result }), { status: 200 });
});
