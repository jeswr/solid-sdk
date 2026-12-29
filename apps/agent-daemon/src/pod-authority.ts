// AUTHORED-BY Claude Opus 5.6
import type { ApprovalContext, ControlStore } from "@jeswr/agent-executor";
import {
  type Mandate,
  readControlClaims,
  verifyApproval,
  verifyControlStatement,
} from "@jeswr/agent-mandate";
import { createVcMandateVerifier, parseMandateCredential } from "@jeswr/agent-mandate/verify";
import { type RefusedMemories, refusedMemories } from "@jeswr/agent-memory/contract";
import { type ControlStatement, recordFromTurtle } from "@jeswr/agent-model";
import type { PodAuth } from "@jeswr/pod-auth";
import {
  createBitstringStatusResolver,
  createWebIdKeyResolver,
  credentialToRdf,
  digestQuads,
} from "@jeswr/solid-vc";
import { type Entry, type StorageClient, StorageError } from "@jeswr/storage-client";
import type { RememberApprovalStore } from "./remember.js";
import type { PodWorkspace } from "./workspace.js";

const TRIG = "application/trig";
const MAX_DOCUMENT_BYTES = 256 * 1024;
/** More signed documents than this in one folder is refused, never partly read. */
const MAX_DOCUMENTS = 4_000;
const PARALLEL_READS = 6;
/** Listings report whole seconds: a newer document can still change without its time changing. */
const SETTLED_MS = 2_000;

export interface PodAuthorityOptions {
  readonly workspace: PodWorkspace;
  readonly ownerWebId: string;
  readonly agentWebId: string;
  /** Reads WebID profiles; never follows redirects. */
  readonly profileFetch: PodAuth["fetch"];
  readonly now?: () => Date;
}

export interface PodAuthority {
  readonly controls: Pick<ControlStore, "listVerified">;
  readonly approvals: RememberApprovalStore;
  /** The memories the owner has refused or made the agent forget, with each signature checked. */
  readonly refusedMemories: () => Promise<RefusedMemories>;
  readonly mandates: { load(): Promise<Mandate | undefined> };
  /** Resolves the owner's published approval keys, from a profile read for this call only. */
  readonly webIdKeyResolver: ReturnType<typeof createWebIdKeyResolver>;
}

const tooLarge = (error: unknown) =>
  error instanceof StorageError && error.code === "payload-too-large";
const missing = (error: unknown) =>
  error instanceof StorageError && (error.status === 404 || error.status === 410);

/**
 * The owner's signed authority as the suite's Agent app writes it. Every document is checked
 * against the keys in the owner's WebID profile each time it is used; nothing is authority
 * because it could be parsed. A folder or profile that cannot be read throws, and the executor
 * treats that as stopped.
 */
