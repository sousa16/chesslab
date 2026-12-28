import { clearDuePuzzles, getDuePuzzleSummary } from "@/lib/puzzleQueue";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: { puzzleReview: { findMany: jest.fn(), deleteMany: jest.fn() } },
}));

const mp = prisma as unknown as { puzzleReview: { findMany: jest.Mock; deleteMany: jest.Mock } };
const now = new Date("2026-12-28T12:00:00Z");
const due = (puzzleId: string, rating: number) => ({
  puzzleId,
  puzzle: { lichessId: `L${puzzleId}`, rating, themes: ["fork"] },
});

beforeEach(() => jest.clearAllMocks());

it("summarises due catalog puzzles by 200-point band", async () => {
  mp.puzzleReview.findMany.mockResolvedValue([due("a", 812), due("b", 950), due("c", 1810), due("d", 1999)]);
  const s = await getDuePuzzleSummary("user-1", undefined, now);
  expect(mp.puzzleReview.findMany.mock.calls[0][0].where).toEqual({
    userId: "user-1",
    nextReviewDate: { lte: now },
    puzzle: { ownerId: null },
  });
  expect(s).toEqual({
    dueTotal: 4,
    byRating: [
      { from: 800, to: 999, count: 2 },
      { from: 1800, to: 1999, count: 2 },
    ],
  });
});

it("lists what clearing below a rating would remove, easiest first", async () => {
  mp.puzzleReview.findMany.mockResolvedValue([due("a", 1500), due("b", 812), due("c", 1810)]);
  const s = await getDuePuzzleSummary("user-1", 1800, now);
  expect(s.dueBelowRating).toBe(2);
  expect(s.examples?.map((e) => e.rating)).toEqual([812, 1500]);
});

it("deletes only the owner's due catalog reviews below the rating", async () => {
  mp.puzzleReview.deleteMany.mockResolvedValue({ count: 37 });
  expect(await clearDuePuzzles("user-1", 1800, now)).toBe(37);
  expect(mp.puzzleReview.deleteMany).toHaveBeenCalledWith({
    where: {
      userId: "user-1",
      nextReviewDate: { lte: now },
      puzzle: { ownerId: null, rating: { lt: 1800 } },
    },
  });
});
