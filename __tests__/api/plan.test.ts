import { GET } from "@/app/api/plan/route";
import { POST as POST_ITEMS } from "@/app/api/plan/items/route";
import { PATCH, DELETE } from "@/app/api/plan/items/[id]/route";
import { POST as COPY } from "@/app/api/plan/copy/route";
import { PUT as PUT_NOTE } from "@/app/api/plan/note/route";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    planItem: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      groupBy: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    planWeekNote: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
    dailyActivity: { findMany: jest.fn() },
    drillSession: { count: jest.fn() },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));

const mockSession = getServerSession as jest.MockedFunction<typeof getServerSession>;
const mp = prisma as unknown as Record<string, Record<string, jest.Mock>> & { $transaction: jest.Mock };
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const row = (over: Record<string, unknown> = {}) => ({
  id: "i1", date: day("2026-12-17"), category: "tactics", title: "Woodpecker", minutes: 30,
  notes: null, status: "todo", order: 0, ...over,
});
const req = (method: string, url: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  jest.clearAllMocks();
  mockSession.mockResolvedValue({ user: { id: "user-1" } } as never);
  mp.planItem.findMany.mockResolvedValue([]);
  mp.planItem.groupBy.mockResolvedValue([]);
  mp.planItem.create.mockImplementation(async ({ data }: any) => row({ ...data, id: "new" }));
  mp.planWeekNote.findUnique.mockResolvedValue(null);
  mp.dailyActivity.findMany.mockResolvedValue([]);
  mp.drillSession.count.mockResolvedValue(0);
});

it("requires a session everywhere", async () => {
  mockSession.mockResolvedValue(null);
  expect((await GET(req("GET", "/api/plan"))).status).toBe(401);
  expect((await POST_ITEMS(req("POST", "/api/plan/items", {}))).status).toBe(401);
  expect((await PATCH(req("PATCH", "/api/plan/items/i1", {}), ctx("i1"))).status).toBe(401);
  expect((await DELETE(req("DELETE", "/api/plan/items/i1"), ctx("i1"))).status).toBe(401);
  expect((await COPY(req("POST", "/api/plan/copy", {}))).status).toBe(401);
  expect((await PUT_NOTE(req("PUT", "/api/plan/note", {}))).status).toBe(401);
});

describe("GET /api/plan", () => {
  it("returns the Monday-to-Sunday week of the given day for the caller only", async () => {
    mp.planItem.findMany.mockResolvedValue([row(), row({ id: "i2", status: "done", minutes: 60, category: "games", date: day("2026-12-20") })]);
    mp.dailyActivity.findMany.mockResolvedValue([
      { correctCount: 8, incorrectCount: 2, timeSpentMs: 600_000, positionsReviewed: 10 },
    ]);
    const res = await GET(req("GET", "/api/plan?week=2026-12-17"));
    const body = await res.json();
    expect(mp.planItem.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      date: { gte: day("2026-12-14"), lte: day("2026-12-20") },
    });
    expect(body.weekStart).toBe("2026-12-14");
    expect(body.days).toHaveLength(7);
    expect(body.days[3].items.map((i: any) => i.id)).toEqual(["i1"]);
    expect(body.days[6].items.map((i: any) => i.id)).toEqual(["i2"]);
    expect(body.activity).toEqual({
      reviews: 10, correct: 8, incorrect: 2, minutesTrained: 10, activeDays: 1, drillSetsCompleted: 0,
    });
  });

  it("rejects a malformed week", async () => {
    expect((await GET(req("GET", "/api/plan?week=next"))).status).toBe(400);
  });
});

