/**
 * PUT /api/plan/note  Body: { week: "YYYY-MM-DD", notes: string }
 * Saves the review notes of the week containing `week`; empty notes
 * remove them. → { note }
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { MAX_WEEK_NOTES_LENGTH, parseDay, weekStartOf } from "@/lib/plan";
import { setWeekNote } from "@/lib/planStore";

export async function PUT(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const day = parseDay(body?.week);
  if (!day) return NextResponse.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  if (typeof body?.notes !== "string") {
    return NextResponse.json({ error: "notes must be text" }, { status: 400 });
  }
  if (body.notes.length > MAX_WEEK_NOTES_LENGTH) {
    return NextResponse.json(
      { error: `notes must be at most ${MAX_WEEK_NOTES_LENGTH} characters` },
      { status: 400 },
    );
  }
  const note = await setWeekNote(session.user.id, weekStartOf(day), body.notes);
  return NextResponse.json({ note });
}
