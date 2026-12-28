/**
 * The user's due tactics-puzzle reviews, for the MCP connector: a summary
 * by rating, and clearing the ones below a rating.
 *
 * Only shared catalog (Lichess) puzzles count. Puzzles from the user's own
 * imported sets are left alone, so clearing easy tactics never touches them.
 */
import { prisma } from "@/lib/prisma";

const BAND_SIZE = 200;
const SAMPLE_SIZE = 20;

function dueCatalogWhere(userId: string, now: Date, belowRating?: number) {
  return {
    userId,
    nextReviewDate: { lte: now },
    puzzle: {
      ownerId: null,
      ...(belowRating !== undefined ? { rating: { lt: belowRating } } : {}),
    },
  };
}

export type DuePuzzleSummary = {
  dueTotal: number;
  byRating: { from: number; to: number; count: number }[];
  belowRating?: number;
  dueBelowRating?: number;
  examples?: { puzzleId: string; lichessId: string | null; rating: number; themes: string[] }[];
};

export async function getDuePuzzleSummary(
  userId: string,
  belowRating?: number,
  now: Date = new Date(),
): Promise<DuePuzzleSummary> {
  const due = await prisma.puzzleReview.findMany({
    where: dueCatalogWhere(userId, now),
    select: {
      puzzleId: true,
      puzzle: { select: { lichessId: true, rating: true, themes: true } },
    },
  });

  const bands = new Map<number, number>();
  for (const r of due) {
    const from = Math.floor(r.puzzle.rating / BAND_SIZE) * BAND_SIZE;
    bands.set(from, (bands.get(from) ?? 0) + 1);
  }
  const summary: DuePuzzleSummary = {
    dueTotal: due.length,
    byRating: [...bands.entries()]
      .sort(([a], [b]) => a - b)
      .map(([from, count]) => ({ from, to: from + BAND_SIZE - 1, count })),
  };

  if (belowRating !== undefined) {
    const below = due
      .filter((r) => r.puzzle.rating < belowRating)
      .sort((a, b) => a.puzzle.rating - b.puzzle.rating);
    summary.belowRating = belowRating;
    summary.dueBelowRating = below.length;
    summary.examples = below.slice(0, SAMPLE_SIZE).map((r) => ({
      puzzleId: r.puzzleId,
      lichessId: r.puzzle.lichessId,
      rating: r.puzzle.rating,
      themes: r.puzzle.themes,
    }));
  }
  return summary;
}

/**
 * Delete the user's due catalog-puzzle reviews rated below `belowRating`.
 * Their training history for those puzzles is lost; reviews that aren't due
 * yet, and puzzles at or above the rating, are kept.
 */
export async function clearDuePuzzles(
  userId: string,
  belowRating: number,
  now: Date = new Date(),
): Promise<number> {
  const { count } = await prisma.puzzleReview.deleteMany({
    where: dueCatalogWhere(userId, now, belowRating),
  });
  return count;
}
