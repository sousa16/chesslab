/**
 * Minimal Model Context Protocol server (JSON-RPC 2.0 over the
 * "Streamable HTTP" transport, stateless, JSON responses only).
 *
 * Only what a tools-only server needs: initialize, ping, tools/list and
 * tools/call. No sessions and no server-sent events — every POST carries
 * one JSON-RPC message (or a batch) and gets the reply in the body.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const SERVER_INFO = { name: "chesslab", title: "chesslab", version: "1.0.0" };

export interface ToolContext {
  userId: string;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  /** Returns any JSON value; throw ToolError for a message the model should see. */
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

/** An expected failure (bad input, not found): reported to the model, not logged as a crash. */
export class ToolError extends Error {}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: string | number | null; result: unknown }
  | { jsonrpc: "2.0"; id: string | number | null; error: { code: number; message: string } };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

function err(id: JsonRpcRequest["id"], code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function isRequest(m: unknown): m is JsonRpcRequest {
  return (
    !!m &&
    typeof m === "object" &&
    (m as { jsonrpc?: unknown }).jsonrpc === "2.0" &&
    typeof (m as { method?: unknown }).method === "string"
  );
}

async function handleOne(
  msg: unknown,
  tools: ToolDefinition[],
  ctx: ToolContext,
  instructions: string,
): Promise<JsonRpcResponse | null> {
  if (!isRequest(msg)) {
    // A response or a malformed message; clients don't send us responses.
    const id = (msg as { id?: JsonRpcRequest["id"] } | null)?.id ?? null;
    return err(id, INVALID_REQUEST, "Invalid JSON-RPC request");
  }
  const isNotification = msg.id === undefined;
  if (isNotification) return null; // notifications/initialized, cancelled, …

  const params = msg.params ?? {};
  switch (msg.method) {
    case "initialize": {
      const requested = params.protocolVersion;
      const protocolVersion =
        typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id: msg.id!,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions,
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id: msg.id!, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id: msg.id!,
        result: {
          tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({
            name,
            title,
            description,
            inputSchema,
            ...(annotations ? { annotations } : {}),
          })),
        },
      };
    case "tools/call": {
      const name = params.name;
      const tool = tools.find((t) => t.name === name);
      if (!tool) return err(msg.id, INVALID_PARAMS, `Unknown tool: ${String(name)}`);
      const args =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const value = await tool.handler(args, ctx);
        const structured =
          value && typeof value === "object" && !Array.isArray(value)
            ? { structuredContent: value }
            : {};
        return {
          jsonrpc: "2.0",
          id: msg.id!,
          result: {
            content: [{ type: "text", text: JSON.stringify(value, null, 1) }],
            ...structured,
          },
        };
      } catch (e) {
        if (e instanceof ToolError) {
          return {
            jsonrpc: "2.0",
            id: msg.id!,
            result: { content: [{ type: "text", text: e.message }], isError: true },
          };
        }
        console.error(`MCP tool ${tool.name} failed:`, e);
        return err(msg.id, INTERNAL_ERROR, `Tool ${tool.name} failed`);
      }
    }
    default:
      return err(msg.id, METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
  }
}

/**
 * Handle a POST body. Returns the JSON to send back, or null when the
 * body held only notifications (the transport then answers 202).
 */
export async function handleMcpBody(
  body: string,
  tools: ToolDefinition[],
  ctx: ToolContext,
  instructions: string,
): Promise<unknown | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return err(null, PARSE_ERROR, "Parse error");
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return err(null, INVALID_REQUEST, "Empty batch");
    const out = (await Promise.all(parsed.map((m) => handleOne(m, tools, ctx, instructions)))).filter(
      (r): r is JsonRpcResponse => r !== null,
    );
    return out.length > 0 ? out : null;
  }
  return handleOne(parsed, tools, ctx, instructions);
}
