// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
import { isClaimEvidence, unverifiedEvidenceClaim } from "../mechanisms/selective.js";
/** A vocabulary types values, not field names guessed to contain prose (UNS-8..13). */

import type { z } from "zod";
import { isIri } from "../core/canonical.js";
import {
  type AnyMessage,
  type EvidenceItem,
  type MessageKind,
  REASON_CODES,
} from "../core/types.js";
import { copyData } from "../model/copy.js";
import { CONFIGURATION_PREFERENCE } from "./configurations.js";

export interface ContentType {
  readonly type: "identifier" | "code" | "number" | "date" | "term";
  /** Closed values for codes and defined terms. */
  readonly values?: readonly (string | number | boolean)[];
  readonly claimType?: string;
}
export type ContentVocabulary = Readonly<Record<string, ContentType>>;

/** Trusted domain configuration, installed with a handler rather than supplied by a proposal. */
export interface ContentProfile {
  /** Require a fresh decision for delivery after accepting an offer. */
  readonly separateAcceptanceApproval?: boolean;
  readonly vocabulary: ContentVocabulary;
  /** Permits a prose answer of up to this many UTF-8 bytes. */
  readonly proseReply?: { readonly maxBytes: number };
  readonly purposes?: Readonly<Record<string, readonly string[]>>;
  readonly identifiers?: readonly string[];
  /**
   * Where a message for this operation states terms of its own, besides the positions the
   * protocol defines. Paths are written as in `vocabulary`. Anything at one of them counts,
   * whether or not it can be read as terms.
   */
  readonly termsAt?: readonly string[];
  readonly reliance?: import("../gates/common.js").RelianceProfile;
  /** A compound defined term: verified JWS, strict schema, and vocabulary for its claims. */
  readonly protectedTerms?: Readonly<
    Record<
      string,
      {
        readonly typ: string;
        readonly role: import("../mechanisms/trust.js").KeyRole;
        readonly schema: z.ZodType;
        readonly vocabulary: ContentVocabulary;
      }
    >
  >;
}

export function readingValueAllowed(
  value: unknown,
  declaration: {
    readonly type: "code" | "number" | "date" | "term";
    readonly values?: readonly (string | number | boolean)[];
  },
): boolean {
  if (declaration.values && !declaration.values.includes(value as string)) return false;
  if (declaration.type === "number") return typeof value === "number" && Number.isFinite(value);
  if (declaration.type === "date")
    return (
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value
    );
  return (
    (typeof value === "string" || typeof value === "boolean") &&
    declaration.values?.includes(value) === true
  );
}

export interface KnownContent {
  readonly identifiers: ReadonlySet<string>;
  readonly terms?: ReadonlySet<string>;
}

/** Collect values already received/installed; never call on a proposed outgoing body. */
export function identifiersIn(value: unknown): string[] {
  const found = new Set<string>();
  const visit = (item: unknown) => {
    if (typeof item === "string" && isIri(item)) found.add(item);
    else if (item && typeof item === "object")
      for (const [key, child] of Object.entries(item)) {
        if (isIri(key)) found.add(key);
        visit(child);
      }
  };
  visit(value);
  return [...found];
}

function matches(pattern: string, path: string): boolean {
  const a = pattern.split(".");
  const b = path.split(".");
  return a.length === b.length && a.every((p, i) => p === "*" || p === b[i]);
}

/** Where a message states terms of its own: the offer, the agreement it relies on, its input. */
const PROTOCOL_TERMS = ["terms", "termsDigest", "agreement", "basis.agreement", "input.terms"];

/**
 * Whether a message states or names terms for what it carries (UNS-9): an offer or an acceptance,
 * terms attached to an item in their wire form, or anything at all where the protocol or the
 * operation's profile puts terms. A field that only sounds like terms is data.
 */
export function messageStatesTerms(message: AnyMessage, profile?: ContentProfile): boolean {
  if (message.kind === "propose" || message.kind === "accept") return true;
  const positions = [...PROTOCOL_TERMS, ...(profile?.termsAt ?? [])];
  const states = (value: unknown, path: string): boolean => {
    if (!value || typeof value !== "object") return false;
    return Object.entries(value).some(([key, child]) => {
      if (child === undefined) return false;
      const at = path ? `${path}.${segment(key)}` : segment(key);
      const attached =
        key === "terms" && child !== null && typeof child === "object" && "policy" in child;
      return attached || positions.some((position) => matches(position, at)) || states(child, at);
    });
  };
  return states(copyData(message.body), "");
}

