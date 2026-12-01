// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { isMoney } from "@jeswr/agent-consent";
import type { ActivityEntry, Chat, ChatMessage } from "./types.js";

type Row = Record<string, unknown>;

function object(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function strings(row: Row, ...keys: string[]): boolean {
  return keys.every((key) => typeof row[key] === "string");
}

function optionalStrings(row: Row, ...keys: string[]): boolean {
  return keys.every((key) => row[key] === undefined || typeof row[key] === "string");
}

function rows(value: unknown, check: (row: Row) => boolean): boolean {
  return Array.isArray(value) && Array.from(value).every((row) => object(row) && check(row));
}

function textList(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === "string");
}

export function isSavedActivity(value: unknown): value is ActivityEntry {
  return (
    object(value) &&
    strings(value, "id", "at", "summary") &&
    (value.outcome === "go" || value.outcome === "ask" || value.outcome === "stop") &&
    ["purchases", "shared", "asked", "blocked", "sign-ins"].some(
      (filter) => filter === value.filter,
    ) &&
    optionalStrings(
      value,
      "detail",
      "digest",
      "authority",
      "consentJws",
      "orderRef",
      "receiptJws",
    ) &&
    (value.traceSeq === undefined || Number.isSafeInteger(value.traceSeq))
  );
}

export function isSavedChat(value: unknown): value is Omit<Chat, "messages"> & {
  readonly messages: readonly unknown[];
} {
  return object(value) && strings(value, "id", "title") && Array.isArray(value.messages);
}

export function isSavedMessage(value: unknown): value is ChatMessage {
  if (!object(value) || !strings(value, "id", "at")) return false;
  switch (value.type) {
    case "text":
      return (value.role === "user" || value.role === "agent") && strings(value, "text");
    case "products":
      return rows(
        value.items,
        (item) =>
          strings(item, "id", "name", "store", "delivery", "returns", "color") &&
          (item.art === "sneaker" || item.art === "sock" || item.art === "jacket") &&
          isMoney(item.price) &&
          textList(item.variants) &&
          item.variants.length > 0,
      );
    case "comparison":
      return (
        rows(
          value.columns,
          (col) => strings(col, "id", "title", "party") && optionalStrings(col, "best"),
        ) &&
        rows(value.rows, (row) => strings(row, "label") && textList(row.values)) &&
        optionalStrings(value, "footnote")
      );
    case "offer":
      return (
        strings(value, "party", "headline", "sourceLine", "recordId") &&
        rows(value.rows, (row) => strings(row, "label", "value"))
      );
    case "receipt":
      // The receipt renderer already replaces unreadable details with the saved-history label.
      return strings(value, "recordId");
    case "limit-chip":
      return (
        strings(value, "label", "ruleId") &&
        isMoney(value.used) &&
        isMoney(value.limit) &&
        (value.tone === "go" || value.tone === "ask")
      );
    case "progress":
      return (
        strings(value, "title") &&
        rows(
          value.steps,
          (step) => strings(step, "id", "label", "state") && optionalStrings(step, "party"),
        )
      );
    case "approval":
      return (
        strings(value, "requestId", "summary") &&
        optionalStrings(value, "resolvedAt") &&
        ["pending", "approved-once", "standing-set", "denied", "expired", "cancelled"].some(
          (state) => state === value.state,
        )
      );
    case "blocked":
      return (
        strings(value, "title", "source", "reason", "ruleText", "recordId") &&
        optionalStrings(value, "quoted")
      );
    case "rule-change":
      // A restored rule change renders only its summary and saved-history label.
      return strings(value, "summary");
    case "sign-in":
      return strings(value, "site", "account", "method");
    case "stopped":
      return true;
    default:
      return false;
  }
}
