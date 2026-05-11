import { createAdminClient } from "@/lib/supabase-server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  MapPin,
  Users,
  Trophy,
  ShieldAlert,
  Crosshair,
  Activity,
} from "lucide-react";

export const dynamic = "force-dynamic";

async function getStats() {
  const db = createAdminClient();

  const [players, teams, bases, pendingBases, flags, captures, activeSessions] =
    await Promise.all([
      db.from("players").select("id", { count: "exact", head: true }),
      db.from("teams").select("id", { count: "exact", head: true }),
      db.from("bases").select("id", { count: "exact", head: true }).eq("status", "approved"),
      db.from("bases").select("id", { count: "exact", head: true }).eq("status", "pending"),
      db.from("spoofing_flags").select("id", { count: "exact", head: true }).eq("reviewed", false),
      db.from("capture_events").select("id", { count: "exact", head: true }),
      db.from("capture_sessions").select("id", { count: "exact", head: true }).eq("status", "active"),
    ]);

  // DAU: players active in last 24h
  const yesterday = new Date(Date.now() - 86400000).toISOString();
  const dau = await db
    .from("players")
    .select("id", { count: "exact", head: true })
    .gte("last_active_at", yesterday);

  return {
    totalPlayers: players.count ?? 0,
    totalTeams: teams.count ?? 0,
    totalBases: bases.count ?? 0,
    pendingBases: pendingBases.count ?? 0,
    unreviewedFlags: flags.count ?? 0,
    totalCaptures: captures.count ?? 0,
    activeSessions: activeSessions.count ?? 0,
    dau: dau.count ?? 0,
  };
}

interface RecentCapture {
  id: string;
  base_id: string;
  outcome: string;
  points_awarded: number;
  completed_at: string;
  bases: { name: string } | null;
  players: { username: string } | null;
}

async function getRecentCaptures(): Promise<RecentCapture[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("capture_events")
    .select("id, base_id, outcome, points_awarded, completed_at, bases(name), players!capture_events_attacker_id_fkey(username)")
    .order("completed_at", { ascending: false })
    .limit(10);
  return (data as unknown as RecentCapture[]) ?? [];
}

export default async function OverviewPage() {
  const [stats, recentCaptures] = await Promise.all([
    getStats(),
    getRecentCaptures(),
  ]);

  const kpis = [
    { label: "Total Players", value: stats.totalPlayers, icon: Users },
    { label: "DAU (24h)", value: stats.dau, icon: Activity },
    { label: "Teams", value: stats.totalTeams, icon: Trophy },
    { label: "Approved Bases", value: stats.totalBases, icon: MapPin },
    { label: "Active Captures", value: stats.activeSessions, icon: Crosshair },
    { label: "Total Captures", value: stats.totalCaptures, icon: Crosshair },
    { label: "Pending Bases", value: stats.pendingBases, icon: MapPin, alert: stats.pendingBases > 0 },
    { label: "Spoofing Flags", value: stats.unreviewedFlags, icon: ShieldAlert, alert: stats.unreviewedFlags > 0 },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Overview</h1>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <Card key={kpi.label}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {kpi.label}
              </CardTitle>
              <kpi.icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-2">
                <span className="text-2xl font-bold">{kpi.value}</span>
                {kpi.alert && (
                  <Badge variant="destructive" className="text-xs">
                    Needs attention
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Captures</CardTitle>
        </CardHeader>
        <CardContent>
          {recentCaptures.length === 0 ? (
            <p className="text-sm text-muted-foreground">No captures yet.</p>
          ) : (
            <div className="space-y-3">
              {recentCaptures.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between rounded-md border p-3 text-sm"
                  >
                    <div>
                      <span className="font-medium">
                        {c.players?.username ?? "Unknown"}
                      </span>{" "}
                      captured{" "}
                      <span className="font-medium">
                        {c.bases?.name ?? c.base_id}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          c.outcome === "success" ? "default" : "secondary"
                        }
                      >
                        {c.outcome}
                      </Badge>
                      <span className="text-muted-foreground">
                        +{c.points_awarded} pts
                      </span>
                    </div>
                  </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
