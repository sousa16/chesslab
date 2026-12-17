import { handleMcpBody, ToolError, type ToolDefinition } from "@/lib/mcp/protocol";

const tools: ToolDefinition[] = [
  {
    name: "echo",
    title: "Echo",
    description: "Echo the user and arguments",
    inputSchema: { type: "object" },
    annotations: { readOnlyHint: true },
    handler: async (args, ctx) => ({ user: ctx.userId, args }),
  },
  {
    name: "fails",
    title: "Fails",
    description: "Always fails",
    inputSchema: { type: "object" },
    handler: async () => {
      throw new ToolError("No such line");
    },
  },
  {
    name: "crashes",
    title: "Crashes",
    description: "Throws an unexpected error",
    inputSchema: { type: "object" },
    handler: async () => {
      throw new Error("db down: secret details");
    },
  },
];

const call = (msg: unknown) => handleMcpBody(JSON.stringify(msg), tools, { userId: "u1" }, "Be nice");

describe("MCP protocol", () => {
  it("negotiates the protocol version on initialize", async () => {
    const r = (await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })) as any;
    expect(r.result.protocolVersion).toBe("2025-03-26");
    expect(r.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(r.result.instructions).toBe("Be nice");
    const latest = (await call({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } })) as any;
    expect(latest.result.protocolVersion).toBe("2025-06-18");
  });

  it("lists tools without their handlers", async () => {
    const r = (await call({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as any;
    expect(r.result.tools.map((t: any) => t.name)).toEqual(["echo", "fails", "crashes"]);
    expect(r.result.tools[0]).toEqual({
      name: "echo", title: "Echo", description: "Echo the user and arguments",
      inputSchema: { type: "object" }, annotations: { readOnlyHint: true },
    });
  });

  it("calls a tool with the authenticated user", async () => {
    const r = (await call({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "echo", arguments: { a: 1 } } })) as any;
    expect(r.id).toBe(7);
    expect(r.result.structuredContent).toEqual({ user: "u1", args: { a: 1 } });
    expect(JSON.parse(r.result.content[0].text)).toEqual({ user: "u1", args: { a: 1 } });
  });

  it("reports expected tool errors to the model and hides unexpected ones", async () => {
    const r = (await call({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fails" } })) as any;
    expect(r.result).toEqual({ content: [{ type: "text", text: "No such line" }], isError: true });
    jest.spyOn(console, "error").mockImplementation(() => {});
    const c = (await call({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "crashes" } })) as any;
    expect(c.error.code).toBe(-32603);
    expect(c.error.message).not.toMatch(/secret/);
  });

  it("answers unknown methods and tools, bad JSON and notifications", async () => {
    expect(((await call({ jsonrpc: "2.0", id: 1, method: "resources/list" })) as any).error.code).toBe(-32601);
    expect(((await call({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "nope" } })) as any).error.code).toBe(-32602);
    expect(((await handleMcpBody("{not json", tools, { userId: "u1" }, "")) as any).error.code).toBe(-32700);
    expect(await call({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  });

  it("handles batches, skipping notifications", async () => {
    const r = (await call([
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 1, method: "ping" },
    ])) as any[];
    expect(r).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  });
});
