// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * Shared-context tools (decisions/0004, use case 3). The shared context is one owner-authored
 * Markdown document in the pod that every conversation can start from: how the owner works,
 * their accounts and standing preferences. Discovery is private-index-first with a fixed fallback;
 * no model-supplied URL ever reaches the pod.
 */
import {
  CARD_REDACTION as MEMORY_CARD_REDACTION,
  findCardNumbers as memoryFindCardNumbers,
  redactCardNumbers as memoryRedactCardNumbers,
  removePrivateCopy,
} from "@jeswr/pkg-memory";
import { z } from "zod";
import { SHARED_CONTEXT_PATH } from "./agent-layout.js";
import { requirePodScopedUrl } from "./auth.js";
import { MAX_CONTENT_BYTES } from "./content.js";
import {
  advertisesAcp,
  confirmAcpPrivate,
  confirmContextWac,
  protectContextResource,
  verifyContextAcl,
} from "./context-access.js";
import {
  ContextDiscoveryError,
  type ContextDiscoveryReason,
  contextTypeIndex,
} from "./context-discovery.js";
import { strongWriteEtag } from "./generic-mutation.js";
import { status } from "./memory-context.js";
import { podStep, withPodReadLimits, withPodWriteLimits } from "./pod-operation.js";
import type { PodPort, PodReadResult } from "./pod-port.js";
import { defineTool, type PodTool, READ_HINTS, toolText } from "./tool.js";

export { SHARED_CONTEXT_PATH } from "./agent-layout.js";

/** Media types accepted as the shared-context document. */
const CONTEXT_MEDIA_TYPES = new Set(["text/markdown", "text/plain"]);

/** Absolute URL of the shared-context document under `root`. */
export function sharedContextUrl(root: string): string {
  return requirePodScopedUrl({ podRoot: root }, new URL(SHARED_CONTEXT_PATH, root).href);
}

/** The result of reading the shared-context document. */
export type SharedContextResult =
  | {
      status: "ok";
      url: string;
      contentType: string;
      etag?: string;
      text: string;
      /** How many card-number-like digit runs were replaced with {@link CARD_REDACTION}. */
      redactedCardNumbers: number;
      /** True only when the WAC ACL or ACP rules in force were proven owner-only for mutations. */
      aclVerified: boolean;
    }
  | { status: "not_found"; url: string; setup: string }
  | { status: "error"; reason: ContextDiscoveryReason }
  | { status: "untrusted"; url: string; reason: "public_write" | "acl_unverifiable" };

/** Absent: a structured 404/410, or the fetch adapter's exact "failed to read <url>: HTTP 404". */
function isNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const status = (error as { status?: unknown }).status;
  if (status === 404 || status === 410) return true;
  return error instanceof Error && /^failed to read \S+: HTTP (?:404|410)\b/.test(error.message);
}

// Retain the original module exports for existing callers.
export const CARD_REDACTION = MEMORY_CARD_REDACTION;
export const findCardNumbers: (text: string) => Array<[number, number]> = memoryFindCardNumbers;
export const redactCardNumbers: (text: string, marker?: string) => { text: string; count: number } =
  memoryRedactCardNumbers;

