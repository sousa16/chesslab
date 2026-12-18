jest.mock("@/lib/prisma", () => ({ prisma: { repertoireEntry: { findFirst: jest.fn() } } }));

import { prisma } from "@/lib/prisma";
import { findEntryByMoves, readMoveNote } from "@/lib/repertoireNotes";

const findFirst = prisma.repertoireEntry.findFirst as jest.Mock;

beforeEach(() => findFirst.mockReset());

it("readMoveNote trims, clears on empty and caps the length", () => {
  expect(readMoveNote("  plan  ")).toEqual({ ok: true, value: "plan" });
  expect(readMoveNote("   ")).toEqual({ ok: true, value: null });
  expect(readMoveNote(null)).toEqual({ ok: true, value: null });
  expect(readMoveNote(5).ok).toBe(false);
  expect(readMoveNote("x".repeat(501)).ok).toBe(false);
});

it("finds the entry for the line's last move, ignoring EP/clock fields", async () => {
  findFirst.mockResolvedValue({ id: "e1" });
  expect(await findEntryByMoves("u1", "white", ["e4", "c6", "d4", "d5", "e5"])).toEqual({ id: "e1" });
  const where = findFirst.mock.calls[0][0].where;
  expect(where.repertoire).toEqual({ userId: "u1", color: "White" });
  expect(where.expectedMove).toBe("e4e5");
  expect(where.position.fen.startsWith).toBe("rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq ");
});

it("rejects a line ending with the other side's move, illegal moves, and moves not in the repertoire", async () => {
  expect(await findEntryByMoves("u1", "white", ["e4", "c6"])).toEqual({ error: expect.stringMatching(/white move/) });
  expect(await findEntryByMoves("u1", "black", ["e4"])).toEqual({ error: expect.stringMatching(/black move/) });
  expect(await findEntryByMoves("u1", "white", ["e4", "e5", "Ke3"])).toEqual({ error: expect.stringMatching(/Illegal move Ke3/) });
  findFirst.mockResolvedValue(null);
  expect(await findEntryByMoves("u1", "black", ["e4", "c5"])).toEqual({ error: expect.stringMatching(/isn't in the black repertoire/) });
  expect(findFirst).toHaveBeenCalledTimes(1);
});
