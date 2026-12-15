/**
 * Server-side helpers for custom puzzles that touch the database.
 */

import { prisma } from "@/lib/prisma";

/**
 * Delete some of a user's custom puzzles.
 *
 * DrillSession.puzzleIds is a plain array, not a relation, so deleting a
 * puzzle would leave an active drill pointing at nothing. Active drills
 * that use any of these puzzles are abandoned first. Reviews cascade.
 * Only puzzles owned by userId are deleted, whatever ids are passed.
 */
export async function deleteCustomPuzzles(
  userId: string,
  puzzleIds: string[],
): Promise<number> {
  if (puzzleIds.length === 0) return 0;
  const [, result] = await prisma.$transaction([
    prisma.drillSession.updateMany({
      where: {
        userId,
        status: "active",
        puzzleIds: { hasSome: puzzleIds },
      },
      data: { status: "abandoned" },
    }),
    prisma.puzzle.deleteMany({
      where: { id: { in: puzzleIds }, ownerId: userId },
    }),
  ]);
  return result.count;
}
