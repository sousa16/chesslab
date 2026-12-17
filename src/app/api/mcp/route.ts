/**
 * POST /api/mcp — the chesslab connector (Model Context Protocol,
 * Streamable HTTP transport, stateless, JSON responses).
 *
 * Authenticated with a personal API key from Settings:
 *   Authorization: Bearer clab_…
 * Tools are in src/lib/mcp/tools.ts and act only on the key's owner.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiKey, readBearerKey } from "@/lib/apiKeys";
import { handleMcpBody } from "@/lib/mcp/protocol";
import { MCP_INSTRUCTIONS, MCP_TOOLS } from "@/lib/mcp/tools";

// find_repertoire_gaps fetches games from chess.com / Lichess.
export const maxDuration = 60;

const MAX_BODY_BYTES = 1_000_000;

function unauthorized() {
  return NextResponse.json(
    { error: "Missing or invalid API key. Create one in chesslab Settings → Connector." },
    {
      status: 401,
      headers: { "WWW-Authenticate": 'Bearer realm="chesslab", error="invalid_token"' },
    },
  );
}

export async function POST(request: NextRequest) {
  const userId = await authenticateApiKey(readBearerKey(request.headers.get("authorization")));
  if (!userId) return unauthorized();

  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }
  const reply = await handleMcpBody(body, MCP_TOOLS, { userId }, MCP_INSTRUCTIONS);
  if (reply === null) return new NextResponse(null, { status: 202 });
  return NextResponse.json(reply, { headers: { "Cache-Control": "no-store" } });
}

// No server-initiated stream and no sessions to end.
function methodNotAllowed() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
