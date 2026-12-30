import { POST } from "@/app/api/drills/route";
import { pickDrillPuzzles } from "@/lib/drillSelection";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    puzzle: { findMany: jest.fn() },
    drillSession: { create: jest.fn() },
    userPuzzlePrefs: { upsert: jest.fn() },
    userMotifRating: { findUnique: jest.fn() },
    $queryRaw: jest.fn(),
  },
}));

const mockSession = getServerSession as jest.MockedFunction<typeof getServerSession>;
const mp = prisma as unknown as {
  puzzle: Record<string, jest.Mock>;
  drillSession: Record<string, jest.Mock>;
  userPuzzlePrefs: Record<string, jest.Mock>;
  userMotifRating: Record<string, jest.Mock>;
  $queryRaw: jest.Mock;
};

function post(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/drills", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const fakeDrill = (data: Record<string, unknown>) => ({
  id: "drill-1",
  cycle: 1,
  targetCycles: 5,
  position: 0,
  baselineMs: null,
  lastCycleMs: null,
  status: "active",
  createdAt: new Date(),
  completedAt: null,
  ...data,
});

describe("POST /api/drills for a custom set", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSession.mockResolvedValue({ user: { id: "user-1" } } as never);
    mp.drillSession.create.mockImplementation(({ data }) =>
      Promise.resolve(fakeDrill(data)),
    );
  });

  it("takes the caller's puzzles in set order from the chosen start", async () => {
    mp.puzzle.findMany.mockResolvedValue([{ id: "p3" }, { id: "p4" }]);
    const res = await post({ setName: "Endgames", start: 3, size: 50 });
    expect(res.status).toBe(200);

    expect(mp.puzzle.findMany).toHaveBeenCalledWith({
      where: { ownerId: "user-1", setName: "Endgames" },
      orderBy: { setOrder: "asc" },
      skip: 2,
      take: 50,
      select: { id: true },
    });
    expect(mp.drillSession.create).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        motif: "custom",
        setName: "Endgames",
        size: 2, // the set's last chunk was shorter than asked
        puzzleIds: ["p3", "p4"],
      },
    });
    const body = await res.json();
    expect(body.setName).toBe("Endgames");
  });

  it("rejects an out-of-range size", async () => {
    expect((await post({ setName: "E", size: 0 })).status).toBe(400);
    expect((await post({ setName: "E", size: 101 })).status).toBe(400);
  });

  it("returns 422 when the set has nothing from that position", async () => {
    mp.puzzle.findMany.mockResolvedValue([]);
    expect((await post({ setName: "E", start: 99, size: 10 })).status).toBe(422);
    expect(mp.drillSession.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/drills for a mate drill", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSession.mockResolvedValue({ user: { id: "user-1" } } as never);
    mp.userPuzzlePrefs.upsert.mockResolvedValue({ currentTargetRating: 1800 });
    mp.drillSession.create.mockImplementation(({ data }) =>
      Promise.resolve(fakeDrill(data)),
    );
  });

  it("builds a drill from puzzles tagged mate", async () => {
    mp.$queryRaw.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => ({ id: `p${i}` })),
    );
    const res = await post({ motif: "mate", size: 20 });
    expect(res.status).toBe(200);
    expect(mp.drillSession.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ motif: "mate", size: 20 }),
    });
    // Filtered on the "mate" theme, anchored on the user's target rating
    // (there's no per-motif rating row for a drill-only motif).
    const [, themes] = mp.$queryRaw.mock.calls[0];
    expect(themes).toEqual(["mate"]);
    expect(mp.userMotifRating.findUnique).not.toHaveBeenCalled();
  });

  it("still rejects an unknown motif", async () => {
    expect((await post({ motif: "mateIn7", size: 20 })).status).toBe(400);
  });
});

describe("pickDrillPuzzles", () => {
  it("never picks custom puzzles for motif or mixed drills", async () => {
    mp.userPuzzlePrefs.upsert.mockResolvedValue({ currentTargetRating: 1500 });
    mp.userMotifRating.findUnique.mockResolvedValue(null);
    mp.$queryRaw.mockResolvedValue([]);

    await pickDrillPuzzles({ userId: "user-1", motif: "fork", size: 20 });
    await pickDrillPuzzles({ userId: "user-1", motif: "mixed", size: 20 });

    expect(mp.$queryRaw).toHaveBeenCalledTimes(2);
    for (const call of mp.$queryRaw.mock.calls) {
      expect((call[0] as TemplateStringsArray).join("?")).toContain(
        'p."ownerId" IS NULL',
      );
    }
  });
});
