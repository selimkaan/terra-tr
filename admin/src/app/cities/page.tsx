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

async function getCities() {
  const db = createAdminClient();
  const { data } = await db
    .from("cities")
    .select("id, name, country, timezone, created_at")
    .order("name");
  return data ?? [];
}

async function getCityStats() {
  const db = createAdminClient();

  // Player counts per city
  const { data: playerRows } = await db
    .from("players")
    .select("city_id");
  const playerCounts: Record<string, number> = {};
  for (const r of playerRows ?? []) {
    if (r.city_id) playerCounts[r.city_id] = (playerCounts[r.city_id] || 0) + 1;
  }

  // Base counts per city
  const { data: baseRows } = await db
    .from("bases")
    .select("city_id")
    .eq("status", "approved");
  const baseCounts: Record<string, number> = {};
  for (const r of baseRows ?? []) {
    baseCounts[r.city_id] = (baseCounts[r.city_id] || 0) + 1;
  }

  // Team counts per city
  const { data: teamRows } = await db.from("teams").select("city_id");
  const teamCounts: Record<string, number> = {};
  for (const r of teamRows ?? []) {
    teamCounts[r.city_id] = (teamCounts[r.city_id] || 0) + 1;
  }

  return { playerCounts, baseCounts, teamCounts };
}

export default async function CitiesPage() {
  const [cities, stats] = await Promise.all([getCities(), getCityStats()]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Cities</h1>
        <Badge variant="secondary">{cities.length} cities</Badge>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>City</TableHead>
                <TableHead>ID</TableHead>
                <TableHead>Country</TableHead>
                <TableHead>Timezone</TableHead>
                <TableHead className="text-right">Players</TableHead>
                <TableHead className="text-right">Teams</TableHead>
                <TableHead className="text-right">Bases</TableHead>
                <TableHead>Added</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cities.map((c: Record<string, unknown>) => {
                const id = c.id as string;
                return (
                  <TableRow key={id}>
                    <TableCell className="font-medium">
                      {c.name as string}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {id}
                    </TableCell>
                    <TableCell>{c.country as string}</TableCell>
                    <TableCell className="text-xs">
                      {c.timezone as string}
                    </TableCell>
                    <TableCell className="text-right">
                      {stats.playerCounts[id] ?? 0}
                    </TableCell>
                    <TableCell className="text-right">
                      {stats.teamCounts[id] ?? 0}
                    </TableCell>
                    <TableCell className="text-right">
                      {stats.baseCounts[id] ?? 0}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(c.created_at as string).toLocaleDateString()}
                    </TableCell>
                  </TableRow>
                );
              })}
              {cities.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-muted-foreground"
                  >
                    No cities configured.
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
