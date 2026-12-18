jest.mock("@/lib/prisma", () => ({ prisma: { repertoireEntry: { findMany: jest.fn() } } }));
jest.mock("@/lib/repertoireTreeCache", () => ({ getCachedRepertoireTree: jest.fn() }));

import { prisma } from "@/lib/prisma";
import { getCachedRepertoireTree } from "@/lib/repertoireTreeCache";
import { getRepertoireOverview } from "@/lib/repertoireOverview";

const node = (id: string, sanMoves: string[], children: unknown[] = []) => ({
  id, sanMoves, openingName: "Vienna Game: Test", openingEco: "C25", children,
});

it("lists a transposed line once, not once per parent", async () => {
  // e4 e5 Nc3 Nf6 / Nf3 ... reach the same entry "t", which has one leaf.
  const leaf = node("leaf", ["e4", "e5", "Nc3", "Nf6", "Nf3", "Nc6", "Bb5"]);
  const t = node("t", ["e4", "e5", "Nc3", "Nf6", "Nf3"], [leaf]);
  const root = node("e4", ["e4"], [node("a", ["e4", "e5", "Nc3"], [t]), node("b", ["e4", "e5", "Nf3"], [t])]);
  (getCachedRepertoireTree as jest.Mock).mockResolvedValue({ root });
  (prisma.repertoireEntry.findMany as jest.Mock).mockResolvedValue(
    ["e4", "a", "b", "t", "leaf"].map((id) => ({
      id, phase: "learning", easeFactor: 2.5, nextReviewDate: new Date(0),
    })),
  );

  const r = await getRepertoireOverview("u", "white");

  expect(r.lines.map((l) => l.lineId)).toEqual(["leaf"]);
  expect(r.totalLines).toBe(1);
  expect(r.families).toEqual([{ name: "Vienna Game", lines: 1 }]);
});
