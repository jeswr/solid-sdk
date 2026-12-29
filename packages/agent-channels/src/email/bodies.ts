// AUTHORED-BY Codex GPT-6.1-Sol
import {
  type AnyMessage,
  canonicalJson,
  type Json,
  type JsonObject,
  proseText,
} from "@jeswr/agent-model";
import { envelope } from "../direct/shared.js";

const SUMMARY_START = "--- Summary generated from the signed statement ---";
const SUMMARY_END = "--- End of summary ---";

function short(v: unknown, max = 160): string {
  const s = typeof v === "string" ? v : canonicalJson(v);
  const points = Array.from(s);
  return points.length > max ? `${points.slice(0, max - 3).join("")}...` : s;
}

function isTimeSlot(value: Json): value is { start: string; end: string } {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.start === "string" &&
    typeof value.end === "string"
  );
}

/**
 * A prose reply's text in full, marked as a model's (UNS-13). Every line starts with a bar, so the
 * text cannot pass for a line of the summary. Mail readers drop lines that start with `>`.
 */
export function proseLines(text: string, party: string | undefined): string[] {
  return [
    proseAttribution(party),
    ...text.split(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/).map((line) => `| ${line}`),
  ];
}

function proseAttribution(party: string | undefined): string {
  return `Text written by a model on behalf of ${party}:`;
}

/** The attributed prose as one JSON string, as footer-only chat and Slack write it. */
export function proseBodyText(text: string, party: string | undefined): string {
  return `${proseAttribution(party)} ${canonicalJson(text)}`;
}

function structuredMark(m: AnyMessage): string | undefined {
  return m.authorship && proseText(m) === undefined
    ? `Contains text written by a model on behalf of ${m.authorship.onBehalfOf}`
    : undefined;
}

/** One-line copy of a message for channels that show its whole body as JSON. */
export function bodyText(m: AnyMessage): string {
  const text = proseText(m);
  const mark = structuredMark(m);
  return `Agent ${m.kind}: ${canonicalJson(m.body)}${
    text === undefined
      ? mark === undefined
        ? ""
        : `\n${mark}`
      : `\n${proseBodyText(text, m.from.onBehalfOf)}`
  }`;
}

/** Deterministic, parity-critical summary lines for one message. */
export function summaryLines(m: AnyMessage): string[] {
  const lines = [`Kind: ${m.kind}`, `Conversation: ${m.conversation}`, `Message: ${m.id}`];
  if (m.inReplyTo) lines.push(`In reply to: ${m.inReplyTo}`);
  const mark = structuredMark(m);
  if (mark !== undefined) lines.push(mark);
  switch (m.kind) {
    case "propose": {
      lines.push(
        `Operation: ${m.body.operation.id} v${m.body.operation.version}`,
        `Round: ${m.body.round}`,
        `Terms digest: ${m.body.termsDigest}`,
      );
      const t = m.body.terms as JsonObject;
      for (const key of Object.keys(t).sort()) {
        const value = t[key];
        if (
          key === "candidates" &&
          Array.isArray(value) &&
          value.length > 0 &&
          value.every(isTimeSlot)
        ) {
          lines.push("Candidate times (UTC):");
          for (const c of value) lines.push(`  - ${c.start} to ${c.end}`);
        } else {
          lines.push(`Term ${key}: ${short(value)}`);
        }
      }
      break;
    }
    case "accept":
      lines.push(
        `Accepts proposal: ${m.body.proposal}`,
        `Terms digest: ${m.body.termsDigest}`,
        `Agreement: ${m.body.agreement}`,
      );
      if (m.body.selection) lines.push(`Selection: ${short(m.body.selection, 300)}`);
      break;
    case "refuse":
    case "unsupported":
    case "indeterminate":
      lines.push(`Reason: ${m.body.reason}`);
      if (m.body.detail) lines.push(`Detail: ${short(m.body.detail, 300)}`);
      break;
    case "invoke":
      lines.push(
        `Operation: ${m.body.operation.id} v${m.body.operation.version}`,
        `Basis: ${m.body.basis.kind}`,
      );
      if (m.body.purpose) lines.push(`Purpose: ${m.body.purpose}`);
      break;
    case "deliver": {
      const text = proseText(m);
      lines.push(
        `Operation: ${m.body.operation.id} v${m.body.operation.version}`,
        `Output fields: ${Object.keys(m.body.output).sort().join(", ")}`,
        ...(text === undefined ? [] : proseLines(text, m.from.onBehalfOf)),
      );
      break;
    }
    case "receipt":
      lines.push(
        `Activity: ${m.body.activity}`,
        `Outcome: ${m.body.outcome}${m.body.final ? " (final)" : ""}`,
      );
      if (m.body.observed) lines.push(`Observed: ${short(m.body.observed, 300)}`);
      break;
    case "describe":
      lines.push("Request: implementation description");
      break;
    case "description":
      lines.push("Content: implementation description (advertises support; grants nothing)");
      break;
  }
  return lines;
}

/**
 * The full human fallback text — a deterministic function of the signed message, so any
 * receiver can re-derive it. Labels software representation and synthetic scope.
 */
export function renderHuman(m: AnyMessage, footer: string): string {
  const actor = m.from.actor ?? "an anonymous client";
  const party = m.from.onBehalfOf
    ? `on behalf of ${m.from.onBehalfOf}`
    : "without a represented party";
  return [
    "AUTOMATED MESSAGE - SYNTHETIC TEST",
    "",
    `This email was generated by a software agent (${actor}) ${party}.`,
    `Operator: ${m.from.operator ?? "not disclosed"}.`,
    "It is part of a synthetic pilot between test accounts controlled by the same person.",
    "It has no legal, commercial, booking or payment effect.",
    "This label is not evidence of authority. The receiving agent acts only on the attached",
    `signed statement (profile ${m.profile}), after its own verification and policy checks.`,
    "",
    SUMMARY_START,
    ...summaryLines(m),
    SUMMARY_END,
    "",
    "A person may reply in plain text. A reply without the signed attachment is not acted on",
    "automatically.",
    "",
    footer,
  ].join("\n");
}

function htmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
/** Pure parity renderings; no signature verification or transport. */
export function renderBodies(message: AnyMessage, compactJws: string, footer: string) {
  const human = renderHuman(message, footer);
  const carrier = envelope(compactJws);
  return { human, html: renderHtml(human, carrier), carrier };
}
/** The HTML alternative: the plain text, escaped, plus the inline signed-message carrier. */
export function renderHtml(human: string, carrier: string): string {
  return `<!doctype html><html><body><pre>${htmlEscape(human)}</pre><script type="application/ld+json">${carrier
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")}</script></body></html>`;
}
