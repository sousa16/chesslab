import { GET, POST, DELETE } from "@/app/api/custom-puzzles/route";
import { DELETE as DELETE_ONE } from "@/app/api/custom-puzzles/[id]/route";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    puzzle: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      groupBy: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
      createMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    drillSession: { updateMany: jest.fn() },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));

const mockSession = getServerSession as jest.MockedFunction<typeof getServerSession>;
const mp = prisma as unknown as {
  puzzle: Record<string, jest.Mock>;
  drillSession: Record<string, jest.Mock>;
  $transaction: jest.Mock;
};

const KP_FEN = "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1";

function req(method: string, url: string, body?: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

describe("/api/custom-puzzles", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSession.mockResolvedValue({ user: { id: "user-1" } } as never);
    mp.puzzle.count.mockResolvedValue(0);
    mp.puzzle.aggregate.mockResolvedValue({ _max: { setOrder: null } });
    mp.puzzle.createMany.mockResolvedValue({ count: 1 });
    mp.puzzle.deleteMany.mockResolvedValue({ count: 2 });
    mp.drillSession.updateMany.mockResolvedValue({ count: 1 });
  });

  it("requires a session", async () => {
    mockSession.mockResolvedValue(null);
    expect((await GET(req("GET", "/api/custom-puzzles"))).status).toBe(401);
    expect((await POST(req("POST", "/api/custom-puzzles", {}))).status).toBe(401);
  });

  it("lists only the caller's sets", async () => {
    mp.puzzle.groupBy.mockResolvedValue([
      { setName: "Endgames", _count: { _all: 3 } },
    ]);
    const res = await GET(req("GET", "/api/custom-puzzles"));
    expect(await res.json()).toEqual({ sets: [{ name: "Endgames", count: 3 }] });
    expect(mp.puzzle.groupBy.mock.calls[0][0].where).toEqual({ ownerId: "user-1" });
  });

  it("scopes a set's puzzle list to the caller", async () => {
    mp.puzzle.findMany.mockResolvedValue([]);
    await GET(req("GET", "/api/custom-puzzles?set=Endgames"));
    expect(mp.puzzle.findMany.mock.calls[0][0].where).toEqual({
      ownerId: "user-1",
      setName: "Endgames",
    });
  });

  it("imports one position as a private, unrated puzzle", async () => {
    const res = await POST(
      req("POST", "/api/custom-puzzles", {
        setName: "  Endgames ",
        fen: KP_FEN,
        solution: "1. Kd2 Kd5 2. Kd3",
        notes: "Take the opposition",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ created: 1, errors: [] });
    expect(mp.puzzle.createMany).toHaveBeenCalledWith({
      data: [
        {
          ownerId: "user-1",
          setName: "Endgames",
          setOrder: 1,
          fen: KP_FEN,
          moves: "- e1d2 e5d5 d2d3",
          rating: 0,
          themes: [],
          categories: [],
          notes: "Take the opposition",
        },
      ],
    });
  });

  it("appends to an existing set in order", async () => {
    mp.puzzle.aggregate.mockResolvedValue({ _max: { setOrder: 7 } });
    await POST(
      req("POST", "/api/custom-puzzles", {
        setName: "Endgames",
        pgn: `[FEN "${KP_FEN}"]\n\n1. Kd2 *\n\n[FEN "${KP_FEN}"]\n\n1. Kf2 *`,
      }),
    );
    const data = mp.puzzle.createMany.mock.calls[0][0].data;
    expect(data.map((d: { setOrder: number }) => d.setOrder)).toEqual([8, 9]);
  });

  it("returns per-game errors and creates nothing when no game is valid", async () => {
    const res = await POST(
      req("POST", "/api/custom-puzzles", {
        setName: "Endgames",
        fen: KP_FEN,
        solution: "Ke8",
      }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors[0].error).toMatch(/Ke8/);
    expect(mp.puzzle.createMany).not.toHaveBeenCalled();
  });

  it("requires a set name", async () => {
    const res = await POST(
      req("POST", "/api/custom-puzzles", { setName: " ", fen: KP_FEN, solution: "Kd2" }),
    );
    expect(res.status).toBe(400);
  });

  it("enforces the per-user cap", async () => {
    mp.puzzle.count.mockResolvedValue(5000);
    const res = await POST(
      req("POST", "/api/custom-puzzles", { setName: "E", fen: KP_FEN, solution: "Kd2" }),
    );
    expect(res.status).toBe(422);
    expect(mp.puzzle.createMany).not.toHaveBeenCalled();
  });

  it("deleting a set abandons active drills that use it, and only deletes owned puzzles", async () => {
    mp.puzzle.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    const res = await DELETE(req("DELETE", "/api/custom-puzzles?set=Endgames"));
    expect(await res.json()).toEqual({ deleted: 2 });
    expect(mp.drillSession.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", status: "active", puzzleIds: { hasSome: ["a", "b"] } },
      data: { status: "abandoned" },
    });
    expect(mp.puzzle.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["a", "b"] }, ownerId: "user-1" },
    });
  });

  it("another user's puzzle reads as not found on delete", async () => {
    mp.puzzle.findUnique.mockResolvedValue({ ownerId: "user-2" });
    const res = await DELETE_ONE(req("DELETE", "/api/custom-puzzles/p1"), {
      params: Promise.resolve({ id: "p1" }),
    });
    expect(res.status).toBe(404);
    expect(mp.puzzle.deleteMany).not.toHaveBeenCalled();
  });

  it("catalog puzzles (no owner) can't be deleted either", async () => {
    mp.puzzle.findUnique.mockResolvedValue({ ownerId: null });
    const res = await DELETE_ONE(req("DELETE", "/api/custom-puzzles/p1"), {
      params: Promise.resolve({ id: "p1" }),
    });
    expect(res.status).toBe(404);
  });
});