/** Read the shared-context document; a missing document is a result, not an error. */
export async function readSharedContext(pod: PodPort): Promise<SharedContextResult> {
  let discoveryComplete = false;
  return withPodReadLimits<SharedContextResult>(async () => {
    let url = sharedContextUrl(pod.root);
    let registered = false;
    try {
      if (pod.webId) {
        const instance = await contextTypeIndex(pod).discover();
        if (instance) {
          url = instance;
          registered = true;
        }
      }
    } catch (error) {
      return {
        status: "error" as const,
        reason:
          error instanceof ContextDiscoveryError
            ? error.reason
            : ("type_index_unreadable" as const),
      };
    }
    discoveryComplete = true;
    let raw: PodReadResult;
    try {
      // Refuse redirects at the transport; never read an alias or redirect target.
      raw = await pod.read(url, { redirect: "error" });
    } catch (error) {
      if (isNotFound(error))
        return {
          status: "not_found" as const,
          url,
          setup: `No shared context yet. The owner can create ${url} as Markdown with owner-only access.`,
        };
      throw error;
    }
    // Portable ports report aliases through url; text and ETag must describe this exact document.
    if (raw.url !== undefined && raw.url !== url) throw new Error("redirect refused");
    if (raw.isContainer) {
      if (registered) return { status: "error", reason: "registration_container" };
      throw new Error("redirect refused");
    }
    if (raw.body.byteLength > MAX_CONTENT_BYTES)
      throw new Error("Resource exceeds the bounded read limit.");
    const contentType = (raw.contentType.split(";").shift() ?? "").trim().toLowerCase();
    if (!CONTEXT_MEDIA_TYPES.has(contentType)) throw new Error("unreadable");
    let aclVerified: boolean;
    try {
      aclVerified = await verifyContextAcl(pod, url, raw);
    } catch (error) {
      return {
        status: "untrusted" as const,
        url,
        reason:
          error instanceof Error && error.message === "public_write"
            ? ("public_write" as const)
            : ("acl_unverifiable" as const),
      };
    }
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(raw.body);
    // Card data belongs in the knowledge graph's mandate path, never in shared context.
    const { text, count } = redactCardNumbers(decoded);
    return {
      status: "ok" as const,
      url,
      contentType,
      ...(raw.etag ? { etag: raw.etag } : {}),
      text,
      redactedCardNumbers: count,
      aclVerified,
    };
  }).catch((error): SharedContextResult => {
    if (!discoveryComplete) return { status: "error", reason: "type_index_unreadable" };
    throw error;
  });
}

/** Build the shared-context tools. Models have read-only access. */
export function createContextToolRegistry(pod: PodPort): readonly PodTool[] {
  return [
    defineTool(
      {
        name: "context_read",
        aliases: [],
        title: "Read the owner's shared context",
        readOnly: true,
        annotations: READ_HINTS,
        description:
          "Read the owner's shared context: their Markdown working preferences and accounts. Call at the start of a conversation. Discovers one SharedContext instance in the owner's private Type Index, otherwise uses the conventional path. Returns {status:'ok',url,contentType,etag?,text,redactedCardNumbers,aclVerified}, {status:'not_found',url,setup}, {status:'error',reason} for unsafe discovery, or {status:'untrusted',url,reason} with no text for unsafe/unverifiable ACL evidence. aclVerified:true proves only the owner may write, append or control; false means the backend exposes no ACL capability. Card-like Unicode digit runs are redacted.",
        inputSchema: z.object({}).strict(),
        async handler() {
          return toolText(JSON.stringify(await readSharedContext(pod)));
        },
      },
      true,
    ),
  ];
}

/** Owner-facing setup outcome; no model tool can invoke setup. */
export type SharedContextSetupResult =
  | { status: "created" | "already_exists"; url: string; registered: boolean }
  | {
      status: "error";
      reason: ContextDiscoveryReason | "foreign_registration" | "setup_failed";
      setup?: string;
    };

/** A conditional write can race with changes to a separate access document. Track
 * unconfirmed writes outside the transport deadline so a timeout is reported too. */
class ContextWrites {
  private pending?: { url: string; created: boolean; sent: boolean; etag?: string };

  constructor(private readonly pod: PodPort) {}

  private async check(url: string, acp = true) {
    const raw = await this.pod.read(url, { redirect: "error" });
    if (raw.isContainer || (raw.url && raw.url !== url)) throw new Error("acl_unverifiable");
    if (acp) await confirmAcpPrivate(this.pod, url, raw.wacAllow);
    else await confirmContextWac(this.pod, url, false, undefined, raw);
    return raw;
  }

