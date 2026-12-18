import { DELETE } from "@/app/api/repertoire-entries/[id]/route";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";
import { after } from "next/server";
import { getCachedRepertoireTree } from "@/lib/repertoireTreeCache";

jest.mock("next-auth/next", () => ({
  getServerSession: jest.fn(),
}));

jest.mock("@/lib/repertoireLeaves", () => ({
  recomputeRepertoireLeaves: jest.fn(),
}));

jest.mock("next/server", () => {
  const actual = jest.requireActual("next/server");
  return {
    ...actual,
    after: jest.fn(),
  };
});

jest.mock("@/lib/prisma", () => ({
  prisma: {
    repertoireEntry: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    position: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
    },
  },
}));

// The delete works from the cached repertoire tree; tests hand it trees.
jest.mock("@/lib/repertoireTreeCache", () => ({
  getCachedRepertoireTree: jest.fn(),
}));

const mockGetServerSession = getServerSession as jest.MockedFunction<
  typeof getServerSession
>;
const mockPrisma = prisma as jest.Mocked<typeof prisma>;

const mockTree = getCachedRepertoireTree as jest.MockedFunction<typeof getCachedRepertoireTree>;
const USER_ID = "user-1";

// Minimal tree node: the delete only reads ids and children.
const node = (id: string, children: unknown[] = []) => ({ id, children }) as any;
const deletedIds = () =>
  (mockPrisma.repertoireEntry.deleteMany.mock.calls[0][0] as any).where.id.in.slice().sort();

