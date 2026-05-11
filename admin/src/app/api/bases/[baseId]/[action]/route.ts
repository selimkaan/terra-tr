import { NextRequest, NextResponse } from "next/server";
import { approveBase, rejectBase } from "@/lib/terra-api";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ baseId: string; action: string }> }
) {
  const { baseId, action } = await params;

  if (action === "approve") {
    const result = await approveBase(baseId);
    return NextResponse.json(result);
  }
  if (action === "reject") {
    const result = await rejectBase(baseId);
    return NextResponse.json(result);
  }
  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
