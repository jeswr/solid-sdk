// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-34b)
/**
 * Resource bounds for untrusted input and workflow execution (R15).
 *
 * Every inbound envelope, every embedded evidence item and every workflow loop in the
 * pilot runtime is bounded by these values. They are deliberately conservative; a
 * deployment may tighten them but the runtime refuses to run with a bound of zero or
 * an unbounded (non-finite) value.
 */

export interface PilotLimits {
  /** Max bytes of one wire message (compact JWS or unsigned JSON). */
  readonly maxEnvelopeBytes: number;
  /** Max JSON nesting depth of a decoded payload. */
  readonly maxJsonDepth: number;
  /** Max total JSON values (objects + arrays + scalars) in a decoded payload. */
  readonly maxJsonNodes: number;
  /** Max length of any single JSON string. */
  readonly maxStringLength: number;
  /** Max length of any JSON array. */
  readonly maxArrayLength: number;
  /** Max evidence items attached to one message. */
  readonly maxEvidenceItems: number;
  /** Accepted clock skew between peers. */
  readonly maxClockSkewMs: number;
  /** Accepted future skew on signed principal instructions. */
  readonly principalInstructionClockSkewMs: number;
  /** Max lifetime (expiresAt - createdAt) of one message. */
  readonly maxMessageLifetimeMs: number;
  /** Max messages (in + out) recorded in one conversation. */
  readonly maxMessagesPerConversation: number;
  /** Max proposal/counter-proposal rounds in one conversation. */
  readonly maxProposalRounds: number;
  /** Max non-terminal conversations held at once. */
  readonly maxOpenConversations: number;
  /** A non-terminal conversation older than this expires. */
  readonly conversationTtlMs: number;
  /** Max remembered message ids (the replay set); new input is refused when full. */
  readonly maxSeenMessages: number;
  /** Max outbound messages produced for one inbound message. */
  readonly maxOutboundPerStep: number;
  /** Max delivery steps a workflow driver may run before it stops. */
  readonly maxWorkflowSteps: number;
  /** Inbound attempts per verified key in a sliding window. */
  readonly maxMessagesPerSenderWindow: number;
  readonly senderWindowMs: number;
  /** Outbound actions per task in a sliding window. */
  readonly maxActionsPerTaskWindow: number;
  readonly actionWindowMs: number;
  /** Total core proposals per task, including proposals the gate refuses. */
  readonly maxStepsPerTask: number;
}

export const DEFAULT_LIMITS: PilotLimits = Object.freeze({
  maxEnvelopeBytes: 64 * 1024,
  maxJsonDepth: 16,
  maxJsonNodes: 5000,
  maxStringLength: 16 * 1024,
  maxArrayLength: 512,
  maxEvidenceItems: 16,
  maxClockSkewMs: 5 * 60_000,
  principalInstructionClockSkewMs: 60_000,
  maxMessageLifetimeMs: 24 * 3_600_000,
  maxMessagesPerConversation: 32,
  maxProposalRounds: 3,
  maxOpenConversations: 256,
  conversationTtlMs: 7 * 24 * 3_600_000,
  maxSeenMessages: 10_000,
  maxOutboundPerStep: 6,
  maxWorkflowSteps: 200,
  maxMessagesPerSenderWindow: 64,
  senderWindowMs: 60_000,
  maxActionsPerTaskWindow: 64,
  actionWindowMs: 60_000,
  maxStepsPerTask: 128,
});

/** Maximum concurrent buckets for verified keys outside the pinned trust store. */
export const MAX_SENDER_BUCKETS = 256;
export const MAX_UNATTRIBUTED_MESSAGES = 8;
export const MAX_DUPLICATE_MESSAGES = 4;

/** Drop entries at or before the sliding window boundary. */
export function withinWindow(times: readonly number[], now: number, windowMs: number): number[] {
  return times.filter((time) => time > now - windowMs);
}

