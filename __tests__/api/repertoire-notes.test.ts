import { PATCH } from "@/app/api/repertoire-entries/[id]/route";
import { GET } from "@/app/api/repertoire-entries/notes/route";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/prisma", () => ({
  prisma: { repertoireEntry: { updateMany: jest.fn(), findMany: jest.fn() } },
}));

const session = getServerSession as jest.Mock;
const mp = prisma as any;
const patch = (body: unknown, id = "e1") =>
  PATCH(
    new NextRequest(`http://localhost/api/repertoire-entries/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  jest.clearAllMocks();
  session.mockResolvedValue({ user: { id: "u1" } });
  mp.repertoireEntry.updateMany.mockResolvedValue({ count: 1 });
});

it("PATCH sets, trims and clears a note on the user's own entry", async () => {
  const res = await patch({ note: "  Play for c5.  " });
  expect(await res.json()).toEqual({ success: true, note: "Play for c5." });
  expect(mp.repertoireEntry.updateMany).toHaveBeenCalledWith({
    where: { id: "e1", repertoire: { userId: "u1" } },
    data: { note: "Play for c5." },
  });
  await patch({ note: "" });
  expect(mp.repertoireEntry.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { note: null } }));
});

it("PATCH refuses no session, no note, a too-long note, and other users' entries", async () => {
  session.mockResolvedValueOnce(null);
  expect((await patch({ note: "x" })).status).toBe(401);
  expect((await patch({ name: "x" })).status).toBe(400);
  expect((await patch({ note: "x".repeat(501) })).status).toBe(400);
  mp.repertoireEntry.updateMany.mockResolvedValueOnce({ count: 0 });
  expect((await patch({ note: "x" }, "someone-elses")).status).toBe(404);
});

it("GET lists the colour's noted moves", async () => {
  mp.repertoireEntry.findMany.mockResolvedValue([{ expectedMove: "g1f3", note: "Develop.", position: { fen: "F" } }]);
  const res = await GET(new NextRequest("http://localhost/api/repertoire-entries/notes?color=white"));
  expect(await res.json()).toEqual({ notes: [{ fen: "F", move: "g1f3", note: "Develop." }] });
  expect(mp.repertoireEntry.findMany.mock.calls[0][0].where).toEqual({
    repertoire: { userId: "u1", color: "White" },
    note: { not: null },
  });
  expect((await GET(new NextRequest("http://localhost/api/repertoire-entries/notes?color=red"))).status).toBe(400);
});
