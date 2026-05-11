import { createAdminClient } from "@/lib/supabase-server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BaseActions } from "./base-actions";

export const dynamic = "force-dynamic";

async function getBases(status?: string) {
  const db = createAdminClient();
  let query = db
    .from("bases")
    .select("id, name, type, city_id, status, created_at, location")
    .order("created_at", { ascending: false });
  if (status) query = query.eq("status", status);
  const { data } = await query.limit(200);
  return data ?? [];
}

async function getBaseOwnership() {
  const db = createAdminClient();
  const { data } = await db
    .from("base_ownership")
    .select("base_id, team_id, is_stronghold, consecutive_days, teams(name, color)");
  const map: Record<string, Record<string, unknown>> = {};
  for (const row of data ?? []) {
    map[row.base_id] = row;
  }
  return map;
}

export default async function BasesPage() {
  const [allBases, ownership] = await Promise.all([
    getBases(),
    getBaseOwnership(),
  ]);

  const pending = allBases.filter((b) => b.status === "pending");
  const approved = allBases.filter((b) => b.status === "approved");
  const rejected = allBases.filter((b) => b.status === "rejected");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Base Management</h1>

      <Tabs defaultValue={pending.length > 0 ? "pending" : "approved"}>
        <TabsList>
          <TabsTrigger value="pending">
            Pending ({pending.length})
          </TabsTrigger>
          <TabsTrigger value="approved">
            Approved ({approved.length})
          </TabsTrigger>
          <TabsTrigger value="rejected">
            Rejected ({rejected.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="pending">
          <BaseList bases={pending} ownership={ownership} showActions />
        </TabsContent>
        <TabsContent value="approved">
          <BaseList bases={approved} ownership={ownership} />
        </TabsContent>
        <TabsContent value="rejected">
          <BaseList bases={rejected} ownership={ownership} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BaseList({
  bases,
  ownership,
  showActions,
}: {
  bases: Record<string, unknown>[];
  ownership: Record<string, Record<string, unknown>>;
  showActions?: boolean;
}) {
  if (bases.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          No bases in this category.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-2">
      {bases.map((base) => {
        const own = ownership[base.id as string];
        const team = own?.teams as Record<string, string> | null;
        return (
          <Card key={base.id as string}>
            <CardContent className="flex items-center justify-between py-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{base.name as string}</span>
                  <Badge variant="outline">{base.type as string}</Badge>
                  <Badge variant="secondary">{base.city_id as string}</Badge>
                </div>
                <div className="text-xs text-muted-foreground">
                  ID: {base.id as string}
                  {team && (
                    <>
                      {" "}| Held by:{" "}
                      <span
                        style={{ color: team.color }}
                        className="font-medium"
                      >
                        {team.name}
                      </span>
                      {own?.is_stronghold && " (Stronghold)"}
                    </>
                  )}
                </div>
              </div>
              {showActions && <BaseActions baseId={base.id as string} />}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
