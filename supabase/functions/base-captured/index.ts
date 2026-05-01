/**
 * Terra — Base Captured Edge Function
 * Called by the FastAPI backend after a successful capture.
 * Sends a push notification to the previous base owner (and their team captain).
 *
 * POST body: { base_name, attacker_username, prev_owner_id, prev_team_id }
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { base_name, attacker_username, prev_owner_id, prev_team_id } =
    await req.json();

  const recipients = new Set<string>();

  // Notify previous solo owner
  if (prev_owner_id) recipients.add(prev_owner_id);

  // Notify all team members if it was a team base
  if (prev_team_id) {
    const { data: members } = await supabase
      .from("players")
      .select("id")
      .eq("team_id", prev_team_id)
      .not("push_token", "is", null);

    for (const m of members ?? []) recipients.add(m.id);
  }

  if (recipients.size === 0) {
    return new Response(JSON.stringify({ sent: 0 }), { status: 200 });
  }

  // Fetch push tokens for all recipients
  const { data: players } = await supabase
    .from("players")
    .select("push_token")
    .in("id", [...recipients])
    .not("push_token", "is", null);

  const attacker = attacker_username ?? "Someone";
  const messages = (players ?? []).map((p) => ({
    to: p.push_token,
    title: `${base_name} was captured!`,
    body: `${attacker} just took it. Their lock expires at midnight — be first there tomorrow to reclaim it.`,
    sound: "default",
    data: { type: "base_captured" },
  }));

  if (messages.length === 0) {
    return new Response(JSON.stringify({ sent: 0 }), { status: 200 });
  }

  // Batch to Expo (100 per request)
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
