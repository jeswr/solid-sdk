// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Claude Opus 5.5
/**
 * Structural validation of decoded messages. Strict: an unknown field anywhere in the
 * envelope or a core body is refused (`unsupported-term`), because an unrecognised
 * consequential term must not be silently ignored (A3). Domain terms inside `terms`,
 * `input` and `output` are validated by the operation's own schema.
 */
import { z } from "zod";
import {
  type AnyMessage,
  MESSAGE_KINDS,
  type MessageKind,
  REASON_CODES,
  type ReasonCode,
} from "./types.js";

const MAX_ID = 512;

/**
 * The first millisecond clock tick at or after a valid, explicitly offset ISO instant.
 * Anything that is not a string is not an instant: NaN, never a throw (fail closed).
 */
export function instantClockTick(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const match =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match || match[0] !== value) return NaN;
  const [, calendar, seconds = "00", fraction = "", offset] = match;
  const local = `${calendar}:${seconds}.${fraction.slice(0, 3).padEnd(3, "0")}`;
  const localAsUtc = Date.parse(`${local}Z`);
  if (!Number.isFinite(localAsUtc) || new Date(localAsUtc).toISOString() !== `${local}Z`)
    return NaN;
  return Date.parse(`${local}${offset}`) + Number(/[1-9]/.test(fraction.slice(3)));
}

/**
 * Exact nanoseconds since the epoch of a valid, explicitly offset ISO instant, or undefined.
 * Unlike a millisecond clock tick, it keeps two sub-millisecond instants distinct.
 */
export function instantNanoseconds(value: unknown): bigint | undefined {
  const tick = instantClockTick(value);
  if (typeof value !== "string" || !Number.isFinite(tick)) return undefined;
  const fraction = /\.(\d{1,9})(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] ?? "";
  const below = BigInt(fraction.slice(3).padEnd(6, "0"));
  // The clock tick rounds a sub-millisecond remainder up; take that rounding back.
  return (BigInt(tick) - (below > 0n ? 1n : 0n)) * 1_000_000n + below;
}

/** A duration in whole nanoseconds, rounded down, by its decimal digits and not by a product. */
export function secondsToNanoseconds(seconds: number): bigint {
  const [digits = "", exponent] = seconds.toExponential().split("e");
  const [whole = "", fraction = ""] = digits.split(".");
  const shift = Number(exponent) + 9 - fraction.length;
  const value = BigInt(whole + fraction);
  return shift < 0 ? value / 10n ** BigInt(-shift) : value * 10n ** BigInt(shift);
}

/** Whether instant `a` is strictly before instant `b`; false unless both are valid. */
export function instantBefore(a: unknown, b: unknown): boolean {
  const x = a === undefined ? undefined : instantNanoseconds(a);
  const y = b === undefined ? undefined : instantNanoseconds(b);
  return x !== undefined && y !== undefined && x < y;
}

/** Whether instant `a` is at or before instant `b`; false unless both are valid. */
export function instantAtOrBefore(a: unknown, b: unknown): boolean {
  return instantBefore(a, b) || (a !== undefined && b !== undefined && sameInstant(a, b));
}

function sameInstant(a: unknown, b: unknown): boolean {
  const x = instantNanoseconds(a);
  return x !== undefined && x === instantNanoseconds(b);
}

export function isIsoInstant(value: unknown): boolean {
  return Number.isFinite(instantClockTick(value));
}

export const iso = z.string().max(64).refine(isIsoInstant, "expected ISO-8601 instant");

const ISO_DATE =
  "(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))";
const ISO_TIME = "(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?";
const ISO_OFFSET = "([+-](?:[01]\\d|2[0-3]):[0-5]\\d)";

/**
 * `z.iso.datetime()` with the grammar zod 4.4 used: seconds are optional, so a
 * minute-precision instant such as `2026-11-13T10:00Z` parses. zod 4.6 requires
 * seconds whenever the time carries `Z` or an offset (RFC 3339), but the reference
 * accepts minute precision everywhere (see `iso` and `instantClockTick`), and signed
 * approvals, receipts and stored state already carry such instants. The pattern is
 * zod 4.4's own, so the exported JSON Schemas keep the same `pattern`.
 */
export function isoDateTime(options: { offset?: boolean } = {}) {
  const zone = options.offset ? `Z|${ISO_OFFSET}` : "Z";
  const pattern = new RegExp(`^${ISO_DATE}T(?:${ISO_TIME}(?:${zone}))$`);
  // zod's public params omit `pattern`, but $ZodISODateTime keeps a supplied one.
  return z.iso.datetime({ ...options, pattern } as z.core.$ZodISODateTimeParams);
}

export const id = z
  .string()
  .min(3)
  .max(MAX_ID)
  .regex(/^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]+$/i, "expected an absolute IRI/URN");
const jsonObject = z.record(z.string(), z.unknown());
const reason = z.enum(REASON_CODES as unknown as [ReasonCode, ...ReasonCode[]]);
const operationRef = z.strictObject({ id, version: z.string().min(1).max(32) });
const detail = z.string().max(1024).optional();
export const acceptedConfigurations = z.array(id).max(64).optional();

const basis = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("agreement"), agreement: id }),
  z.strictObject({ kind: z.literal("public") }),
  z.strictObject({ kind: z.literal("represented") }),
  z.strictObject({ kind: z.literal("grant"), grant: id }),
  z.strictObject({ kind: z.literal("invocation"), invocation: id }),
]);

