// AUTHORED-BY Codex GPT-6
/** Decode only at the wire boundary. Projection is NOT signature verification. */

import { DEFAULT_LIMITS, parseBoundedJson } from "../core/limits.js";
import type { EvidenceItem, JsonObject } from "../core/types.js";
import { Buffer } from "../platform/index.js";
import { assertUniqueKeys } from "./document.js";

export class InvalidEvidenceJws extends TypeError {}

export function inspectEvidenceJws(
  jws: string,
  format?: string,
): { header: JsonObject; payload: JsonObject } {
  const limits =
    format === "derivation+jws"
      ? { ...DEFAULT_LIMITS, maxEnvelopeBytes: 2 * 1024 * 1024, maxStringLength: 1024 * 1024 }
      : DEFAULT_LIMITS;
  if (Buffer.byteLength(jws) > limits.maxEnvelopeBytes)
    throw new InvalidEvidenceJws("Evidence JWS too large");
  const parts = jws.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part)))
    throw new InvalidEvidenceJws("Expected compact JWS evidence");
  const read = (part: string): JsonObject => {
    const bytes = Buffer.from(part, "base64url");
    if (bytes.toString("base64url") !== part)
      throw new InvalidEvidenceJws("Noncanonical base64url evidence");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new InvalidEvidenceJws(error.message, { cause: error });
    }
    assertUniqueKeys(text);
    const value = parseBoundedJson(text, limits);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new InvalidEvidenceJws("Expected JWS object");
    return value as JsonObject;
  };
  return { header: read(parts[0]!), payload: read(parts[1]!) };
}

/** The legacy selective/chain bindings contain signed credentials inside an unsigned envelope. */
export function inspectEvidenceEnvelope(
  value: string,
  format: string,
  options: { allowEmpty?: boolean } = {},
): {
  payload: import("../core/types.js").JsonObject | import("../core/types.js").Json[];
  credentials: readonly string[];
} {
  if (
    ![
      "origin-hosted",
      "selective-disclosure+jws",
      "mandate-chain+jws",
      "awp-action-intent/0.1",
    ].includes(format)
  )
    throw new TypeError("Unsupported evidence envelope");
  assertUniqueKeys(value);
  const payload = parseBoundedJson(value);
  if (!payload || typeof payload !== "object") throw new TypeError("Expected evidence envelope");
  const credentials: string[] = [];
  function walk(item: unknown): void {
    if (typeof item === "string" && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(item)) {
      inspectEvidenceJws(item);
      credentials.push(item);
    } else if (Array.isArray(item)) for (const child of item) walk(child);
    else if (item && typeof item === "object") for (const child of Object.values(item)) walk(child);
  }
  if (format === "selective-disclosure+jws") {
    const credential = (payload as Record<string, unknown>).credential;
    if (typeof credential !== "string") throw new TypeError("Missing selective issuer credential");
    inspectEvidenceJws(credential);
    credentials.push(credential);
  } else if (format === "origin-hosted") {
    const anchor = (payload as Record<string, unknown>).anchor;
    if (typeof anchor !== "string") throw new TypeError("Missing source-address register answer");
    inspectEvidenceJws(anchor);
    credentials.push(anchor);
  } else walk(payload);
  if (!credentials.length && format !== "awp-action-intent/0.1" && !options.allowEmpty)
    throw new TypeError("Envelope contains no signed credential");
  return { payload: payload as JsonObject | import("../core/types.js").Json[], credentials };
}

/** Whether a text begins as the encoding of a JSON object, as the header of a signed one does. */
function beginsObject(part: string): boolean {
  const start = Buffer.from(part.slice(0, 96), "base64url").toString("latin1");
  return (
    /^(\xef\xbb\xbf)?\s*\{\s*["}]/.test(start) ||
    // So much white space that the rest decides.
    (start.length === 72 && /^(\xef\xbb\xbf)?\s*\{?\s*$/.test(start))
  );
}

/**
 * Every signed object in compact form that occurs in a JSON text: also inside a longer string, a
 * name, or a string that holds JSON itself. The caller reads each one, and one that cannot be read
 * is still there. Text such as `1.2.3` has no header, so it is none.
 */
export function signedObjectsIn(json: string): readonly string[] {
  const found = new Set<string>();
  const search = (text: string) => {
    for (const [run] of text.matchAll(/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2,}/g)) {
      const parts = run.split(".");
      for (const [index, part] of parts.slice(0, -2).entries()) {
        // Other text can stand right before the header.
        for (let from = 0; from < part.length; from++)
          if (beginsObject(part.slice(from, from + 96))) {
            found.add([part.slice(from), parts[index + 1], parts[index + 2]].join("."));
            break;
          }
      }
    }
  };
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      search(value);
      if (!/^\s*[[{"]/.test(value)) return;
      let inner: unknown;
      try {
        inner = parseBoundedJson(value);
      } catch {
        return;
      }
      walk(inner);
    } else if (Array.isArray(value)) for (const child of value) walk(child);
    else if (value && typeof value === "object")
      for (const [name, child] of Object.entries(value)) {
        search(name);
        walk(child);
      }
  };
  walk(parseBoundedJson(json));
  return [...found];
}

/** Signed objects that show who acts for whom, or who allowed what, and that state no claim. */
const PAPER_TYPES: ReadonlySet<unknown> = new Set([
  "awp-mandate+jws",
  "awp-mandate-link+jws",
  "awp-organization-mandate+jws",
  "awp-mandate-status+jws",
  "awp-representation+jws",
  "awp-approval+jws",
  "awp-organisation-approval+jws",
  "awp-principal-instruction+jws",
  "awp-agreement-credential+jws",
  "awp-agreement-status+jws",
  "awp-agent-registration+jws",
  "awp-subject-query-consent+jws",
  "awp-subject-query-grant+jws",
  "awp-query-grant+jws",
  "awp-resource-grant+jws",
  "awp-access-pointer+jws",
  "awp-grant-consent+jws",
  "awp-grant-status+jws",
  "awp-record-proof-grant+jws",
  "awp-status-list+jws",
  "awp-index-receipt+jws",
  "entity-statement+jwt",
  "at+jwt",
]);

/** Whether this signed object is one of the protocol papers. */
export const isPaperJws = (jws: string): boolean =>
  PAPER_TYPES.has(inspectEvidenceJws(jws).header.typ);

/**
 * Whether an item that supports an action holds protocol papers only. The type of each signed
 * object decides, never the role that the sender gave the item: a signed claim is a statement
 * in every role. An item that cannot be read, or that holds no signed object, is no paper.
 */
export function isProtocolPaper({ role, format, value }: EvidenceItem): boolean {
  if (role === "credential") return false;
  try {
    const signed = /^\s*[[{]/.test(value)
      ? inspectEvidenceEnvelope(value, format).credentials
      : [value];
    return signed.length > 0 && signed.every(isPaperJws);
  } catch {
    return false;
  }
}
