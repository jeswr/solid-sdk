// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { isRecord } from "./protocol.js";

function hasOnly(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).every((key) => fields.includes(key));
}

export function validCacheControl(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) &&
      hasOnly(value, ["type", "ttl"]) &&
      value.type === "ephemeral" &&
      (value.ttl === undefined || value.ttl === "5m"))
  );
}

function textBlock(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasOnly(value, ["type", "text", "cache_control"]) &&
    value.type === "text" &&
    typeof value.text === "string" &&
    validCacheControl(value.cache_control)
  );
}

export function inlineText(value: unknown): boolean {
  return typeof value === "string" || (Array.isArray(value) && value.every(textBlock));
}

/** Upper bound on each opaque thinking field, well under the request body limit. */
export const maxThinkingFieldLength = 32 * 1024;

function boundedString(value: unknown, minimum: number): value is string {
  return (
    typeof value === "string" && value.length >= minimum && value.length <= maxThinkingFieldLength
  );
}

/**
 * Thinking blocks the model returned, echoed back unchanged in a later assistant turn, as the
 * Messages API requires during tool use. They take no cache_control. Their bytes are part of
 * the serialized body, so the reservation's one-token-per-byte estimate covers them.
 */
function thinkingBlock(value: Record<string, unknown>): boolean {
  if (value.type === "thinking") {
    return (
      hasOnly(value, ["type", "thinking", "signature"]) &&
      boundedString(value.thinking, 0) &&
      boundedString(value.signature, 1)
    );
  }
  return (
    value.type === "redacted_thinking" &&
    hasOnly(value, ["type", "data"]) &&
    boundedString(value.data, 1)
  );
}

function messageBlock(value: unknown, role: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.type === "text") return textBlock(value);
  if (value.type === "thinking" || value.type === "redacted_thinking") {
    return role === "assistant" && thinkingBlock(value);
  }
  if (!validCacheControl(value.cache_control)) return false;
  switch (value.type) {
    case "tool_use":
      return (
        hasOnly(value, ["type", "id", "name", "input", "cache_control"]) &&
        typeof value.id === "string" &&
        typeof value.name === "string" &&
        isRecord(value.input)
      );
    case "tool_result":
      return (
        hasOnly(value, ["type", "tool_use_id", "content", "is_error", "cache_control"]) &&
        typeof value.tool_use_id === "string" &&
        (value.is_error === undefined || typeof value.is_error === "boolean") &&
        inlineText(value.content)
      );
    default:
      return false;
  }
}

export function validMessage(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasOnly(value, ["role", "content"]) &&
    (value.role === "user" || value.role === "assistant") &&
    (typeof value.content === "string" ||
      (Array.isArray(value.content) &&
        value.content.every((block) => messageBlock(block, value.role))))
  );
}

export function customTool(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasOnly(value, ["type", "name", "description", "input_schema", "cache_control", "strict"]) &&
    (value.type === undefined || value.type === "custom") &&
    typeof value.name === "string" &&
    (value.description === undefined || typeof value.description === "string") &&
    (value.strict === undefined || typeof value.strict === "boolean") &&
    isRecord(value.input_schema) &&
    validCacheControl(value.cache_control)
  );
}

function validToolChoice(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  const { type, disable_parallel_tool_use: disableParallel } = value;
  if (type === "none") return hasOnly(value, ["type"]);
  if (disableParallel !== undefined && typeof disableParallel !== "boolean") return false;

  // The allowed models reject forced tool use ("any" and "tool") with a 400.
  return type === "auto" && hasOnly(value, ["type", "disable_parallel_tool_use"]);
}

function validMetadata(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) &&
      hasOnly(value, ["user_id"]) &&
      (value.user_id === undefined ||
        (typeof value.user_id === "string" && value.user_id.length <= 256)))
  );
}

function validStopSequences(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length <= 16 &&
      value.every((text) => typeof text === "string" && text.length > 0 && text.length <= 256))
  );
}

export function validMessageOptions(body: Record<string, unknown>): boolean {
  return (
    validToolChoice(body.tool_choice) &&
    validMetadata(body.metadata) &&
    validStopSequences(body.stop_sequences)
  );
}

/** Thinking and effort the operator fixes for a model; callers cannot set either. */
export interface ModelParams {
  thinking?: { type: "adaptive" } | { type: "between_tools" };
  effort?: "low" | "medium" | "high";
}

export function validModelParams(value: unknown): value is ModelParams {
  if (!isRecord(value) || !hasOnly(value, ["thinking", "effort"])) return false;
  const { thinking, effort } = value;
  return (
    (thinking === undefined ||
      (isRecord(thinking) &&
        hasOnly(thinking, ["type"]) &&
        (thinking.type === "adaptive" || thinking.type === "between_tools"))) &&
    (effort === undefined || effort === "low" || effort === "medium" || effort === "high")
  );
}
