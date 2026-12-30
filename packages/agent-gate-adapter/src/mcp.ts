// AUTHORED-BY Codex GPT-6.2 Sol
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
import type { Readable, Writable } from "stream";
import type { Adapter } from "./adapter.js";
import { object } from "./files.js";

const empty = { type: "object", properties: {}, additionalProperties: false };
const tools = [
  {
    name: "inbox",
    description: "Read admitted incoming facts with their source, terms and quality.",
    inputSchema: empty,
  },
  {
    name: "propose",
    description:
      "Propose one installed operation. The gate can release, hold or stop it, or keep it waiting for its agreement.",
    inputSchema: {
      ...empty,
      properties: { operation: { type: "string" }, input: { type: "object" } },
      required: ["operation", "input"],
    },
  },
  {
    name: "status",
    description: "Read the outcome of an earlier proposal.",
    inputSchema: {
      ...empty,
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  { name: "recall", description: "Read labelled facts from gate memory.", inputSchema: empty },
] as const;

const revisions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const maxLine = 64 * 1024;
const maxResult = 512 * 1024;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** Sequential newline-delimited JSON-RPC, with a byte bound before parsing. */
async function* lines(input: Readable) {
  const buffer = Buffer.alloc(maxLine);
  let used = 0;
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0;
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start);
      const end = newline === -1 ? bytes.length : newline;
      const part = bytes.subarray(start, end);
      if (used + part.length > maxLine) throw new Error("MCP input exceeds line limit");
      part.copy(buffer, used);
      used += part.length;
      if (newline !== -1) {
        yield buffer.subarray(0, used);
        used = 0;
      }
      start = end + 1;
    }
  }
}

export async function serveMcp(host: Adapter, input: Readable, output: Writable): Promise<void> {
  let initialized = false;
  async function dispatch(message: Record<string, unknown>) {
    const params = message.params;
    if (
      message.method === "initialize" &&
      !initialized &&
      object(params) &&
      typeof params.protocolVersion === "string"
    ) {
      initialized = true;
      return {
        protocolVersion: revisions.includes(params.protocolVersion)
          ? params.protocolVersion
          : revisions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "agent-gate-adapter", version: "0.0.1" },
      };
    }
    if (message.method === "ping") return {};
    if (!initialized) throw new RpcError(-32002, "Initialize the session first");
    if (message.method === "tools/list") return { tools };
    if (message.method !== "tools/call") throw new RpcError(-32601, "Method not found");
    if (!object(params)) throw new RpcError(-32602, "Invalid tool parameters");
    const args = params.arguments ?? {};
    if (!object(args)) throw new RpcError(-32602, "Invalid tool arguments");
    const keys = Object.keys(args).length;
    let value: unknown;
    switch (params.name) {
      case "inbox":
      case "recall":
        if (keys !== 0) throw new RpcError(-32602, "This tool takes no arguments");
        value = await host.facts(params.name === "inbox");
        break;
      case "propose":
        if (keys !== 2 || typeof args.operation !== "string" || !object(args.input))
          throw new RpcError(-32602, "Expected an operation and input object");
        value = await host.propose(args.operation, args.input);
        break;
      case "status":
        if (keys !== 1 || typeof args.id !== "string")
          throw new RpcError(-32602, "Expected a proposal id");
        value = await host.status(args.id);
        break;
      default:
        throw new RpcError(-32602, "Unknown tool");
    }
    const body = JSON.stringify(value);
    if (Buffer.byteLength(body) > maxResult)
      throw new RpcError(-32000, "Tool result exceeds limit");
    return { content: [{ type: "text", text: body }], structuredContent: value };
  }

  for await (const line of lines(input)) {
    let id: string | number | null = null;
    let response: object;
    try {
      let message: unknown;
      try {
        message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
      } catch {
        throw new RpcError(-32700, "Parse error");
      }
      if (!object(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
        throw new RpcError(-32600, "Invalid request");
      if (!Object.hasOwn(message, "id")) continue;
      if (typeof message.id !== "string" && typeof message.id !== "number")
        throw new RpcError(-32600, "Invalid request id");
      id = message.id;
      response = { result: await dispatch(message) };
    } catch (error) {
      response = {
        error:
          error instanceof RpcError
            ? { code: error.code, message: error.message }
            : { code: -32603, message: "Adapter could not complete the request" },
      };
    }
    if (!output.writable) throw new Error("MCP output closed");
    if (!output.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...response })}\n`))
      await waitForDrain(output);
  }
}

function waitForDrain(output: Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      output.off("close", closed).off("finish", closed).off("error", done).off("drain", done);
      if (error) reject(error);
      else resolve();
    };
    const closed = () => done(new Error("MCP output closed"));
    output.once("close", closed).once("finish", closed).once("error", done).once("drain", done);
    // A synchronous write failure emits its error on the next tick.
    if (!output.writable && !output.errored) closed();
  });
}