  private async fill(
    url: string,
    body: Uint8Array,
    type: string,
    ifMatch: string | undefined,
    created: boolean,
  ) {
    const reservation = this.pending;
    this.pending = { url, created, sent: true };
    let result: { etag?: string };
    try {
      result = await this.pod.write(url, body, type, ifMatch ? { ifMatch } : { ifNoneMatch: "*" });
    } catch (error) {
      const code = status(error);
      if (code !== 412) {
        // The server explicitly refused the body. Only our empty reservation
        // may need cleanup. A timeout or lost reply remains unconfirmed.
        if (code && [400, 401, 403, 404, 405, 409, 413, 415, 422, 429].includes(code))
          this.pending = reservation;
        throw error;
      }
      this.pending = undefined;
      // Losing a reservation is not an idempotent replay of a create.
      if (created && ifMatch) throw new Error("Context reservation changed");
      throw error;
    }
    this.pending.etag = result.etag;
    // WAC creates directly. ACP fills or updates an exact existing version.
    const saved = await this.check(url, ifMatch !== undefined);
    this.pending = undefined;
    if (type === "text/markdown" && !Buffer.from(body).equals(saved.body))
      throw new Error("Context changed during setup");
    return result;
  }

  async create(
    url: string,
    body: Uint8Array,
    type: string,
    container: boolean,
  ): Promise<{ etag?: string; verified?: boolean }> {
    const acp = await protectContextResource(this.pod, url, container);
    if (!acp) {
      if (container) return this.pod.write(url, body, type, { ifNoneMatch: "*" });
      return { ...(await this.fill(url, body, type, undefined, true)), verified: true };
    }
    // Inheritance for a future child does not prove the permissions the server
    // gives the actual file. Reserve it without any owner data first.
    let made: { etag?: string };
    try {
      made = await this.pod.write(url, new Uint8Array(), type, { ifNoneMatch: "*" });
    } catch (error) {
      if (status(error) === 412) await confirmAcpPrivate(this.pod, url);
      throw error;
    }
    if (container || body.byteLength === 0) {
      await confirmAcpPrivate(this.pod, url);
      return made;
    }
    this.pending = { url, created: true, sent: false, etag: made.etag };
    const empty = await this.check(url);
    if (
      empty.body.byteLength ||
      !empty.etag ||
      !strongWriteEtag(empty.etag) ||
      (made.etag !== undefined && made.etag !== empty.etag)
    )
      throw new Error("Context reservation changed");
    return { ...(await this.fill(url, body, type, empty.etag, true)), verified: true };
  }

  async replacePointer(url: string, body: Uint8Array, ifMatch: string) {
    const metadata = await this.pod.head?.(url);
    if (!metadata || metadata.aclError || metadata.exists === false)
      throw new ContextDiscoveryError("pointer_acl_untrusted");
    if (!advertisesAcp(metadata)) return this.pod.write(url, body, "text/turtle", { ifMatch });
    await confirmAcpPrivate(this.pod, url, metadata.wacAllow);
    return this.fill(url, body, "text/turtle", ifMatch, false);
  }

  async cleanup(): Promise<string | undefined> {
    if (!this.pending) return undefined;
    const { url, created, sent, etag } = this.pending;
    // Never delete an existing pointer, an unversioned write or a concurrent edit.
    const removed =
      created &&
      etag &&
      strongWriteEtag(etag) &&
      (await withPodReadLimits(() => removePrivateCopy(this.pod, url, etag)).then(
        () => true,
        () => false,
      ));
    if (!sent) return undefined;
    return (
      "We couldn’t confirm private access after writing. Others may have read the document. " +
      (removed
        ? "The new copy was removed."
        : "Check the document and its access rules in your pod.")
    );
  }
}