describe("POST /api/plan/items", () => {
  it("creates items at the end of their day, owned by the caller", async () => {
    mp.planItem.groupBy.mockResolvedValue([{ date: day("2026-12-17"), _count: { _all: 2 }, _max: { order: 4 } }]);
    const res = await POST_ITEMS(
      req("POST", "/api/plan/items", {
        items: [
          { date: "2026-12-17", category: "calculation", title: "Yusupov ch. 6", minutes: 45, userId: "someone-else" },
          { date: "2026-12-18", category: "games", title: "2 rapid games" },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const datas = mp.planItem.create.mock.calls.map((c: any) => c[0].data);
    expect(datas[0]).toMatchObject({ userId: "user-1", order: 5, title: "Yusupov ch. 6" });
    expect(datas[1]).toMatchObject({ userId: "user-1", order: 0 });
  });

  it("says which item is invalid", async () => {
    const res = await POST_ITEMS(req("POST", "/api/plan/items", { items: [{ date: "2026-12-17", category: "x", title: "a" }] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^Item 1: category/);
  });

  it("refuses to overfill a day", async () => {
    mp.planItem.groupBy.mockResolvedValue([{ date: day("2026-12-17"), _count: { _all: 30 }, _max: { order: 29 } }]);
    const res = await POST_ITEMS(req("POST", "/api/plan/items", { date: "2026-12-17", category: "tactics", title: "a" }));
    expect(res.status).toBe(400);
    expect(mp.planItem.create).not.toHaveBeenCalled();
  });
});

describe("/api/plan/items/:id", () => {
  it("marks the caller's item done", async () => {
    mp.planItem.findFirst.mockResolvedValue({ id: "i1" });
    mp.planItem.update.mockResolvedValue(row({ status: "done" }));
    const res = await PATCH(req("PATCH", "/api/plan/items/i1", { status: "done" }), ctx("i1"));
    expect(res.status).toBe(200);
    expect(mp.planItem.findFirst.mock.calls[0][0].where).toEqual({ id: "i1", userId: "user-1" });
    expect(mp.planItem.update.mock.calls[0][0].data).toMatchObject({ status: "done", completedAt: expect.any(Date) });
  });

  it("answers 404 for someone else's item", async () => {
    mp.planItem.findFirst.mockResolvedValue(null);
    expect((await PATCH(req("PATCH", "/api/plan/items/x", { status: "done" }), ctx("x"))).status).toBe(404);
    mp.planItem.deleteMany.mockResolvedValue({ count: 0 });
    expect((await DELETE(req("DELETE", "/api/plan/items/x"), ctx("x"))).status).toBe(404);
    expect(mp.planItem.deleteMany.mock.calls[0][0].where).toEqual({ userId: "user-1", id: { in: ["x"] } });
  });
});

describe("POST /api/plan/copy", () => {
  it("copies last week's items onto the same weekdays as to-do", async () => {
    mp.planItem.findMany.mockResolvedValue([row({ date: day("2026-12-09"), status: "done" })]);
    const res = await COPY(req("POST", "/api/plan/copy", { from: "2026-12-08", to: "2026-12-17" }));
    expect(await res.json()).toEqual({ created: 1 });
    const data = mp.planItem.create.mock.calls[0][0].data;
    expect(data.date).toEqual(day("2026-12-16"));
    expect(data.status).toBeUndefined();
    expect(data.userId).toBe("user-1");
  });

  it("refuses to copy a week onto itself", async () => {
    expect((await COPY(req("POST", "/api/plan/copy", { from: "2026-12-14", to: "2026-12-17" }))).status).toBe(400);
  });
});

describe("PUT /api/plan/note", () => {
  it("saves notes on the week's Monday, and removes empty ones", async () => {
    mp.planWeekNote.upsert.mockResolvedValue({ notes: "Good week" });
    await PUT_NOTE(req("PUT", "/api/plan/note", { week: "2026-12-17", notes: " Good week " }));
    expect(mp.planWeekNote.upsert.mock.calls[0][0].where).toEqual({
      userId_weekStart: { userId: "user-1", weekStart: day("2026-12-14") },
    });
    mp.planWeekNote.deleteMany.mockResolvedValue({ count: 1 });
    const res = await PUT_NOTE(req("PUT", "/api/plan/note", { week: "2026-12-17", notes: "  " }));
    expect(await res.json()).toEqual({ note: null });
  });
});
