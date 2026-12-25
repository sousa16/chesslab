import { POST } from "@/app/api/repertoire-entries/review/route";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({
  getServerSession: jest.fn(),
}));

jest.mock("@/lib/auth", () => ({
  authOptions: {},
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    repertoireEntry: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    dailyActivity: {
      upsert: jest.fn(),
    },
  },
}));

const mockGetServerSession = getServerSession as jest.MockedFunction<
  typeof getServerSession
>;
const mockPrisma = prisma as jest.Mocked<typeof prisma>;

function postReview(body: object) {
  return POST(
    new NextRequest("http://localhost/api/repertoire-entries/review", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const baseEntry = {
  interval: 0,
  easeFactor: 2.5,
  repetitions: 0,
  nextReviewDate: new Date(),
  phase: "learning",
  learningStepIndex: 0,
  lastReviewDate: null,
  isLeaf: false,
  position: { fullmoveNumber: 3 },
  repertoire: { userId: "user-1", color: "White" },
};

describe("POST /api/repertoire-entries/review", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.repertoireEntry.update.mockResolvedValue({ id: "entry-1" } as any);
    mockPrisma.dailyActivity.upsert.mockResolvedValue({} as any);
  });

  it("returns 401 when not authenticated", async () => {
    mockGetServerSession.mockResolvedValue(null);
    const res = await postReview({ entryId: "e1", response: "effort" });
    expect(res.status).toBe(401);
  });

  it("returns 400 when entryId or response is missing", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user-1" } });
    const res = await postReview({ entryId: "e1" });
    expect(res.status).toBe(400);
  });

  it("returns 400 for invalid response", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user-1" } });
    const res = await postReview({ entryId: "e1", response: "invalid" });
    expect(res.status).toBe(400);
  });

  it("returns 404 when entry not found", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user-1" } });
    mockPrisma.repertoireEntry.findUnique.mockResolvedValue(null);
    const res = await postReview({ entryId: "missing", response: "easy" });
    expect(res.status).toBe(404);
  });

  it("returns 403 when entry belongs to another user", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user-1" } });
    mockPrisma.repertoireEntry.findUnique.mockResolvedValue({
      ...baseEntry,
      repertoire: { userId: "other-user" },
    } as any);
    const res = await postReview({ entryId: "e1", response: "easy" });
    expect(res.status).toBe(403);
  });

  it("updates entry and daily activity on success", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user-1" } });
    mockPrisma.repertoireEntry.findUnique.mockResolvedValue({
      ...baseEntry,
      id: "entry-1",
    } as any);

    const res = await postReview({
      entryId: "entry-1",
      response: "effort",
      timeSpentMs: 5000,
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.result).toBeDefined();
    expect(mockPrisma.repertoireEntry.update).toHaveBeenCalled();
    expect(mockPrisma.dailyActivity.upsert).toHaveBeenCalled();
  });

  describe("stats in the response", () => {
    const review = async (entry: object, response: string) => {
      mockGetServerSession.mockResolvedValue({ user: { id: "user-1" } });
      mockPrisma.repertoireEntry.findUnique.mockResolvedValue({
        ...baseEntry,
        id: "entry-1",
        ...entry,
      } as any);
      const res = await postReview({ entryId: "entry-1", response });
      return (await res.json()).stats;
    };

    it("counts +1 learned line when a leaf card reaches the exponential phase", async () => {
      expect(await review({ isLeaf: true }, "easy")).toEqual({
        color: "white",
        masteredDelta: 1,
      });
    });

    it("counts -1 when a learned leaf card is forgotten", async () => {
      const stats = await review(
        {
          isLeaf: true,
          phase: "exponential",
          interval: 10,
          repetitions: 3,
          repertoire: { userId: "user-1", color: "Black" },
        },
        "forgot",
      );
      expect(stats).toEqual({ color: "black", masteredDelta: -1 });
    });

    it("counts 0 for a card that isn't the end of a line", async () => {
      expect((await review({ isLeaf: false }, "easy")).masteredDelta).toBe(0);
    });

    it("counts 0 for a first-move card, which the dashboard doesn't count", async () => {
      expect(
        (await review({ isLeaf: true, position: { fullmoveNumber: 1 } }, "easy"))
          .masteredDelta,
      ).toBe(0);
    });
  });
});
