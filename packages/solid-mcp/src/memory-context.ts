// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { type Nanopublication, type Nanopublications, NanopubStore } from "@jeswr/pkg-memory";
import { safeIri } from "@jeswr/rdf-serialize";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { requirePodScopedUrl, requirePodScopedWriteUrl } from "./auth.js";
import { MAX_CONTENT_BYTES } from "./content.js";
import { strongWriteEtag } from "./generic-mutation.js";
import {
  CLIENT_IRI_REQUIRED,
  MEMORY_LOCK_BUSY,
  MEMORY_LOCK_RELEASE_UNCONFIRMED,
  MEMORY_LOCK_UNCONFIRMED,
  POLICY_MISSING,
  PodOutput,
} from "./output.js";
import { bindPersonalPod, personalAclOptions } from "./personal-data.js";
import { beginPrivateWrite, podStep, withLockCleanup } from "./pod-operation.js";
import type { PodPort } from "./pod-port.js";

/** Operator-supplied identity; never take deletion authority from tool arguments. */
export interface MemoryClientInfo {
  /** Absolute IRI identifying the authenticated MCP client (an HTTPS URL or URN). */
  clientId: string;
  /** Human-readable client name. */
  name?: string;
  /** Model name supplied by the client, retained as provenance metadata. */
  model?: string;
}

/** @internal Accessors are graph scoped, including deletion authority. */
export class MemoryNode extends TermWrapper {
  terms(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself);
  }
  text(predicate: string, value: string) {
    this.terms(predicate).add(DataFactory.literal(value));
    return this;
  }
}

function graphOf(value: Nanopublications, graph: string): Store {
  const store = new Store();
  for (const quad of value.dataset.match(null, null, null, DataFactory.namedNode(graph)))
    store.addQuad(DataFactory.quad(quad.subject, quad.predicate, quad.object));
  return store;
}
/** @internal */
export function values(value: Nanopublications, graph: string, subject: string, predicate: string) {
  return [...new MemoryNode(subject, graphOf(value, graph), DataFactory).terms(predicate)].map(
    (term) => term.value,
  );
}
/** @internal */
export function assertion(value: Nanopublications, np: Nanopublication): Store {
  return graphOf(value, np.assertionId);
}
/** @internal */
export function status(error: unknown): number | undefined {
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number")
    return error.status;
  return error instanceof Error ? Number(/\bHTTP (\d{3})\b/.exec(error.message)?.[1]) : undefined;
}

const strong = (etag?: string): etag is string => !!etag && strongWriteEtag(etag);

/** CSS omits PUT validators. Only a byte-exact, unique marker at the same URL
 * can prove this call owns the lock on readback. Never adopt an existing lock. */
async function acquireLock(pod: PodPort, output: PodOutput, url: string) {
  const marker = crypto.getRandomValues(new Uint8Array(32));
  const type = "application/octet-stream";
  const verify = async () => {
    const lock = await output.read(url, { redirect: "error" }).catch(() => {
      throw new Error(MEMORY_LOCK_UNCONFIRMED);
    });
    if (
      lock.contentType.split(";", 1)[0]?.trim().toLowerCase() !== type ||
      !strong(lock.etag) ||
      lock.body.length !== marker.length ||
      !marker.every((value, i) => value === lock.body[i])
    )
      throw new Error(MEMORY_LOCK_UNCONFIRMED);
    return { etag: lock.etag };
  };
  let receipt: { etag?: string };
  try {
    receipt = await pod.write(url, marker.slice(), type, { ifNoneMatch: "*" });
  } catch (error) {
    const code = status(error);
    if (code === 412) throw new Error(MEMORY_LOCK_BUSY);
    if (!code || code >= 500) {
      // The pod may have created the lock before we lost the reply. Recover
      // only to release it, never to continue a cancelled write.
      await withLockCleanup(async () => {
        const { etag } = await verify();
        await pod.delete(url, { ifMatch: etag });
      }).catch(() => {
        throw new Error(MEMORY_LOCK_UNCONFIRMED);
      });
    }
    throw error;
  }
  return strong(receipt.etag) ? receipt : withLockCleanup(verify);
}

/** @internal A fresh projection per call, retaining the decorated port. */
export function memoryContext(source: PodPort, readOnly: boolean, client?: MemoryClientInfo) {
  if (!client || safeIri(client.clientId) !== client.clientId || !client.clientId)
    throw new Error(CLIENT_IRI_REQUIRED);
  // Only personal tool handlers receive this internal capability; policy and
  // audit still gate all disclosure. Generic output always uses the default.
  const pod = bindPersonalPod(source, "Memory protection unavailable");
  const output = new PodOutput(pod, true);
  const reads = new Map<string, { etag?: string }>();
  function mutationTarget(url: string) {
    if (readOnly) throw new Error("write disabled: server is read-only");
    return requirePodScopedWriteUrl({ podRoot: pod.root }, url);
  }
  const port: PodPort = {
    root: pod.root,
    webId: pod.webId,
    head: (url) => podStep(() => output.head(url)),
    async read(url) {
      const read = await podStep(() => output.read(url, { redirect: "error" }));
      // The store probes containers only for existence. Projecting their
      // contents here would read every unrelated child of private/ too.
      if (url.endsWith("/"))
        return { body: new Uint8Array(), contentType: "text/turtle", wacAllow: read.wacAllow };
      reads.set(url, { etag: read.etag });
      return output.representation(url, read);
    },
    async list(container) {
      const target = requirePodScopedUrl({ podRoot: pod.root }, container);
      try {
        await podStep(() => output.read(target, { accept: "text/turtle" }));
        // Entries stay internal. NanopubStore accepts only fixed UUID paths
        // and reads every selected resource through the projection above.
        return await podStep(() => pod.list(target));
      } catch (error) {
        if (status(error) !== 404) throw error;
        return [];
      }
    },
    async write(url, body, contentType, cond) {
      const target = mutationTarget(url);
      if (body.byteLength > MAX_CONTENT_BYTES)
        throw new Error("Resource exceeds the bounded read limit.");
      if (target === lockUrl && contentType !== "application/octet-stream")
        throw new Error("Memory protection unavailable");
      return podStep(
        () =>
          target === lockUrl
            ? acquireLock(pod, output, target)
            : pod.write(target, body, contentType, cond),
        true,
      );
    },
    delete(url, cond) {
      const target = mutationTarget(url);
      const remove = () => pod.delete(target, cond);
      if (target !== lockUrl || !strong(cond?.ifMatch)) return podStep(remove, true);
      // NanopubStore propagates a release failure only after verifying the
      // saved data. On a failed write it preserves the original error instead.
      return withLockCleanup(remove).catch(() => {
        throw new Error(MEMORY_LOCK_RELEASE_UNCONFIRMED);
      });
    },
  };
  const store = new NanopubStore(port, {
    ...personalAclOptions(pod),
    beginPrivateWrite,
    reuseOwnerOnlyAcl: true,
  });
  const lockUrl = `${store.container}.write-lock`;
  return { store, port, reads, output, client };
}

/**
 * @internal Read the policy through a read-only context. That context writes only
 * when the policy document is absent, so its write refusal names the missing policy.
 */
export async function existingPolicy(store: NanopubStore) {
  try {
    return await store.writeDefaultPolicy();
  } catch (error) {
    if ((error as Error).message === "write disabled: server is read-only")
      throw new Error(POLICY_MISSING);
    throw error;
  }
}
