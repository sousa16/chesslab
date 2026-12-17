/**
 * POST /api/plan/copy  Body: { from: "YYYY-MM-DD", to: "YYYY-MM-DD" }
 * Copies every item of the week containing `from` into the week
 * containing `to`, on the same weekdays, as to-do. → { created }
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { parseDay, weekStartOf } from "@/lib/plan";
import { PlanLimitError, copyWeek } from "@/lib/planStore";

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const from = parseDay(body?.from);
  const to = parseDay(body?.to);
  if (!from || !to) {
    return NextResponse.json({ error: "from and to must be YYYY-MM-DD" }, { status: 400 });
  }
  const fromMonday = weekStartOf(from);
  const toMonday = weekStartOf(to);
  if (fromMonday.getTime() === toMonday.getTime()) {
    return NextResponse.json({ error: "Pick two different weeks" }, { status: 400 });
  }
  try {
    const created = await copyWeek(session.user.id, fromMonday, toMonday);
    return NextResponse.json({ created });
  } catch (err) {
    if (err instanceof PlanLimitError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}