function declarationAt(vocabulary: ContentVocabulary, path: string): ContentType | undefined {
  if (Object.hasOwn(vocabulary, path)) return vocabulary[path];
  return Object.entries(vocabulary)
    .filter(([pattern]) => matches(pattern, path))
    .sort(([a], [b]) => a.split("*").length - b.split("*").length)[0]?.[1];
}
function typed(
  value: unknown,
  declaration: ContentType | undefined,
  known?: KnownContent,
): boolean {
  if (!declaration) return false;
  if (typeof value === "number") return declaration.type === "number" && Number.isFinite(value);
  if (
    (declaration.type === "code" || declaration.type === "term") &&
    (typeof value === "string" || typeof value === "boolean")
  )
    return (
      declaration.values?.includes(value) === true ||
      (declaration.type === "term" &&
        declaration.values === undefined &&
        typeof value === "string" &&
        known?.terms?.has(value) === true)
    );
  if (typeof value !== "string") return false;
  if (declaration.type === "identifier")
    return isIri(value) && known?.identifiers.has(value) === true;
  if (declaration.type === "date") {
    const day = value.slice(0, 10);
    const dayTime = Date.parse(`${day}T00:00:00Z`);
    return (
      /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      Number.isFinite(dayTime) &&
      new Date(dayTime).toISOString().slice(0, 10) === day
    );
  }
  return false;
}
const segment = (key: string) =>
  key.replaceAll("~", "~0").replaceAll(".", "~1").replaceAll("*", "~2");

/** Paths are relative to the body; * matches one member/index. Literal dots use ~1. */
export function freeStrings(
  value: unknown,
  vocabulary: ContentVocabulary = {},
  known?: KnownContent,
): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const visit = (v: unknown, path: string) => {
    if (typeof v === "string") {
      if (!typed(v, declarationAt(vocabulary, path), known)) out.push({ path, text: v });
    } else if (v && typeof v === "object") {
      for (const [k, child] of Object.entries(v))
        visit(child, path ? `${path}.${segment(k)}` : segment(k));
    }
  };
  visit(value, "");
  return out;
}

/** Public parameter names are fixed too: unknown keys and open scalars can encode task data. */
export function hasOpenPublicData(value: unknown, vocabulary: ContentVocabulary): boolean {
  const paths = Object.keys(vocabulary).map((path) => path.split("."));
  const visit = (item: unknown, parts: string[], arrays: boolean[]): boolean => {
    const declaration = declarationAt(vocabulary, parts.join("."));
    if (typeof item === "number" || (typeof item === "string" && declaration?.type === "date"))
      return declaration?.values?.includes(item) !== true;
    if (!item || typeof item !== "object") return false;
    return Object.entries(item).some(([key, child]) => {
      const next = [...parts, segment(key)];
      const flags = [...arrays, Array.isArray(item)];
      const named = paths.some(
        (pattern) =>
          pattern.length >= next.length &&
          next.every((part, i) => pattern[i] === part || (pattern[i] === "*" && flags[i])),
      );
      const emptyInput =
        next.length === 1 &&
        key === "input" &&
        child &&
        typeof child === "object" &&
        !Array.isArray(child) &&
        Object.keys(child).length === 0;
      return (!named && !emptyInput) || visit(child, next, flags);
    });
  };
  return visit(value, [], []);
}

export const CORE_CONTENT_VOCABULARY: ContentVocabulary = {
  "operation.id": { type: "identifier" },
  "operation.version": { type: "code", values: ["0.1", "0.2", "1"] },
  reason: { type: "code", values: REASON_CODES },
  "accepted.*": { type: "code", values: CONFIGURATION_PREFERENCE },
  termsDigest: { type: "identifier" },
  purpose: { type: "identifier" },
  ref: { type: "identifier" },
  activity: { type: "identifier" },
  proposal: { type: "identifier" },
  agreement: { type: "identifier" },
  counters: { type: "identifier" },
  "challenge.id": { type: "identifier" },
  "challenge.nonce": { type: "identifier" },
  "needs.id": { type: "identifier" },
  "needs.nonce": { type: "identifier" },
  "needs.expiresAt": { type: "date" },
  "needs.approval": { type: "identifier" },
  "basis.kind": {
    type: "code",
    values: ["public", "represented", "agreement", "grant", "invocation"],
  },
  "basis.agreement": { type: "identifier" },
  "basis.grant": { type: "identifier" },
  "basis.invocation": { type: "identifier" },
  outcome: { type: "code", values: ["completed", "not-executed", "uncertain"] },
};