describe("DELETE /api/repertoire-entries/[id]", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("Authentication", () => {
    it("returns 401 if not authenticated", async () => {
      mockGetServerSession.mockResolvedValue(null);

      const response = await DELETE(
        new Request("http://localhost/api/repertoire-entries/123", {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: "123" }) },
      );
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json.error).toBe("Unauthorized");
    });

    it("returns 401 if session has no user id", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: "a@b.com" } });

      const response = await DELETE(
        new Request("http://localhost/api/repertoire-entries/123", {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: "123" }) },
      );

      expect(response.status).toBe(401);
    });
  });

  describe("Entry validation", () => {
    beforeEach(() => {
      mockGetServerSession.mockResolvedValue({
        user: { id: USER_ID, email: "test@example.com" },
      });
    });

    it("returns 404 if entry not found", async () => {
      mockPrisma.repertoireEntry.findUnique.mockResolvedValue(null);

      const response = await DELETE(
        new Request("http://localhost/api/repertoire-entries/123", {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: "123" }) },
      );
      const json = await response.json();

      expect(response.status).toBe(404);
      expect(json.error).toBe("Entry not found");
    });

    it("returns 403 if entry belongs to another user", async () => {
      mockPrisma.repertoireEntry.findUnique.mockResolvedValue({
        id: "entry-1",
        repertoire: { id: "rep-2", userId: "other-user", color: "White" },
        position: { id: "pos-1", fen: "some-fen" },
      } as any);

      const response = await DELETE(
        new Request("http://localhost/api/repertoire-entries/123", {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: "123" }) },
      );
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.error).toBe("Unauthorized");
    });
  });

  describe("Successful deletion", () => {
    const mockEntry = {
      repertoireId: "rep-1",
      repertoire: { userId: USER_ID, color: "White" },
    };
    const del = (id: string) =>
      DELETE(
        new Request(`http://localhost/api/repertoire-entries/${id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id }) },
      );

    beforeEach(() => {
      mockGetServerSession.mockResolvedValue({
        user: { id: USER_ID, email: "test@example.com" },
      });
      mockPrisma.repertoireEntry.findUnique.mockResolvedValue(mockEntry as any);
      mockPrisma.repertoireEntry.findMany.mockResolvedValue([]);
      mockPrisma.repertoireEntry.deleteMany.mockResolvedValue({ count: 1 });
      mockPrisma.repertoireEntry.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.position.deleteMany.mockResolvedValue({ count: 0 });
      mockTree.mockResolvedValue({ repertoireId: "rep-1", root: node("entry-1") });
    });

    it("deletes the entry and returns success", async () => {
      const response = await del("entry-1");
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.deletedCount).toBe(1);
      expect(deletedIds()).toEqual(["entry-1"]);
      expect(mockTree).toHaveBeenCalledWith(USER_ID, "White");
      // isLeaf was handled from the same tree: no full recompute.
      expect(after).not.toHaveBeenCalled();
    });

    it("deletes the entry's descendants", async () => {
      mockTree.mockResolvedValue({
        repertoireId: "rep-1",
        root: node("entry-1", [node("entry-2", [node("entry-3")])]),
      });
      await del("entry-1");
      expect(deletedIds()).toEqual(["entry-1", "entry-2", "entry-3"]);
    });

    it("climbs to the fork: ancestors that only led to the line go too", async () => {
      mockTree.mockResolvedValue({
        repertoireId: "rep-1",
        root: node("r", [node("a", [node("a1", [node("a2")])]), node("b")]),
      });
      await del("a2");
      expect(deletedIds()).toEqual(["a", "a1", "a2"]);
      expect(mockPrisma.repertoireEntry.updateMany).not.toHaveBeenCalled();
    });

    it("treats the virtual root as no entry", async () => {
      mockTree.mockResolvedValue({
        repertoireId: "rep-1",
        root: node("virtual-root-rep-1", [node("a", [node("a1")]), node("b")]),
      });
      await del("a1");
      expect(deletedIds()).toEqual(["a", "a1"]);
    });

    it("marks the other parent of a transposed entry as a leaf", async () => {
      // x is reachable from both a and b; b has no other child.
      const x = node("x");
      mockTree.mockResolvedValue({
        repertoireId: "rep-1",
        root: node("r", [node("a", [x]), node("b", [x]), node("c")]),
      });
      await del("x");
      expect(deletedIds()).toEqual(["a", "x"]);
      expect(mockPrisma.repertoireEntry.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["b"] } },
        data: { isLeaf: true },
      });
    });

    it("falls back to a single-row delete and a full leaf recompute when the entry isn't in the tree", async () => {
      await del("stray");
      expect(deletedIds()).toEqual(["stray"]);
      expect(after).toHaveBeenCalledTimes(1);
    });

    it("cleans up positions left orphaned by the delete — scoped to just those rows", async () => {
      // First findMany: positionIds of the to-be-deleted entries.
      // Second findMany: still-referenced positionIds among those candidates.
      mockPrisma.repertoireEntry.findMany
        .mockResolvedValueOnce([{ positionId: "pos-1" }] as any) // candidates
        .mockResolvedValueOnce([] as any); // no surviving references → pos-1 is orphan

      await del("entry-1");

      const calls = mockPrisma.repertoireEntry.findMany.mock.calls;
      const scopedProbe = calls.find(
        (c) =>
          c[0]?.where?.positionId?.in?.length === 1 &&
          c[0]?.distinct?.[0] === "positionId",
      );
      expect(scopedProbe).toBeDefined();
      expect(mockPrisma.position.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ["pos-1"] } },
      });
    });

    it("does not delete a position that's still referenced by another entry", async () => {
      mockPrisma.repertoireEntry.findMany
        .mockResolvedValueOnce([{ positionId: "pos-1" }] as any) // candidates
        .mockResolvedValueOnce([{ positionId: "pos-1" }] as any); // still referenced

      await del("entry-1");
      expect(mockPrisma.position.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe("Error handling", () => {
    it("returns 500 on database error", async () => {
      mockGetServerSession.mockResolvedValue({
        user: { id: USER_ID, email: "test@example.com" },
      });
      mockPrisma.repertoireEntry.findUnique.mockRejectedValue(
        new Error("Database error"),
      );

      const response = await DELETE(
        new Request("http://localhost/api/repertoire-entries/123", {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: "123" }) },
      );
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json.error).toBe("Failed to delete entry");
    });
  });
});
