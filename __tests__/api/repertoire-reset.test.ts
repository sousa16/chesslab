import { POST } from "@/app/api/repertoire-entries/reset/route";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";
import { getCachedRepertoireTree } from "@/lib/repertoireTreeCache";
import { familyEntryIds } from "@/lib/repertoireReset";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/repertoireTreeCache", () => ({ getCachedRepertoireTree: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: { repertoireEntry: { findFirst: jest.fn(), updateMany: jest.fn() } },
}));

const session = getServerSession as jest.Mock;
const tree = getCachedRepertoireTree as jest.Mock;
const mp = prisma as any;

// Tree node: the reset reads ids, children and leaf opening names.
const n = (id: string, openingName: string | null, children: any[] = []) => ({ id, openingName, children }) as any;
const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/repertoire-entries/reset", { method: "POST", body: JSON.stringify(body) }));
const updatedIds = () => mp.repertoireEntry.updateMany.mock.calls[0][0].where.id.in.slice().sort();

beforeEach(() => {
  jest.clearAllMocks();
  session.mockResolvedValue({ user: { id: "u1" } });
  mp.repertoireEntry.updateMany.mockImplementation(async (q: any) => ({ count: q.where.id?.in.length ?? 7 }));
});

it("needs a session and a scope", async () => {
  session.mockResolvedValueOnce(null);
  expect((await post({ color: "white" })).status).toBe(401);
  expect((await post({})).status).toBe(400);
  expect((await post({ color: "red" })).status).toBe(400);
});

it("resets a whole colour to the brand-new SRS state, scoped to the user", async () => {
  const res = await post({ color: "black" });
  expect(await res.json()).toEqual({ success: true, resetCount: 7 });
  const q = mp.repertoireEntry.updateMany.mock.calls[0][0];
  expect(q.where).toEqual({ repertoire: { userId: "u1", color: "Black" } });
  expect(q.data).toMatchObject({ phase: "learning", learningStepIndex: 0, interval: 0, repetitions: 0, easeFactor: 2.5 });
  expect(q.data.nextReviewDate).toBeInstanceOf(Date);
});

it("resets a line: the same moves a line delete would remove", async () => {
  mp.repertoireEntry.findFirst.mockResolvedValue({ repertoire: { color: "White" } });
  tree.mockResolvedValue({ root: n("r", null, [n("a", null, [n("a1", null, [n("a2", "x")])]), n("b", "y")]) });
  const res = await post({ lineId: "a2" });
  expect(res.status).toBe(200);
  expect(mp.repertoireEntry.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: "a2", repertoire: { userId: "u1" } } }),
  );
  expect(updatedIds()).toEqual(["a", "a1", "a2"]);
});

it("404s on someone else's (or a missing) line", async () => {
  mp.repertoireEntry.findFirst.mockResolvedValue(null);
  expect((await post({ lineId: "nope" })).status).toBe(404);
  expect(mp.repertoireEntry.updateMany).not.toHaveBeenCalled();
});

it("resets a family: its leaves plus moves no other family shares", async () => {
  tree.mockResolvedValue({
    root: n("r", null, [
      n("c", null, [n("c1", "Caro-Kann Defense: Advance"), n("c2", "Caro-Kann Defense")]),
      n("s", null, [n("s1", "Sicilian Defense: Najdorf")]),
    ]),
  });
  await post({ color: "white", family: "caro-kann defense" });
  expect(updatedIds()).toEqual(["c", "c1", "c2"]);
});

it("familyEntryIds never includes the virtual root", () => {
  const root = n("virtual-root-1", null, [n("a", "French Defense")]);
  expect([...familyEntryIds(root, "French Defense")]).toEqual(["a"]);
});
