import { POST, GET } from "@/app/api/mcp/route";
import { NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/apiKeys";
import { prisma } from "@/lib/prisma";
import { getRepertoireOverview } from "@/lib/repertoireOverview";
import { deleteRepertoireLine } from "@/lib/repertoireLineDelete";
import { resetRepertoireProgress } from "@/lib/repertoireReset";
import { findEntryByMoves } from "@/lib/repertoireNotes";
import { saveRepertoireLine } from "@/lib/repertoire";
import { runGapAnalysis } from "@/lib/gapAnalysis";
import { clearDuePuzzles, getDuePuzzleSummary } from "@/lib/puzzleQueue";

jest.mock("next/server", () => ({ ...jest.requireActual("next/server"), after: jest.fn() }));
jest.mock("@/lib/apiKeys", () => ({
  ...jest.requireActual("@/lib/apiKeys"),
  authenticateApiKey: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    planItem: { findMany: jest.fn(), groupBy: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
    planWeekNote: { findUnique: jest.fn() },
    dailyActivity: { findMany: jest.fn() },
    drillSession: { count: jest.fn() },
    repertoire: { findMany: jest.fn() },
    repertoireEntry: { update: jest.fn() },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));
jest.mock("@/lib/repertoireOverview", () => ({ getRepertoireOverview: jest.fn() }));
jest.mock("@/lib/repertoireLineDelete", () => ({ deleteRepertoireLine: jest.fn() }));
jest.mock("@/lib/repertoireReset", () => ({ resetRepertoireProgress: jest.fn() }));
jest.mock("@/lib/repertoireNotes", () => ({
  ...jest.requireActual("@/lib/repertoireNotes"),
  findEntryByMoves: jest.fn(),
}));
jest.mock("@/lib/repertoireLeaves", () => ({ recomputeRepertoireLeaves: jest.fn() }));
jest.mock("@/lib/repertoire", () => ({
  ensureUserRepertoires: jest.fn(),
  saveRepertoireLine: jest.fn(),
  convertSanToUci: jest.requireActual("@/lib/chessMoves").convertSanToUci,
}));
jest.mock("@/lib/gapAnalysis", () => ({ runGapAnalysis: jest.fn() }));
jest.mock("@/lib/puzzleQueue", () => ({ getDuePuzzleSummary: jest.fn(), clearDuePuzzles: jest.fn() }));

const mockAuth = authenticateApiKey as jest.Mock;
const mp = prisma as unknown as Record<string, Record<string, jest.Mock>>;

function rpc(method: string, params?: unknown, key = "clab_test") {
  return new NextRequest("http://localhost/api/mcp", {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
  });
}
const callTool = async (name: string, args: unknown) =>
  (await (await POST(rpc("tools/call", { name, arguments: args }))).json()).result;

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.mockResolvedValue("user-1");
  mp.planItem.findMany.mockResolvedValue([]);
  mp.planItem.groupBy.mockResolvedValue([]);
  mp.planWeekNote.findUnique.mockResolvedValue(null);
  mp.dailyActivity.findMany.mockResolvedValue([]);
  mp.drillSession.count.mockResolvedValue(0);
});

it("rejects requests without a valid key", async () => {
  mockAuth.mockResolvedValue(null);
  const res = await POST(rpc("tools/list"));
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
  expect((await GET()).status).toBe(405);
});

it("answers notifications with 202", async () => {
  const res = await POST(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      headers: { Authorization: "Bearer clab_test" },
    }),
  );
  expect(res.status).toBe(202);
});

it("lists the planner and repertoire tools, marking destructive ones", async () => {
  const body = await (await POST(rpc("tools/list"))).json();
  const byName = Object.fromEntries(body.result.tools.map((t: any) => [t.name, t]));
  expect(Object.keys(byName).sort()).toEqual([
    "add_plan_items", "add_repertoire_line", "clear_due_puzzles", "copy_week", "delete_plan_items",
    "delete_repertoire_line", "find_repertoire_gaps", "get_due_puzzles", "get_repertoire", "get_week_plan",
    "reset_repertoire_progress", "review_weeks",
    "set_move_notes", "set_week_note", "update_plan_item",
  ]);
  expect(byName.reset_repertoire_progress.annotations.destructiveHint).toBe(true);
  expect(byName.clear_due_puzzles.annotations.destructiveHint).toBe(true);
  expect(byName.get_due_puzzles.annotations.readOnlyHint).toBe(true);
  expect(byName.delete_repertoire_line.annotations).toEqual({ destructiveHint: true });
  expect(byName.get_repertoire.annotations).toEqual({ readOnlyHint: true });
});

