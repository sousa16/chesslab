/**
 * GET  /api/user/api-keys          → { keys: [{ id, name, prefix, createdAt, lastUsedAt }] }
 * POST /api/user/api-keys {name}   → 201 { key, apiKey } — `key` is shown only here.
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  MAX_ACTIVE_API_KEYS,
  MAX_API_KEY_NAME_LENGTH,
  generateApiKey,
} from "@/lib/apiKeys";

const KEY_SELECT = { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true } as const;

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const keys = await prisma.apiKey.findMany({
    where: { userId: session.user.id, revokedAt: null },
    select: KEY_SELECT,
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ keys });
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_API_KEY_NAME_LENGTH) {
    return NextResponse.json(
      { error: `Give the key a name of 1–${MAX_API_KEY_NAME_LENGTH} characters` },
      { status: 400 },
    );
  }
  const active = await prisma.apiKey.count({
    where: { userId: session.user.id, revokedAt: null },
  });
  if (active >= MAX_ACTIVE_API_KEYS) {
    return NextResponse.json(
      { error: `You can have at most ${MAX_ACTIVE_API_KEYS} keys; revoke one first` },
      { status: 400 },
    );
  }
  const { key, prefix, keyHash } = generateApiKey();
  const apiKey = await prisma.apiKey.create({
    data: { userId: session.user.id, name, prefix, keyHash },
    select: KEY_SELECT,
  });
  return NextResponse.json({ key, apiKey }, { status: 201 });
}
