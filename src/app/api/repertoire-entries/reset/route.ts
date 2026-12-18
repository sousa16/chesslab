/**
 * POST /api/repertoire-entries/reset
 *
 * Put repertoire moves back into "learning" (due now, as if new).
 * Body: { lineId } | { color: "white" | "black", family?: string }
 * See resetRepertoireProgress for what each scope covers.
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { resetRepertoireProgress, type ResetScope } from "@/lib/repertoireReset";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    let scope: ResetScope;
    if (typeof body?.lineId === "string" && body.lineId) {
      scope = { lineId: body.lineId };
    } else if (body?.color === "white" || body?.color === "black") {
      const family = typeof body.family === "string" ? body.family.trim() : "";
      scope = family ? { color: body.color, family } : { color: body.color };
    } else {
      return NextResponse.json(
        { error: "Give a lineId, or a color ('white' or 'black') with an optional family" },
        { status: 400 },
      );
    }

    const result = await resetRepertoireProgress(session.user.id, scope);
    if (result.status === "not_found") {
      return NextResponse.json({ error: "Line not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, resetCount: result.resetCount });
  } catch (error) {
    console.error("Error resetting repertoire progress:", error);
    return NextResponse.json({ error: "Failed to reset progress" }, { status: 500 });
  }
}
