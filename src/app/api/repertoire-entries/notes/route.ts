/**
 * GET /api/repertoire-entries/notes?color=white|black
 * Every noted move of that colour: { notes: [{ fen, move (UCI), note }] }.
 * Used by the line viewer on Home to show a note as you step through a line.
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { listMoveNotes } from "@/lib/repertoireNotes";

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const color = request.nextUrl.searchParams.get("color");
  if (color !== "white" && color !== "black") {
    return NextResponse.json({ error: "color must be white or black" }, { status: 400 });
  }
  try {
    return NextResponse.json({ notes: await listMoveNotes(session.user.id, color) });
  } catch (error) {
    console.error("Error loading move notes:", error);
    return NextResponse.json({ error: "Failed to load notes" }, { status: 500 });
  }
}