// AUTHORED-BY Codex GPT-6
/** Public range proofs and encrypted per-party packets have linear roster overhead. */
export const JOINT_ATTESTATION_MAX_BYTES = 3072;

export function jointLimits(
  kind: "open" | "contribute" | "partial" | "outcome",
  rosterLength: number,
): PilotLimits {
  if (!Number.isInteger(rosterLength) || rosterLength < 1 || rosterLength > 1024)
    throw new BoundsError("array-too-long", "joint roster must contain 1 to 1024 parties");
  const contribution = 32 * 1024 + rosterLength * 2048 + JOINT_ATTESTATION_MAX_BYTES;
  const maxEnvelopeBytes =
    kind === "partial"
      ? 4096
      : kind === "contribute"
        ? contribution
        : kind === "open"
          ? 4096 + rosterLength * 1024
          : 32 * 1024 + rosterLength * contribution;
  return resolveLimits({
    maxEnvelopeBytes,
    maxStringLength: 24 * 1024,
    maxJsonDepth: 32,
    maxJsonNodes: 5000 + rosterLength * rosterLength * 100,
    maxArrayLength: Math.max(512, rosterLength),
  });
}

/** Merge overrides and refuse invalid bounds (fail closed). Zero clock skew is valid. */
export function resolveLimits(overrides: Partial<PilotLimits> = {}): PilotLimits {
  const merged = { ...DEFAULT_LIMITS, ...overrides };
  for (const [name, value] of Object.entries(merged)) {
    if (name === "maxClockSkewMs" && value === 0) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new RangeError(`limit ${name} must be a positive finite number`);
    }
  }
  for (const name of [
    "maxSeenMessages",
    "principalInstructionClockSkewMs",
    "maxMessagesPerSenderWindow",
    "senderWindowMs",
    "maxActionsPerTaskWindow",
    "actionWindowMs",
    "maxStepsPerTask",
  ] as const) {
    if (!Number.isSafeInteger(merged[name]))
      throw new RangeError(`limit ${name} must be a positive safe integer`);
  }
  return Object.freeze(merged);
}

/** A bounded-input violation. `code` is stable and appears in rejection records. */
export class BoundsError extends Error {
  constructor(
    readonly code:
      | "too-large"
      | "too-deep"
      | "too-many-nodes"
      | "string-too-long"
      | "array-too-long"
      | "duplicate-key"
      | "not-json",
    message: string,
  ) {
    super(message);
    this.name = "BoundsError";
  }
}

// Parsing foreign bytes belongs to the wire boundary. Kept as a public compatibility export.
export { parseBoundedJson } from "../wire/bounded-json.js";

/** Check node count, string length and array length of an already-parsed JSON value. */
export function assertJsonBounds(value: unknown, limits: PilotLimits = DEFAULT_LIMITS): void {
  let nodes = 0;
  const stack: Array<{ v: unknown; d: number }> = [{ v: value, d: 1 }];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) break;
    const { v, d } = next;
    nodes++;
    if (nodes > limits.maxJsonNodes) {
      throw new BoundsError("too-many-nodes", `JSON exceeds ${limits.maxJsonNodes} values`);
    }
    if (d > limits.maxJsonDepth) {
      throw new BoundsError("too-deep", `JSON nesting exceeds ${limits.maxJsonDepth}`);
    }
    if (typeof v === "string") {
      if (v.length > limits.maxStringLength) {
        throw new BoundsError("string-too-long", `string exceeds ${limits.maxStringLength}`);
      }
    } else if (Array.isArray(v)) {
      if (v.length > limits.maxArrayLength) {
        throw new BoundsError("array-too-long", `array exceeds ${limits.maxArrayLength}`);
      }
      for (const item of v) stack.push({ v: item, d: d + 1 });
    } else if (v !== null && typeof v === "object") {
      for (const [key, item] of Object.entries(v)) {
        if (key.length > limits.maxStringLength) {
          throw new BoundsError("string-too-long", "object key too long");
        }
        stack.push({ v: item, d: d + 1 });
      }
    }
  }
}
