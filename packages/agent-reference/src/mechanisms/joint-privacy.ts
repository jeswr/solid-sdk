// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
/** Logging projection only. Never use this display projection for verification. */
import { digestOf } from "../core/canonical.js";
import type { JsonObject } from "../core/types.js";
import type { GateContext } from "../gates/common.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { jointPolicy } from "./joint-attestation.js";

type JointLogPolicy = Pick<GateContext, "acceptedJoint" | "fixedJointSessions">;

/**
 * A result without the required completeness, or of a session this party has not fixed, stays
 * private even without a wire partial flag.
 */
function incompleteJointResult(value: Record<string, unknown>, gate: JointLogPolicy): boolean {
  const derivation = value.derivation as JsonObject | undefined;
  if (derivation?.assurance !== "joint") return false;
  const joint = derivation.joint as JsonObject | undefined;
  const sessionId = (joint?.session as JsonObject | undefined)?.sessionId;
  const fixed = typeof sessionId === "string" ? gate.fixedJointSessions?.[sessionId] : undefined;
  const policy = fixed && jointPolicy(gate, fixed);
  // The view is taken before any check, so a result of a session or policy this party does not
  // hold cannot be shown to be complete.
  if (!policy) return true;
  const required = policy.completeness;
  if (!required) return false;
  const { completeness, inputs } = derivation;
  return (
    !Array.isArray(inputs) ||
    inputs.length === 0 ||
    !Array.isArray(completeness) ||
    completeness.length !== inputs.length ||
    inputs.some(
      (input) =>
        !completeness.some(
          (ref) =>
            (ref as JsonObject | null)?.issuer === (input as JsonObject | null)?.issuer &&
            (ref as JsonObject | null)?.claimType === required,
        ),
    )
  );
}

function containsPrivate(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(containsPrivate);
  return Object.entries(value).some(
    ([key, child]) =>
      [
        "partial",
        "shares",
        "audit_opening",
        "auditOpening",
        "localPartial",
        "signing_secret",
        "encryption_secret",
      ].includes(key) || containsPrivate(child),
  );
}
export function jointLogView<T>(value: T, gate?: JointLogPolicy): T {
  if (typeof value === "string") {
    const parts = value.split(".");
    if (parts.length === 3) {
      try {
        const decoded = decodeCompactPayload(value);
        // Nested evidence can itself be a JWS.
        if (
          containsPrivate(decoded) ||
          JSON.stringify(jointLogView(decoded, gate)) !== JSON.stringify(decoded)
        )
          return `[private joint message ${digestOf(value)}]` as T;
      } catch {
        /* ordinary text */
      }
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => jointLogView(item, gate)) as T;
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  if (
    "partial" in obj ||
    "shares" in obj ||
    "audit_opening" in obj ||
    "auditOpening" in obj ||
    "localPartial" in obj ||
    "signing_secret" in obj ||
    "encryption_secret" in obj ||
    (gate && incompleteJointResult(obj, gate))
  )
    return {
      privateJointMessage: true,
      ...(obj.sessionId ? { sessionId: obj.sessionId } : {}),
      digest: digestOf(value),
    } as T;
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, jointLogView(v, gate)])) as T;
}
