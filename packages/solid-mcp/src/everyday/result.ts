// AUTHORED-BY Claude Opus 5.6
/** The shared shape of an everyday tool's answer: compact JSON, bounded, with advice. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ToolHints } from "../tool.js";
import { line } from "./text.js";

/** Creates one new item each time it is called, and never touches an existing one. */
export const ADD_HINTS: ToolHints = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

/** Changes or removes something that is there, so a host may want to ask the person first. */
export const CHANGE_HINTS: ToolHints = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

export const truncatedField = z
  .boolean()
  .describe("True when something was left out. Say so, and follow hint to get the rest.");
export const hintField = z
  .string()
  .optional()
  .describe("What was left out or assumed, and what to do about it.");

export function limitField(standard: number, most: number) {
  return z
    .number()
    .int()
    .min(1)
    .max(most)
    .default(standard)
    .describe(`Most items to return (default ${standard}, at most ${most}).`);
}

export function hintOf(...parts: (string | false | undefined)[]): string | undefined {
  return parts.filter(Boolean).join(" ") || undefined;
}

/** A name from the pod or the request inside a sentence of ours. */
export function quoted(name: string): string {
  return `"${line(name, 80).replaceAll('"', "'")}"`;
}

/** Names shown in an answer, or in a sentence of ours: enough to choose from, never endless. */
export const MOST_NAMES = 100;
export function namesOf(names: readonly string[]): string {
  const shown = names.slice(0, 15).map(quoted).join(", ");
  return names.length > 15 ? `${shown} and ${names.length - 15} more` : shown;
}

/** The same data twice, as the protocol asks: for hosts that read structure, and for the rest. */
export function jsonResult(data: Record<string, unknown>): CallToolResult {
  const text = JSON.stringify(data);
  return {
    content: [{ type: "text", text }],
    structuredContent: JSON.parse(text) as Record<string, unknown>,
  };
}
