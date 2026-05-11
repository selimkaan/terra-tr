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
import { PlayerSearch } from "./player-search";

export const dynamic = "force-dynamic";

async function getPlayers(search?: string) {
  const db = createAdminClient();
  let query = db
    .from("players")
    .select("id, username, city_id, team_id, xp, total_points, season_points, all_time_captures, capture_tokens, last_active_at, ftue_completed, created_at, teams(name, color)")
    .order("last_active_at", { ascending: false, nullsFirst: false })
    .limit(100);

  if (search) {
    query = query.ilike("username", `%${search}%`);
  }

  const { data } = await query;
  return data ?? [];
}

export default async function PlayersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const players = await getPlayers(q);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Players</h1>
        <Badge variant="secondary">{players.length} shown</Badge>
      </div>

      <PlayerSearch defaultValue={q} />

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Username</TableHead>
                <TableHead>Team</TableHead>
                <TableHead className="text-right">XP</TableHead>
                <TableHead className="text-right">Season Pts</TableHead>
                <TableHead className="text-right">Captures</TableHead>
                <TableHead className="text-right">Tokens</TableHead>
                <TableHead>FTUE</TableHead>
                <TableHead>Last Active</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {players.map((p: Record<string, unknown>) => {
                const team = p.teams as Record<string, string> | null;
                return (
                  <TableRow key={p.id as string}>
                    <TableCell className="font-medium">
                      {(p.username as string) ?? (
                        <span className="text-muted-foreground">anonymous</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {team ? (
                        <span style={{ color: team.color }}>
                          {team.name}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">{p.xp as number}</TableCell>
                    <TableCell className="text-right">
                      {p.season_points as number}
                    </TableCell>
                    <TableCell className="text-right">
                      {p.all_time_captures as number}
                    </TableCell>
                    <TableCell className="text-right">
                      {p.capture_tokens as number}/5
                    </TableCell>
                    <TableCell>
                      <Badge variant={p.ftue_completed ? "default" : "outline"}>
                        {p.ftue_completed ? "Done" : "No"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {p.last_active_at
                        ? new Date(p.last_active_at as string).toLocaleString()
                        : "Never"}
                    </TableCell>
                  </TableRow>
                );
              })}
              {players.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No players found.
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
