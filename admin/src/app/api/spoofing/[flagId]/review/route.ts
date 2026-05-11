import { NextRequest, NextResponse } from "next/server";
import { reviewFlag } from "@/lib/terra-api";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ flagId: string }> }
) {
  const { flagId } = await params;
  const result = await reviewFlag(flagId);
  return NextResponse.json(result);
}