export function createPodAuthority(o: PodAuthorityOptions): PodAuthority {
  const { workspace, ownerWebId } = o;
  const storage: StorageClient = workspace.storage;
  const now = o.now ?? (() => new Date());
  /** Text only, never a verdict: signatures and expiry are checked again on every use. */
  const texts = new Map<string, { modified: number; text: string }>();

  async function readText(url: string, accept: string): Promise<string> {
    const response = await storage.read(url, { accept, maxBytes: MAX_DOCUMENT_BYTES });
    return response.text();
  }
  async function signedDocuments(path: string): Promise<{ id: string; document: string }[]> {
    const container = workspace.url(path);
    const entries: Entry[] = [];
    try {
      for await (const entry of storage.listAll(container, { revalidate: true })) {
        if (entry.kind !== "resource" || !entry.url.startsWith(container)) continue;
        if (!/^[A-Za-z0-9._-]+\.trig$/.test(entry.url.slice(container.length))) continue;
        entries.push(entry);
        if (entries.length > MAX_DOCUMENTS) throw new Error("Too many signed documents");
      }
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
    const current = new Set(entries.map(({ url }) => url));
    for (const url of texts.keys())
      if (url.startsWith(container) && !current.has(url)) texts.delete(url);
    const documents: { id: string; document: string }[] = [];
    for (let i = 0; i < entries.length; i += PARALLEL_READS) {
      const batch = entries.slice(i, i + PARALLEL_READS).map(async ({ url, modified }) => {
        const at = modified?.getTime();
        const known = texts.get(url);
        if (known && known.modified === at) return { id: url, document: known.text };
        const text = await readText(url, TRIG).catch((error: unknown) => {
          // Deleted since the listing: the same as never listed.
          if (missing(error)) return undefined;
          // Too large to be a decision: the Agent app never writes one near this size, and one such
          // file must not close the owner's memory. A stop is different, so that still throws.
          if (path === "approvals/" && tooLarge(error)) return undefined;
          throw error;
        });
        if (text === undefined) return undefined;
        if (at !== undefined && Date.now() - at >= SETTLED_MS)
          texts.set(url, { modified: at, text });
        return { id: url, document: text };
      });
      for (const document of await Promise.all(batch)) if (document) documents.push(document);
    }
    return documents;
  }
  /**
   * A fresh resolver for one check. The library's resolver answers "no such key" both for a key
   * the owner removed and for a profile it could not read; `reachable` tells the two apart.
   */
  function keys() {
    let reachable = true;
    const resolver = createWebIdKeyResolver({
      fetch: async (input, init) => {
        try {
          const response = await o.profileFetch(input, init);
          if (!response.ok) reachable = false;
          return response;
        } catch (error) {
          reachable = false;
          throw error;
        }
      },
    });
    return { resolver, reachable: () => reachable };
  }

  return {
    webIdKeyResolver: {
      resolveKey: (method) => keys().resolver.resolveKey(method),
      isControlledBy: (method, controller) => keys().resolver.isControlledBy(method, controller),
    },
    controls: {
      async listVerified(owner) {
        if (owner !== ownerWebId) throw new Error("Unexpected control owner");
        const { resolver, reachable } = keys();
        const verified: ControlStatement[] = [];
        const unverifiedHalts: number[] = [];
        for (const { id, document } of await signedDocuments("control/")) {
          const result = await verifyControlStatement(document, {
            id,
            ownerWebId,
            webIdKeyResolver: resolver,
            now,
            lapsedLimits: true,
          });
          if (result.valid) {
            verified.push({ ...result.statement, type: "control-statement" });
            continue;
          }
          if (!reachable()) throw new Error("The owner's keys could not be read");
          if (result.reason === "expired") continue;
          // Never act on an unverified statement, but never resume over an unverified stop
          // either: a key removed from the profile must not quietly lift the owner's Halt.
          const claims = await readControlClaims(document, id);
          if (claims?.kind === "Halt" && Date.parse(claims.expires) > now().getTime())
            unverifiedHalts.push(Date.parse(claims.createdAt));
        }
        const resumed = Math.max(
          Number.NEGATIVE_INFINITY,
          ...verified.filter((c) => c.kind === "Resume").map((c) => Date.parse(c.createdAt)),
        );
        if (unverifiedHalts.some((at) => !(at < resumed)))
          throw new Error("A stop could not be verified");
        return verified;
      },
    },
    approvals: {
      async findVerified(context: ApprovalContext) {
        if (context.ownerWebId !== ownerWebId) throw new Error("Unexpected approval owner");
        const { resolver, reachable } = keys();
        const found = [];
        for (const { id, document } of await signedDocuments("approvals/")) {
          const result = await verifyApproval(document, {
            id,
            ownerWebId,
            proposal: context.proposal,
            termsDigest: context.termsDigest,
            webIdKeyResolver: resolver,
            now: () => context.now,
          });
          if (result.valid) found.push({ ...result.approval, document });
          // An unread denial must not leave an older approval standing.
          else if (!reachable()) throw new Error("The owner's keys could not be read");
        }
        return found;
      },
    },
    async refusedMemories() {
      const { resolver, reachable } = keys();
      const documents = await signedDocuments("approvals/");
      return refusedMemories(documents, workspace.url("memory/"), async (document, claims) => {
        const result = await verifyApproval(document, {
          id: claims.id,
          ownerWebId,
          proposal: claims.approves,
          termsDigest: claims.termsDigest,
          webIdKeyResolver: resolver,
          now,
        });
        if (!result.valid && !reachable()) throw new Error("The owner's keys could not be read");
        return result.valid ? "verified" : result.reason;
      });
    },
    mandates: {
      async load() {
        const at = now();
        const { resolver } = keys();
        const current = workspace.url("mandates/current.ttl");
        const status = workspace.url("mandates/status.ttl");
        return createVcMandateVerifier({
          ownerWebId,
          agentWebId: o.agentWebId,
          statusListCredential: status,
          webIdKeyResolver: resolver,
          resolveStatus: createBitstringStatusResolver({
            fetch: workspace.io,
            resolveKey: resolver.resolveKey,
            isControlledBy: resolver.isControlledBy,
            now: at,
            trustedStatusIssuers: [ownerWebId],
          }),
          now: () => at,
          async read() {
            const reference = await recordFromTurtle(
              await readText(current, "text/turtle"),
              current,
            );
            if (
              reference.type !== "mandate-reference" ||
              !workspace.within(reference.credential, "mandates/")
            )
              return undefined;
            const vc = await parseMandateCredential(await readText(reference.credential, TRIG));
            // The reference names these exact permissions; a swapped document is refused.
            return vc?.id === reference.credential &&
              (await digestQuads(credentialToRdf(vc))) === reference.digest
              ? vc
              : undefined;
          },
        }).load();
      },
    },
  };
}
