import { GET, POST } from "@/app/api/user/api-keys/route";
import { DELETE } from "@/app/api/user/api-keys/[id]/route";
import { authenticateApiKey, hashApiKey, readBearerKey } from "@/lib/apiKeys";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/auth", () => ({ authOptions: {} }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    apiKey: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

const mockSession = getServerSession as jest.MockedFunction<typeof getServerSession>;
const mk = (prisma as unknown as { apiKey: Record<string, jest.Mock> }).apiKey;
const req = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/user/api-keys", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockSession.mockResolvedValue({ user: { id: "user-1" } } as never);
  mk.count.mockResolvedValue(0);
  mk.create.mockImplementation(async ({ data }: any) => ({ id: "k1", name: data.name, prefix: data.prefix }));
  mk.update.mockResolvedValue({});
});

it("requires a session", async () => {
  mockSession.mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect((await POST(req("POST", { name: "x" }))).status).toBe(401);
});

it("creates a key, returning it once and storing only its hash", async () => {
  const res = await POST(req("POST", { name: "Claude" }));
  expect(res.status).toBe(201);
  const { key } = await res.json();
  expect(key).toMatch(/^clab_[A-Za-z0-9_-]{40,}$/);
  const data = mk.create.mock.calls[0][0].data;
  expect(data).toEqual({ userId: "user-1", name: "Claude", prefix: key.slice(0, 11), keyHash: hashApiKey(key) });
  expect(JSON.stringify(data)).not.toContain(key);
});

it("limits active keys and requires a name", async () => {
  expect((await POST(req("POST", { name: "" }))).status).toBe(400);
  mk.count.mockResolvedValue(10);
  expect((await POST(req("POST", { name: "one more" }))).status).toBe(400);
});

it("lists and revokes only the caller's active keys", async () => {
  mk.findMany.mockResolvedValue([]);
  await GET();
  expect(mk.findMany.mock.calls[0][0].where).toEqual({ userId: "user-1", revokedAt: null });
  mk.updateMany.mockResolvedValue({ count: 0 });
  const res = await DELETE(req("DELETE"), { params: Promise.resolve({ id: "k9" }) });
  expect(res.status).toBe(404);
  expect(mk.updateMany.mock.calls[0][0].where).toEqual({ id: "k9", userId: "user-1", revokedAt: null });
});

describe("authenticateApiKey", () => {
  it("reads only clab_ bearer keys", () => {
    expect(readBearerKey("Bearer clab_abc")).toBe("clab_abc");
    expect(readBearerKey("Bearer other_abc")).toBeNull();
    expect(readBearerKey("Basic clab_abc")).toBeNull();
    expect(readBearerKey(null)).toBeNull();
  });

  it("returns the owner of a live key and rejects revoked or unknown keys", async () => {
    mk.findUnique.mockResolvedValueOnce({ id: "k1", userId: "user-1", revokedAt: null, lastUsedAt: null });
    expect(await authenticateApiKey("clab_live")).toBe("user-1");
    expect(mk.findUnique.mock.calls[0][0].where).toEqual({ keyHash: hashApiKey("clab_live") });
    expect(mk.update).toHaveBeenCalledTimes(1);
    mk.findUnique.mockResolvedValueOnce({ id: "k2", userId: "user-1", revokedAt: new Date(), lastUsedAt: null });
    expect(await authenticateApiKey("clab_revoked")).toBeNull();
    mk.findUnique.mockResolvedValueOnce(null);
    expect(await authenticateApiKey("clab_unknown")).toBeNull();
  });

  it("doesn't write lastUsedAt on every request", async () => {
    mk.findUnique.mockResolvedValueOnce({ id: "k1", userId: "user-1", revokedAt: null, lastUsedAt: new Date() });
    await authenticateApiKey("clab_live");
    expect(mk.update).not.toHaveBeenCalled();
  });
});