/** Filter an admitted peer list to local configuration IDs, preserving its order. */
export function peerConfigurationNotice(
  message: AnyMessage,
): Extract<AnyMessage, { kind: "refuse" | "unsupported" | "indeterminate" }> | undefined {
  if (
    (message.kind === "refuse" ||
      message.kind === "unsupported" ||
      message.kind === "indeterminate") &&
    Array.isArray(message.body?.accepted)
  ) {
    const accepted = message.body.accepted.filter((id) => CONFIGURATION_PREFERENCE.includes(id));
    if (accepted.length === message.body.accepted.length) return message;
    return { ...message, body: { ...message.body, accepted } };
  }
  return undefined;
}

/** Classify the data-bearing portion of a message from declared vocabulary, not core flags. */
export function dataClaims(
  value: unknown,
  vocabulary: ContentVocabulary,
  prefix = "",
  known?: KnownContent,
): { claims: string[]; unknown: boolean } {
  const claims = new Set<string>();
  let unknown = false;
  const visit = (v: unknown, path: string) => {
    if (v && typeof v === "object") {
      for (const [key, child] of Object.entries(v))
        visit(child, path ? `${path}.${segment(key)}` : segment(key));
      return;
    }
    if (v === null) return;
    const declaration = declarationAt(vocabulary, path);
    if (!typed(v, declaration, known)) {
      unknown = true;
      return;
    }
    if (declaration?.claimType) claims.add(declaration.claimType);
  };
  visit(value, prefix);
  return { claims: [...claims], unknown };
}

/** The recipient's scope and the disclosure check must cover the same release. */
export function releaseClaims(
  evidence: readonly EvidenceItem[],
  kind: MessageKind | undefined,
  body: object,
  vocabulary: ContentVocabulary,
  known?: KnownContent,
) {
  const key =
    kind === "propose"
      ? "terms"
      : kind === "invoke"
        ? "input"
        : kind === "deliver"
          ? "output"
          : kind === "receipt"
            ? "observed"
            : undefined;
  const value = key && (body as Record<string, unknown>)[key];
  const payload = key && value ? dataClaims(value, vocabulary, key, known) : undefined;
  const types = new Set(payload?.claims);
  for (const item of evidence) {
    if (!isClaimEvidence(item)) continue;
    const { claimType } = unverifiedEvidenceClaim(item);
    if (typeof claimType !== "string" || !claimType || claimType.length > 256)
      return { payload, invalid: true as const };
    types.add(claimType);
  }
  return { payload, claimTypes: [...types] };
}

/** Model-authored readings remain free text even when transported inside a signed credential. */
export function freeMessageStrings(
  message: AnyMessage,
  vocabulary: ContentVocabulary = {},
  known?: KnownContent,
): { path: string; text: string }[] {
  const found = freeStrings(message.body, { ...CORE_CONTENT_VOCABULARY, ...vocabulary }, known);
  for (const [index, part] of (message.content ?? []).entries())
    found.push({
      path: `content.${index}.bytes`,
      text:
        typeof part.bytes === "string"
          ? part.bytes
          : `Unstructured ${part.mediaType} part ${part.digest}`,
    });
  for (const [index, evidence] of (message.evidence ?? []).entries()) {
    if (!isClaimEvidence(evidence)) continue;
    try {
      const claim = unverifiedEvidenceClaim(evidence);
      if (claim.issuer !== message.from.actor || claim.method !== "model-output") continue;
      const readingVocabulary = Object.fromEntries(
        Object.entries(vocabulary)
          .filter(([path]) => path.startsWith("reading."))
          .map(([path, type]) => [path.slice(8), type]),
      );
      found.push(
        ...freeStrings(claim.value, readingVocabulary, known).map((item) => ({
          path: `evidence.${index}.value${item.path ? `.${item.path}` : ""}`,
          text: item.text,
        })),
      );
    } catch {
      /* Integrity checks reject unreadable credentials before release. */
    }
  }
  return found;
}
