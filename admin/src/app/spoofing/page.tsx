import { createAdminClient } from "@/lib/supabase-server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FlagActions } from "./flag-actions";

export const dynamic = "force-dynamic";

async function getFlags(reviewed: boolean) {
  const db = createAdminClient();
  const { data } = await db
    .from("spoofing_flags")
    .select("id, player_id, reason, severity, flagged_at, reviewed, players(username)")
    .eq("reviewed", reviewed)
    .order("flagged_at", { ascending: false })
    .limit(100);
  return data ?? [];
}

export default async function SpoofingPage() {
  const [unreviewed, reviewed] = await Promise.all([
    getFlags(false),
    getFlags(true),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Anti-Spoofing Review</h1>

      <Tabs defaultValue="unreviewed">
        <TabsList>
          <TabsTrigger value="unreviewed">
            Unreviewed ({unreviewed.length})
          </TabsTrigger>
          <TabsTrigger value="reviewed">
            Reviewed ({reviewed.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="unreviewed">
          <FlagList flags={unreviewed} showActions />
        </TabsContent>
        <TabsContent value="reviewed">
          <FlagList flags={reviewed} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function FlagList({
  flags,
  showActions,
}: {
  flags: Record<string, unknown>[];
  showActions?: boolean;
}) {
  if (flags.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          No flags in this category.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-2">
      {flags.map((flag) => {
        const player = flag.players as Record<string, string> | null;
        const severity = flag.severity as string;
        return (
          <Card key={flag.id as string}>
            <CardContent className="flex items-center justify-between py-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">
                    {player?.username ?? "Unknown player"}
                  </span>
                  <Badge
                    variant={
                      severity === "high"
                        ? "destructive"
                        : severity === "medium"
                          ? "default"
                          : "secondary"
                    }
                  >
                    {severity}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {flag.reason as string}
                </p>
                <p className="text-xs text-muted-foreground">
                  {new Date(flag.flagged_at as string).toLocaleString()}
                </p>
              </div>
              {showActions && <FlagActions flagId={flag.id as string} />}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