/** Create-only owner setup. Existing document bytes and existing registrations are preserved. */
export async function setupSharedContext(
  pod: PodPort,
  options: { webId: string; initialText?: string },
): Promise<SharedContextSetupResult> {
  let finished = false;
  let writes: ContextWrites | undefined;
  try {
    const owner = new URL(options.webId);
    if (
      !/^https?:$/.test(owner.protocol) ||
      owner.username ||
      owner.password ||
      (pod.webId && pod.webId !== options.webId)
    )
      throw new Error("Invalid context owner");
    // Delegate through current methods and retain their receiver, including class-based ports.
    const port: PodPort = {
      root: pod.root,
      webId: options.webId,
      read: (url, opts) => podStep(() => pod.read(url, opts)),
      list: (url) => podStep(() => pod.list(url)),
      write: (url, body, type, cond) => {
        // An injected port may finish a check after the transport deadline.
        if (finished) throw new Error("Context setup ended");
        return podStep(() => pod.write(url, body, type, cond), true);
      },
      delete: (url, cond) => pod.delete(url, cond),
      head: pod.head
        ? (url) =>
            podStep(() => {
              if (!pod.head) throw new Error("WAC protection unavailable");
              return pod.head(url);
            })
        : undefined,
      audience: (url, owner) =>
        podStep(async () => (await pod.audience?.(url, owner)) ?? "unverifiable"),
    };
    const url = sharedContextUrl(port.root);
    const setup = new ContextWrites(port);
    writes = setup;
    const index = contextTypeIndex(port, setup);
    // Each access check can take a round trip. Bound both the wait for the next
    // answer and the entire setup, including registration of a verified document.
    return await withPodWriteLimits<SharedContextSetupResult>(async () => {
      const registration = await index.discover();
      if (registration && registration !== url)
        return { status: "error", reason: "foreign_registration" };
      const readIfPresent = async (target: string) => {
        try {
          const raw = await port.read(target, { redirect: "error" });
          if (raw.url && raw.url !== target) throw new Error("redirect refused");
          return raw;
        } catch (error) {
          if (status(error) !== 404) throw error;
          return undefined;
        }
      };
      let existing = await readIfPresent(url);
      if (existing?.isContainer) throw new Error("redirect refused");
      const bytes = existing
        ? undefined
        : new TextEncoder().encode(options.initialText ?? "# Shared context\n");
      let verified = false;
      if (bytes) {
        if (bytes.byteLength > MAX_CONTENT_BYTES) throw new Error("Context exceeds bounded limit");
        // Protect ancestors before creation too: some Solid servers create them implicitly.
        for (const path of ["agent/", "agent/context/"]) {
          const target = new URL(path, port.root).href;
          if (await readIfPresent(target)) continue;
          try {
            await setup.create(target, new Uint8Array(), "text/turtle", true);
          } catch (error) {
            if (status(error) !== 412) throw error;
          }
        }
        try {
          const created = await setup.create(url, bytes, "text/markdown", false);
          verified = created.verified === true;
        } catch (error) {
          if (status(error) !== 412) throw error;
          existing = await port.read(url, { redirect: "error" });
        }
      }
      if (!verified) {
        // Never register an existing or raced-in document without verified owner-only writes.
        const saved = existing ?? (await port.read(url, { redirect: "error" }));
        if ((saved.url && saved.url !== url) || saved.isContainer)
          throw new Error("acl_unverifiable");
        if (!(await verifyContextAcl(port, url, saved))) throw new Error("acl_unverifiable");
      }
      if (!registration) await index.register(url);
      return { status: existing ? "already_exists" : "created", url, registered: true };
    });
  } catch (error) {
    finished = true;
    const warning = await writes?.cleanup();
    if (warning) return { status: "error", reason: "setup_failed", setup: warning };
    return {
      status: "error",
      reason: error instanceof ContextDiscoveryError ? error.reason : "setup_failed",
      ...(error instanceof ContextDiscoveryError && error.reason === "pointer_acl_untrusted"
        ? {
            setup:
              "The owner must fix the effective private type index/preferences ACLs to allow only owner mutations, then rerun context-init.",
          }
        : {}),
    };
  } finally {
    finished = true;
  }
}
