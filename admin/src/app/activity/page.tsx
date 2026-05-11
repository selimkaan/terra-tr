import { createAdminClient } from "@/lib/supabase-server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

interface Session {
  id: string;
  base_id: string;
  status: string;
  cumulative_walk_secs: number;
  last_heartbeat_at: string;
  started_at: string;
  bases: { name: string } | null;
  players: { username: string } | null;
}

interface Capture {
  id: string;
  base_id: string;
  outcome: string;
  points_awarded: number;
  was_stronghold: boolean;
  completed_at: string;
  bases: { name: string } | null;
  players: { username: string } | null;
  teams: { name: string; color: string } | null;
}

interface Visit {
  id: string;
  points: number;
  awarded_at: string;
  bases: { name: string } | null;
  players: { username: string } | null;
}

async function getActiveSessions(): Promise<Session[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("capture_sessions")
    .select("id, base_id, status, cumulative_walk_secs, last_heartbeat_at, started_at, bases(name), players!capture_sessions_attacker_id_fkey(username)")
    .eq("status", "active")
    .order("started_at", { ascending: false })
    .limit(50);
  return (data as unknown as Session[]) ?? [];
}

async function getRecentCaptures(): Promise<Capture[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("capture_events")
    .select("id, base_id, outcome, points_awarded, was_stronghold, completed_at, bases(name), players!capture_events_attacker_id_fkey(username), teams!capture_events_attacker_team_fkey(name, color)")
    .order("completed_at", { ascending: false })
    .limit(30);
  return (data as unknown as Capture[]) ?? [];
}

async function getRecentVisits(): Promise<Visit[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("visit_bonuses")
    .select("id, points, awarded_at, bases(name), players!visit_bonuses_player_id_fkey(username)")
    .order("awarded_at", { ascending: false })
    .limit(20);
  return (data as unknown as Visit[]) ?? [];
}

export default async function ActivityPage() {
  const [sessions, captures, visits] = await Promise.all([
    getActiveSessions(),
    getRecentCaptures(),
    getRecentVisits(),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Live Activity</h1>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Active Capture Sessions
            <Badge>{sessions.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No active captures right now.
            </p>
          ) : (
            <div className="space-y-2">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-md border p-3 text-sm"
                >
                  <div>
                    <span className="font-medium">
                      {s.players?.username ?? "Unknown"}
                    </span>{" "}
                    capturing{" "}
                    <span className="font-medium">
                      {s.bases?.name ?? s.base_id}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>{s.cumulative_walk_secs}s walked</span>
                    <span>
                      Last heartbeat:{" "}
                      {new Date(s.last_heartbeat_at).toLocaleTimeString()}
                    </span>
                    <Badge variant="outline">active</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent Captures</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {captures.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-md border p-2 text-sm"
                >
                  <div>
                    <span className="font-medium">
                      {c.players?.username ?? "?"}
                    </span>
                    {c.teams && (
                      <span
                        className="ml-1 text-xs"
                        style={{ color: c.teams.color }}
                      >
                        [{c.teams.name}]
                      </span>
                    )}{" "}
                    &rarr; {c.bases?.name ?? c.base_id}
                    {c.was_stronghold && " (Stronghold!)"}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        c.outcome === "success" ? "default" : "secondary"
                      }
                    >
                      {c.outcome}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      +{c.points_awarded}
                    </span>
                  </div>
                </div>
              ))}
              {captures.length === 0 && (
                <p className="text-sm text-muted-foreground">No captures yet.</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Visits</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {visits.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded-md border p-2 text-sm"
                >
                  <div>
                    <span className="font-medium">
                      {v.players?.username ?? "?"}
                    </span>{" "}
                    visited {v.bases?.name ?? "unknown base"}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    +{v.points} pts
                  </span>
                </div>
              ))}
              {visits.length === 0 && (
                <p className="text-sm text-muted-foreground">No visits yet.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
