/**
 * Personal API keys for the chesslab connector (/api/mcp).
 *
 * A key is "clab_" plus 32 random bytes (base64url). Only its SHA-256
 * hash is stored, so a database leak doesn't expose usable keys; the key
 * itself is shown to the user once, when it is created.
 */
import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";

export const API_KEY_PREFIX = "clab_";
export const MAX_ACTIVE_API_KEYS = 10;
export const MAX_API_KEY_NAME_LENGTH = 60;
// lastUsedAt is informational; writing it on every request would turn
// each read into a write.
const LAST_USED_RESOLUTION_MS = 5 * 60 * 1000;

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function generateApiKey(): { key: string; prefix: string; keyHash: string } {
  const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, API_KEY_PREFIX.length + 6), keyHash: hashApiKey(key) };
}

/** Read "Authorization: Bearer clab_…" and return the key, or null. */
export function readBearerKey(header: string | null): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!m || !m[1].startsWith(API_KEY_PREFIX)) return null;
  return m[1];
}

/** The id of the user a key belongs to, or null if it's unknown or revoked. */
export async function authenticateApiKey(key: string | null): Promise<string | null> {
  if (!key) return null;
  const row = await prisma.apiKey.findUnique({
    where: { keyHash: hashApiKey(key) },
    select: { id: true, userId: true, revokedAt: true, lastUsedAt: true },
  });
  if (!row || row.revokedAt) return null;
  const now = Date.now();
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await prisma.apiKey
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } })
      .catch(() => undefined);
  }
  return row.userId;
}
