// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { freshRdf } from "../pod/rdf-read.js";
import { isCompletedPut, ResourceWriteError, writeResource } from "../pod/resource.js";
import { ensureTypeRegistrations } from "../pod/type-index-write.js";
import { abortableFetch } from "./abort.js";
import { IntegrationSyncError } from "./errors.js";
import {
  adapterContainer,
  cleanupPrivateResource,
  containerResolver,
  requirePrivateDestination,
  requiresPrivateDestination,
  validateBinaryType,
} from "./pod-writer-policy.js";
import { createSteadyFetch } from "./steady-fetch.js";
import type { BinaryDoc, MutationGuard, PodWriter, WrittenBinary } from "./types.js";
import { VOCAB_PREFIXES } from "./vocab.js";

/** Configuration for a fetch-backed writer bound to one connector and active Pod. */
export interface FetchPodWriterOptions {
  readonly adapterId: string;
  readonly webId: string;
  /** Canonical profile document URL resolved by the host when loading the WebID. */
  readonly profileDocumentUrl: string;
  readonly podRoot: string;
  /** Host's authenticated Pod transport. Pass the run signal separately so cleanup can outlive it. */
  readonly fetch: typeof fetch;
  readonly verifyPrivateDestination?: PodWriter["verifyPrivateDestination"];
  readonly confirmPrivateWrite?: PodWriter["confirmPrivateWrite"];
  /**
   * The run's cancellation signal. Reads, writes and Type Index operations check it immediately
   * before sending. Private PUT and DELETE requests can finish after cancellation.
   */
  readonly signal?: AbortSignal;
}

/**
 * Create a fetch-backed storage port. Source API credentials never enter this transport.
 * Pass the same `signal` as the run whenever the run is cancellable, or the requests inside a
 * port (Type Index and profile updates, the binary HEAD) are not guarded.
 */
export function createFetchPodWriter(options: FetchPodWriterOptions): PodWriter {
  const { adapterId, webId, podRoot } = options;
  const root = adapterContainer(adapterId, podRoot);
  const transport = createSteadyFetch(
    options.signal
      ? abortableFetch(options.fetch, options.signal, requiresPrivateDestination(adapterId))
      : options.fetch,
    options.signal,
  );
  const scoped = (fetch: typeof globalThis.fetch) =>
    createPodScopedFetch(root, { fetch, allowRoot: false });
  const podFetch = scoped(transport);
  const cleanupFetch = scoped(createSteadyFetch(options.fetch));
  const resolve = containerResolver(root, adapterId);
  /** For one document: after a wait for a busy pod, its destination is proven private again. */
  const writeFetch = (url: string, guard?: MutationGuard) =>
    scoped(
      transport.rechecking(async () => {
        if (options.verifyPrivateDestination)
          await requirePrivateDestination(adapterId, options, url, guard);
        await guard?.();
      }),
    );
  return {
    webId,
    resolve,
    verifyPrivateDestination: options.verifyPrivateDestination,
    confirmPrivateWrite: options.confirmPrivateWrite,
    cleanupPrivateWrite: (slug, cleanup) =>
      cleanupPrivateResource(cleanupFetch, resolve(slug), cleanup),
    async read(slug) {
      const url = resolve(slug);
      try {
        const { dataset, etag, headers } = await freshRdf(url, podFetch);
        return { dataset, etag, lastModified: headers.get("last-modified") ?? undefined };
      } catch (error) {
        if (error instanceof RdfFetchError && error.status === 404) return undefined;
        throw error;
      }
    },
    async write(doc, conditions = {}, guard) {
      const url = resolve(doc.slug);
      const createOnly = conditions.ifNoneMatch === "*";
      const { etag, status } = await writeResource(url, doc.dataset, {
        fetchImpl: writeFetch(url, guard),
        etag: conditions.ifMatch,
        createOnly,
        prefixes: { ...VOCAB_PREFIXES },
        guard,
      });
      return {
        url,
        ...(options.verifyPrivateDestination && {
          writeCreated: createOnly && isCompletedPut(status),
          ...(etag !== null && { writeEtag: etag }),
        }),
        etag,
        category: doc.category,
        forClass: doc.forClass,
        skipRegistration: doc.skipRegistration,
      };
    },
    async writeBinary(doc, guard) {
      const url = resolve(doc.slug);
      return writeBinaryResource(
        adapterId,
        url,
        doc,
        writeFetch(url, guard),
        !!options.verifyPrivateDestination,
        guard,
      );
    },
    async remove(slug, conditions = {}, guard) {
      const url = resolve(slug);
      const headers = new Headers();
      if (conditions.ifMatch) headers.set("if-match", conditions.ifMatch);
      const refused = guard?.();
      if (refused) return refused;
      const send = scoped(transport.rechecking(() => guard?.()));
      const response = await send(url, { method: "DELETE", redirect: "error", headers });
      if (!response.ok && response.status !== 404)
        throw new ResourceWriteError(url, response.status);
    },
    registerType: (registrations, guard) =>
      ensureTypeRegistrations({
        webId,
        profileDocumentUrl: options.profileDocumentUrl,
        podRoot,
        registrations: [...registrations],
        fetchImpl: transport.rechecking(() => guard?.()),
        guard,
      }),
  };
}

async function writeBinaryResource(
  adapterId: string,
  url: string,
  doc: BinaryDoc,
  podFetch: typeof fetch,
  keepWriteEtag: boolean,
  guard?: MutationGuard,
): Promise<WrittenBinary> {
  validateBinaryType(doc.contentType, adapterId);
  const headers = new Headers({ "content-type": doc.contentType });
  if ((doc.mode ?? "create") === "create") headers.set("if-none-match", "*");
  else {
    const current = await podFetch(url, { method: "HEAD" });
    if (current.status === 404) headers.set("if-none-match", "*");
    else if (!current.ok) throw new ResourceWriteError(url, current.status);
    else {
      const etag = current.headers.get("etag");
      // Fail closed: never overwrite a resource the server gives no validator for.
      if (!etag || etag.startsWith("W/"))
        throw new IntegrationSyncError(adapterId, "Existing resource has no strong ETag.", { url });
      headers.set("if-match", etag);
    }
  }
  const refused = guard?.();
  if (refused) return refused;
  const response = await podFetch(url, {
    method: "PUT",
    redirect: "error",
    headers,
    body: doc.body as Uint8Array<ArrayBuffer>,
  });
  if (response.status === 412 && (doc.mode ?? "create") === "create")
    return { url, created: false };
  if (!response.ok) throw new ResourceWriteError(url, response.status);
  const etag = response.headers.get("etag");
  return {
    url,
    created: true,
    ...(keepWriteEtag && {
      writeCreated: headers.has("if-none-match") && isCompletedPut(response.status),
      ...(etag !== null && { writeEtag: etag }),
    }),
  };
}

/** Distinct class/container registrations for written documents. */
export function registrationsFor(written: readonly import("./types.js").WrittenDoc[]) {
  const out = new Map<string, import("./types.js").TypeRegistrationRequest>();
  for (const doc of written) {
    if (doc.skipRegistration) continue;
    const container = doc.registrationContainer ?? doc.url.slice(0, doc.url.lastIndexOf("/") + 1);
    for (const forClass of [doc.forClass, ...(doc.additionalClasses ?? [])])
      out.set(`${forClass}|${container}`, { forClass, container });
  }
  return [...out.values()];
}
