// AUTHORED-BY Claude Sonnet 5.5
import { wacAllowOf } from "@jeswr/storage-client";

/** What a `WAC-Allow` header says about the signed-in agent. */
export type WacUserAllow =
  | { state: "absent" }
  /** `user` is present but cannot speak for the signed-in agent (the anonymous view). */
  | { state: "unknown" }
  | { state: "known"; read: boolean; write: boolean; append: boolean; control: boolean };

/**
 * Classify a `WAC-Allow` header with the shared storage-client rule: `known` only for a proven
 * identified requester, `unknown` when a `user` group is present but may describe an anonymous
 * request (CSS: `user="read",public="read"` even to the owner), `absent` otherwise (no header,
 * no `user` group, malformed). Callers must not treat `unknown` as a denial.
 */
export function wacUserAllow(header: string | null): WacUserAllow {
  const allow = wacAllowOf(header);
  if (allow) return { state: "known", ...allow };
  return {
    state: header !== null && /(?:^|,)\s*user\s*=\s*"/i.test(header) ? "unknown" : "absent",
  };
}
