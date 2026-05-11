import { createAdminClient } from "@/lib/supabase-server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const dynamic = "force-dynamic";

async function getTeams() {
  const db = createAdminClient();
  const { data } = await db
    .from("teams")
    .select("id, name, color, city_id, total_points, season_points, member_count, created_at, captain_id, players!fk_captain(username)")
    .order("season_points", { ascending: false })
    .limit(100);
  return data ?? [];
}

async function getTeamBaseCounts() {
  const db = createAdminClient();
  const { data } = await db
    .from("base_ownership")
    .select("team_id")
    .not("team_id", "is", null);

  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    counts[row.team_id] = (counts[row.team_id] || 0) + 1;
  }
  return counts;
}

export default async function TeamsPage() {
  const [teams, baseCounts] = await Promise.all([
    getTeams(),
    getTeamBaseCounts(),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Teams</h1>
        <Badge variant="secondary">{teams.length} teams</Badge>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Team</TableHead>
                <TableHead>City</TableHead>
                <TableHead>Captain</TableHead>
                <TableHead className="text-right">Members</TableHead>
                <TableHead className="text-right">Bases Held</TableHead>
                <TableHead className="text-right">Season Pts</TableHead>
                <TableHead className="text-right">Total Pts</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {teams.map((t: Record<string, unknown>) => {
                const captain = t.players as Record<string, string> | null;
                const teamId = t.id as string;
                return (
                  <TableRow key={teamId}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: t.color as string }}
                        />
                        <span className="font-medium">{t.name as string}</span>
                      </div>
                    </TableCell>
                    <TableCell>{t.city_id as string}</TableCell>
                    <TableCell>
                      {captain?.username ?? (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {t.member_count as number}/5
                    </TableCell>
                    <TableCell className="text-right">
                      {baseCounts[teamId] ?? 0}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {t.season_points as number}
                    </TableCell>
                    <TableCell className="text-right">
                      {t.total_points as number}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(t.created_at as string).toLocaleDateString()}
                    </TableCell>
                  </TableRow>
                );
              })}
              {teams.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No teams yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
