import { NextRequest, NextResponse, after } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteRepertoireLine } from "@/lib/repertoireLineDelete";
import { recomputeRepertoireLeaves } from "@/lib/repertoireLeaves";
import type { Prisma } from "@prisma/client";

// DELETE walks the user's (normally cached) tree to compute ancestor
// cleanup and then re-checks position references. 60s mirrors save-line
// and gives slack for a cold tree cache on a big repertoire.
export const maxDuration = 60;

/**
 * PATCH /api/repertoire-entries/[id]
 * Update a repertoire entry (name, notes)
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json();
    const { name, notes } = body;

    // Find the entry and verify ownership
    const entry = await prisma.repertoireEntry.findUnique({
      where: { id },
      include: {
        repertoire: true,
      },
    });

    if (!entry) {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    if (entry.repertoire.userId !== session.user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    // Update the entry
    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (notes !== undefined) updateData.notes = notes;
    
    const updatedEntry = await prisma.repertoireEntry.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({ entry: updatedEntry });
  } catch (error) {
    console.error("Error updating repertoire entry:", error);
    return NextResponse.json(
      { error: "Failed to update entry" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/repertoire-entries/[id]
 * Delete a repertoire entry and optionally its children
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const outcome = await deleteRepertoireLine(session.user.id, id);
    if (outcome.status === "not_found") {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }
    if (outcome.status === "forbidden") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }
    const { repertoireId, deletedCount, leavesUpdated } = outcome;

    // deleteRepertoireLine already fixed isLeaf from the tree it used.
    // Only an entry missing from that tree needs the full recompute,
    // deferred with `after()` so the response isn't held up.
    if (!leavesUpdated) {
      after(async () => {
        try {
          await recomputeRepertoireLeaves(repertoireId);
        } catch (err) {
          console.error("Failed to recompute isLeaf after delete-entry:", err);
        }
      });
    }

    return NextResponse.json({ success: true, deletedCount });
  } catch (error) {
    console.error("Error deleting repertoire entry:", error);
    return NextResponse.json(
      { error: "Failed to delete entry" },
      { status: 500 }
    );
  }
}
