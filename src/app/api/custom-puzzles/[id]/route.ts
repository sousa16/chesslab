/**
 * DELETE → remove one of the user's custom puzzles.
 * Another user's puzzle reads as not found.
 */

import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteCustomPuzzles } from "@/lib/customPuzzleStore";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(_req: Request, ctx: RouteContext) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.user.id;
    const { id } = await ctx.params;

    const puzzle = await prisma.puzzle.findUnique({
      where: { id },
      select: { ownerId: true },
    });
    if (!puzzle || puzzle.ownerId !== userId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    await deleteCustomPuzzles(userId, [id]);
    return NextResponse.json({ deleted: 1 });
  } catch (err) {
    console.error("Error deleting custom puzzle:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
