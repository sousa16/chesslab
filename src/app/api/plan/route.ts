/**
 * GET /api/plan?week=YYYY-MM-DD
 *
 * The planner week containing that day (any day of the week works), with
 * chesslab's own activity for the same week. `week` defaults to the
 * server's current week; the client always sends its local date.
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { formatDay, parseDay, weekStartOf } from "@/lib/plan";
import { getWeek, getWeekActivity } from "@/lib/planStore";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const raw = request.nextUrl.searchParams.get("week");
  const day = raw ? parseDay(raw) : parseDay(formatDay(new Date()));
  if (!day) {
    return NextResponse.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  }
  const monday = weekStartOf(day);
  const [week, activity] = await Promise.all([
    getWeek(session.user.id, monday),
    getWeekActivity(session.user.id, monday),
  ]);
  return NextResponse.json({ ...week, activity }, { headers: { "Cache-Control": "private, no-store" } });
}