const bodies = {
  describe: z.strictObject({ want: z.array(z.string().max(128)).max(16).optional() }),
  description: z.strictObject({ description: jsonObject }),
  propose: z.strictObject({
    operation: operationRef,
    terms: jsonObject,
    termsDigest: z.string().max(128),
    round: z.number().int().min(1).max(64),
    counters: id.optional(),
  }),
  accept: z.strictObject({
    proposal: id,
    termsDigest: z.string().max(128),
    selection: jsonObject.optional(),
    agreement: id,
  }),
  // CM-7: an offeror withdraws its own open offer by naming the offer's terms digest.
  refuse: z.strictObject({
    ref: id,
    reason,
    detail,
    accepted: acceptedConfigurations,
    termsDigest: z.string().max(128).optional(),
  }),
  // CORE-M-8: a challenge says what would satisfy it.
  challenge: z.strictObject({
    ref: id,
    reason,
    detail,
    needs: z.union([
      z.strictObject({ claim: z.string().min(1).max(4096), id, nonce: id, expiresAt: iso }),
      z.strictObject({
        approval: id,
        label: z.string().min(1).max(256),
        id,
        nonce: id,
        expiresAt: iso,
      }),
    ]),
  }),
  invoke: z.strictObject({
    challenge: z.strictObject({ id, nonce: id }).optional(),
    operation: operationRef,
    input: jsonObject,
    basis,
    purpose: id.optional(),
  }),
  deliver: z.strictObject({ ref: id, basis, operation: operationRef, output: jsonObject }),
  receipt: z.strictObject({
    ref: id,
    activity: id,
    outcome: z.enum(["completed", "not-executed", "uncertain"]),
    observed: jsonObject.optional(),
    final: z.boolean().optional(),
  }),
  unsupported: z.strictObject({ ref: id, reason, detail, accepted: acceptedConfigurations }),
  indeterminate: z.strictObject({ ref: id, reason, detail, accepted: acceptedConfigurations }),
} satisfies Record<MessageKind, z.ZodType>;

const evidenceFields = z.strictObject({
  role: z.enum([
    "representation",
    "approval",
    "credential",
    "grant",
    "membership",
    "authorisation",
  ]),
  format: z.string().min(1).max(64),
  value: z
    .string()
    .min(1)
    .max(2 * 1024 * 1024),
});

function evidenceSchema(holderTerms: boolean) {
  return (holderTerms ? evidenceFields.extend({ terms: jsonObject.optional() }) : evidenceFields)
    .refine(
      (item) =>
        !("terms" in item) ||
        (item.role === "credential" &&
          ["jws-compact", "derivation+jws", "selective-disclosure+jws"].includes(item.format)),
      "Holder terms require a signed statement",
    )
    .refine(
      (item) =>
        item.value.length <= 16 * 1024 ||
        (item.role === "credential" && item.format === "derivation+jws"),
      "large evidence requires the explicit derivation format",
    );
}

const envelope = z.strictObject({
  profile: id,
  configuration: id,
  id,
  conversation: id,
  kind: z.enum(MESSAGE_KINDS as unknown as [MessageKind, ...MessageKind[]]),
  from: z.strictObject({
    actor: id.optional(),
    onBehalfOf: id.optional(),
    operator: id.optional(),
  }),
  to: z.strictObject({ actor: id, party: id.optional() }).optional(),
  createdAt: iso,
  expiresAt: iso,
  inReplyTo: id.optional(),
  body: jsonObject,
  authorship: z.strictObject({ method: z.literal("model-output"), onBehalfOf: id }).optional(),
  evidence: z.array(evidenceSchema(true)).max(64).optional(),
  content: z
    .array(
      z.strictObject({
        id,
        mediaType: z.string().min(1).max(128),
        digest: z.string().max(128),
        bytes: z.union([
          z.string().max(32768),
          z.array(z.number().int().min(0).max(255)).max(32768),
        ]),
      }),
    )
    .max(16)
    .optional(),
});

export type SchemaResult =
  | { readonly ok: true; readonly message: AnyMessage }
  | { readonly ok: false; readonly reason: ReasonCode; readonly detail: string };

/** Validate a decoded payload as a {@link AnyMessage}. */
const legacyEnvelope = envelope.extend({
  evidence: z.array(evidenceSchema(false)).max(64).optional(),
});

export function validateMessage(value: unknown, holderTerms = true): SchemaResult {
  const outer = (holderTerms ? envelope : legacyEnvelope).safeParse(value);
  if (!outer.success) {
    const unknownKey = outer.error.issues.some((i) => i.code === "unrecognized_keys");
    return {
      ok: false,
      reason: unknownKey ? "unsupported-term" : "malformed",
      detail: summarise(outer.error),
    };
  }
  const kind = outer.data.kind;
  const inner = bodies[kind].safeParse(outer.data.body);
  if (!inner.success) {
    const unknownKey = inner.error.issues.some((i) => i.code === "unrecognized_keys");
    return {
      ok: false,
      reason: unknownKey ? "unsupported-term" : "malformed",
      detail: `${kind} body: ${summarise(inner.error)}`,
    };
  }
  return { ok: true, message: { ...outer.data, body: inner.data } as unknown as AnyMessage };
}

function summarise(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ")
    .slice(0, 512);
}
