// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
/**
 * Executor-only MCP send half: the reference `mcp-tool/2026-07-28` binding. Discovery and
 * the tool list are checked before one `answerable_exchange` call carries the compact JWS.
 */
import { canonicalJson, DEFAULT_LIMITS, parseBoundedJson } from "@jeswr/agent-model";
import type { ChannelBinding } from "../binding.js";
import {
  type CarriageSendOptions,
  createCarriageSend,
  readRequest,
  record,
  signedCopy,
} from "../carriage-http.js";
import { ChannelParseError } from "../errors.js";
import { MCP_STRUCTURED } from "../profiles.js";
import type { CarriageResponse, PinnedPeer, SendGrant } from "../types.js";

export const MCP_REVISION = "2026-07-28";
export const MCP_TOOL = "answerable_exchange";
/** Wire media type: canonical JSON of the pinned endpoint and the exact request body. */
export const MCP_WIRE_MEDIA_TYPE = "application/vnd.jeswr.mcp-request+json";
type Method = "server/discover" | "tools/list" | "tools/call";
const META = {
  "io.modelcontextprotocol/protocolVersion": MCP_REVISION,
  "io.modelcontextprotocol/clientCapabilities": {},
};
const MESSAGE_SCHEMA = canonicalJson({
  type: "object",
  properties: {
    bytes: { type: "string", contentEncoding: "base64" },
    mediaType: { type: "string" },
  },
  required: ["bytes", "mediaType"],
  additionalProperties: false,
});

export interface McpSendOptions extends CarriageSendOptions {
  /**
   * The single tool server this binding reaches. The account's send grant must name this
   * endpoint as its `resource`: a grant for any other resource, or for none, is refused
   * before any request, so the channel credential never reaches another server (TR-7).
   */
  readonly peer: PinnedPeer;
}

/** The reference `mcpRequest` body, byte for byte. */
function body(method: Method, id: string, compactJws?: string): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method,
    params: {
      // biome-ignore lint/style/useNamingConvention: MCP requires the _meta member.
      _meta: META,
      ...(compactJws === undefined ? {} : { name: MCP_TOOL, arguments: signedCopy(compactJws) }),
    },
  });
}

function headers(method: Method, grant: SendGrant): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": MCP_REVISION,
    "Mcp-Method": method,
    ...(method === "tools/call" ? { "Mcp-Name": MCP_TOOL } : {}),
    Authorization: `Bearer ${grant.accessToken}`,
  };
}

/** Discovery and tool metadata are untrusted: keep only the schema-bound tool. */
function checkPreflight(method: Method, response: CarriageResponse): void {
  try {
    const type = response.headers["content-type"] ?? "";
    if (
      response.status < 200 ||
      response.status > 299 ||
      type.replace(/;.*$/s, "").trim().toLowerCase() !== "application/json"
    )
      throw new TypeError();
    const json = parseBoundedJson(Buffer.from(response.body).toString("utf8"), {
      ...DEFAULT_LIMITS,
      maxEnvelopeBytes: response.body.byteLength,
    });
    // Any missing or mistyped member throws and refuses; every check runs without branching.
    const result = record(record(json).result);
    let checks: boolean[];
    if (method === "server/discover") {
      const server = record(result.serverInfo);
      record(record(result.capabilities).tools);
      checks = [
        result.protocolVersion === MCP_REVISION,
        typeof server.name === "string",
        typeof server.version === "string",
      ];
    } else {
      const tools = result.tools as unknown[];
      const tool = record(tools[0]);
      // The description is dropped unread; only its type is checked.
      checks = [
        result.resultType === "complete",
        Array.isArray(tools),
        tools.length === 1,
        tool.name === MCP_TOOL,
        ["undefined", "string"].includes(typeof tool.description),
        canonicalJson(tool.inputSchema) === MESSAGE_SCHEMA,
        canonicalJson(tool.outputSchema) === MESSAGE_SCHEMA,
      ];
    }
    if (checks.includes(false)) throw new TypeError();
  } catch {
    throw new ChannelParseError(`MCP ${method} response is incompatible`);
  }
}

const isString = (value: unknown) => typeof value === "string";
/** The required members of each supported MCP content block type. */
const CONTENT: Readonly<Record<string, (block: Record<string, unknown>) => boolean>> = {
  text: (block) => isString(block.text),
  image: (block) => isString(block.data) && isString(block.mimeType),
  audio: (block) => isString(block.data) && isString(block.mimeType),
  resource: (block) => {
    const resource = record(block.resource);
    return isString(resource.uri) && (isString(resource.text) || isString(resource.blob));
  },
  resource_link: (block) => isString(block.uri) && isString(block.name),
};
function validContent(item: unknown): boolean {
  try {
    const block = record(item);
    const type = block.type;
    // A non-string, unknown or inherited type name is not a supported content block.
    return (
      typeof type === "string" &&
      Object.hasOwn(CONTENT, type) &&
      (CONTENT[type] as (b: typeof block) => boolean)(block)
    );
  } catch {
    return false;
  }
}

/** Construct the send half. No lookup or idempotent resend: unresolved sends stay uncertain. */
export function createMcpSend(options: McpSendOptions): NonNullable<ChannelBinding["send"]> {
  return createCarriageSend(
    {
      name: "MCP",
      profile: MCP_STRUCTURED,
      mediaType: MCP_WIRE_MEDIA_TYPE,
      ref: "mcp",
      request: (compactJws, id) => body("tools/call", id, compactJws),
      compact(request) {
        const read = readRequest(
          request,
          (value) => (value as { params: { arguments: unknown } }).params.arguments,
        );
        if (body("tools/call", read.id, read.compactJws) !== request)
          throw new ChannelParseError("MCP request is not the reference tool call");
        return read;
      },
      headers: (grant) => headers("tools/call", grant),
      authorize(grant, endpoint) {
        if (grant.resource !== endpoint)
          throw new ChannelParseError("MCP send grant was not issued for the pinned tool server");
        return grant.resource;
      },
      // Only a valid completed tool result records delivery: a reported error, a partial
      // result, an unknown content type or a malformed one leaves delivery uncertain.
      delivered: (result) =>
        result.resultType === "complete" &&
        Array.isArray(result.content) &&
        result.content.every(validContent) &&
        (result.isError === undefined || result.isError === false),
      async preflight(exchange, grant) {
        for (const method of ["server/discover", "tools/list"] as const)
          checkPreflight(method, await exchange(body(method, method), headers(method, grant)));
      },
    },
    options,
    [options.peer],
  );
}