it("reads the key owner's week", async () => {
  const r = await callTool("get_week_plan", { week: "2026-12-17" });
  expect(r.structuredContent.weekStart).toBe("2026-12-14");
  expect(mp.planItem.findMany.mock.calls[0][0].where.userId).toBe("user-1");
});

it("reviews several weeks, oldest first", async () => {
  const r = await callTool("review_weeks", { weeks: 3, end_week: "2026-12-17" });
  expect(r.structuredContent.weeks.map((w: any) => w.weekStart)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
});

it("adds plan items for the key owner and reports invalid ones", async () => {
  mp.planItem.create.mockImplementation(async ({ data }: any) => ({ id: "n", notes: null, status: "todo", ...data }));
  const ok = await callTool("add_plan_items", {
    items: [{ date: "2026-12-21", category: "endgames", title: "Chessable – rook endings", minutes: 40 }],
  });
  expect(ok.isError).toBeUndefined();
  expect(mp.planItem.create.mock.calls[0][0].data.userId).toBe("user-1");
  const bad = await callTool("add_plan_items", { items: [{ date: "tomorrow", category: "endgames", title: "x" }] });
  expect(bad).toEqual({ content: [{ type: "text", text: "Item 1: date must be YYYY-MM-DD" }], isError: true });
});

it("reads the repertoire of the key owner", async () => {
  (getRepertoireOverview as jest.Mock).mockResolvedValue({ color: "black", totalLines: 0, families: [], lines: [], truncated: false });
  await callTool("get_repertoire", { color: "black", family: "Caro" });
  expect(getRepertoireOverview).toHaveBeenCalledWith("user-1", "black", { family: "Caro", limit: 200 });
});

it("adds a legal repertoire line and rejects an illegal one", async () => {
  (saveRepertoireLine as jest.Mock).mockResolvedValue({ entriesCreated: 2, repertoireId: "r1" });
  const ok = await callTool("add_repertoire_line", { color: "black", moves: "1.e4 c6 2.d4 d5" });
  expect(ok.structuredContent).toEqual({ entriesCreated: 2 });
  expect(saveRepertoireLine).toHaveBeenCalledWith("user-1", "black", [], ["e4", "c6", "d4", "d5"], ["e2e4", "c7c6", "d2d4", "d7d5"]);
  const bad = await callTool("add_repertoire_line", { color: "black", moves: "1.e4 c6 2.Ke3 d5" });
  expect(bad.isError).toBe(true);
});

it("deletes only the key owner's lines", async () => {
  (deleteRepertoireLine as jest.Mock).mockResolvedValueOnce({ status: "forbidden" });
  const denied = await callTool("delete_repertoire_line", { line_id: "someone-elses" });
  expect(denied.isError).toBe(true);
  expect(deleteRepertoireLine).toHaveBeenCalledWith("user-1", "someone-elses");
  (deleteRepertoireLine as jest.Mock).mockResolvedValueOnce({ status: "ok", deletedCount: 3, repertoireId: "r1" });
  expect((await callTool("delete_repertoire_line", { line_id: "mine" })).structuredContent).toEqual({ deletedMoves: 3 });
});

it("resets the key owner's progress by line, family or colour", async () => {
  const reset = resetRepertoireProgress as jest.Mock;
  reset.mockResolvedValue({ status: "ok", resetCount: 4 });
  expect((await callTool("reset_repertoire_progress", { line_id: "l1" })).structuredContent).toEqual({ resetMoves: 4 });
  expect(reset).toHaveBeenLastCalledWith("user-1", { lineId: "l1" });
  await callTool("reset_repertoire_progress", { color: "black", family: " Caro-Kann Defense " });
  expect(reset).toHaveBeenLastCalledWith("user-1", { color: "black", family: "Caro-Kann Defense" });
  await callTool("reset_repertoire_progress", { color: "white" });
  expect(reset).toHaveBeenLastCalledWith("user-1", { color: "white" });
  expect((await callTool("reset_repertoire_progress", {})).isError).toBe(true);
  reset.mockResolvedValueOnce({ status: "ok", resetCount: 0 });
  expect((await callTool("reset_repertoire_progress", { color: "white", family: "Nope" })).isError).toBe(true);
  reset.mockResolvedValueOnce({ status: "not_found" });
  expect((await callTool("reset_repertoire_progress", { line_id: "someone-elses" })).isError).toBe(true);
});

it("sets move notes one by one, reporting the ones it can't place", async () => {
  const find = findEntryByMoves as jest.Mock;
  find.mockResolvedValueOnce({ id: "e5" }).mockResolvedValueOnce({ error: '"1.e4 e5" must end with a white move' });
  const r = await callTool("set_move_notes", {
    color: "white",
    notes: [
      { moves: "1.e4 c6 2.d4 d5 3.e5", note: " Gain space. " },
      { moves: "1.e4 e5", note: "x" },
      { moves: "1.e4", note: "y".repeat(501) },
    ],
  });
  expect(find).toHaveBeenNthCalledWith(1, "user-1", "white", ["e4", "c6", "d4", "d5", "e5"]);
  expect(mp.repertoireEntry.update).toHaveBeenCalledTimes(1);
  expect(mp.repertoireEntry.update).toHaveBeenCalledWith({ where: { id: "e5" }, data: { note: "Gain space." } });
  expect(r.structuredContent.results).toEqual([
    { moves: "1.e4 c6 2.d4 d5 3.e5", saved: "set" },
    { moves: "1.e4 e5", error: '"1.e4 e5" must end with a white move' },
    { moves: "1.e4", error: expect.stringMatching(/at most 500/) },
  ]);
  expect((await callTool("set_move_notes", { color: "white", notes: [] })).isError).toBe(true);
});

it("finds gaps against the key owner's repertoire", async () => {
  mp.repertoire.findMany.mockResolvedValue([
    { color: "Black", entries: [{ position: { fen: "fen-1" } }] },
  ]);
  (runGapAnalysis as jest.Mock).mockResolvedValue({
    gamesFetched: 50,
    gamesAnalyzed: 48,
    whiteGaps: [],
    blackGaps: [
      {
        positionFen: "x", opponentMove: "Bd3", precedingSans: ["e4", "c6", "d4", "d5", "Nc3", "dxe4", "Nxe4", "Nf6", "Bd3"],
        occurrences: 3, sampleGameUrls: ["https://chess.com/game/1"],
        continuations: [{ sans: ["Qxd4", "Nxf6+"], count: 2, sampleGameUrls: [] }],
      },
    ],
    errors: [],
  });
  const r = await callTool("find_repertoire_gaps", { color: "black", chesscom_username: "someone" });
  expect(mp.repertoire.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1" });
  expect(r.structuredContent.gaps[0]).toEqual({
    reachedAfter: "1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Bd3",
    occurrences: 3,
    whatFollowed: [{ moves: "5...Qxd4 6.Nxf6+", count: 2 }],
    sampleGames: ["https://chess.com/game/1"],
  });
});

it("summarises and clears the key owner's due puzzles below a rating", async () => {
  (getDuePuzzleSummary as jest.Mock).mockResolvedValue({ dueTotal: 3, byRating: [] });
  (clearDuePuzzles as jest.Mock).mockResolvedValue(12);
  expect((await callTool("get_due_puzzles", { below_rating: 1800 })).structuredContent).toEqual({ dueTotal: 3, byRating: [] });
  expect(getDuePuzzleSummary).toHaveBeenCalledWith("user-1", 1800);
  expect((await callTool("clear_due_puzzles", { below_rating: 1800 })).structuredContent).toEqual({ cleared: 12, belowRating: 1800 });
  expect(clearDuePuzzles).toHaveBeenCalledWith("user-1", 1800);
  expect((await callTool("clear_due_puzzles", {})).isError).toBe(true);
  expect((await callTool("clear_due_puzzles", { below_rating: 100 })).isError).toBe(true);
});
