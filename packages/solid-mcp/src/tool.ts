// AUTHORED-BY Codex GPT-6.1-Sol
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { podOutputError } from "./output.js";

// AUTHORED-BY Claude Opus 5.5
/**
 * MCP behaviour hints every tool must declare (sst-69sz). `readOnlyHint` is true only when a
 * call can never modify the pod, including private audit entries; `idempotentHint` and
 * `destructiveHint` are given for every tool that can write.
 */
export type ToolHints =
  | { readOnlyHint: true; openWorldHint: boolean }
  | {
      readOnlyHint: false;
      destructiveHint: boolean;
      idempotentHint: boolean;
      openWorldHint: boolean;
    };

/** Reads that never write, not even an audit entry. */
export const READ_HINTS: ToolHints = { readOnlyHint: true, openWorldHint: true };

/**
 * Reads that may append a private audit entry for special-category data. Creating the audit
 * container replaces any existing ACL there with an owner-only one, so they are destructive.
 */
export const AUDITED_READ_HINTS: ToolHints = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

/** A registered tool, including its schema, behaviour hints and guarded handler. */
export interface PodTool {
  /** Canonical MCP tool name. */
  name: string;
  /** Compatibility names retained for the 0.2 release. */
  aliases: readonly string[];
  /** Human-readable tool title. */
  title: string;
  /** Tool behavior and restrictions. */
  description: string;
  /** Zod object schema, emitted as JSON Schema by the MCP SDK. */
  inputSchema: z.ZodObject;
  /** Shape of `structuredContent` in a successful result, when the tool returns one. */
  outputSchema?: z.ZodObject;
  /** Whether the handler may run on a read-only server. */
  readOnly: boolean;
  /** MCP tool annotations advertised to hosts. */
  annotations: ToolHints;
  /** Validate and execute, returning tool errors instead of throwing. */
  handler(input: unknown): Promise<CallToolResult>;
}

export function toolText(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

function toolError(error: unknown): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: podOutputError(error).message }],
  };
}

export function defineTool<Shape extends z.ZodRawShape>(
  definition: Omit<PodTool, "inputSchema" | "handler"> & {
    inputSchema: z.ZodObject<Shape>;
    handler(input: z.output<z.ZodObject<Shape>>): Promise<CallToolResult>;
  },
  readOnly: boolean,
): PodTool {
  return {
    ...definition,
    async handler(input) {
      if (!definition.readOnly && readOnly) {
        return toolError(
          "write disabled: server is read-only (set readOnly:false to enable writes).",
        );
      }
      try {
        return await definition.handler(definition.inputSchema.parse(input));
      } catch (error) {
        return toolError(error);
      }
    },
  };
}
