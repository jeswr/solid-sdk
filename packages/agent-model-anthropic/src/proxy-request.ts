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

function messageBlock(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.type === "text") return textBlock(value);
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
      (Array.isArray(value.content) && value.content.every(messageBlock)))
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
