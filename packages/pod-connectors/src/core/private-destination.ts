// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch, normalizePodBase } from "@jeswr/guarded-fetch";
import { createOwnerOnlyDestinationChecks } from "@jeswr/pod-access";
import { accessModel } from "@jeswr/pod-access/requests-solid";
import { CapabilitiesError, parseLinkHeaders } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { SOLID } from "@jeswr/storage-capabilities/vocab";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import { abortableFetch } from "./abort.js";
import { createWacImportStorage } from "./storage-pod-writer.js";
import type { PodWriter } from "./types.js";

export {
  createOwnerOnlyDestinationChecks,
  createOwnerOnlyDestinationVerifier,
} from "@jeswr/pod-access";

type PrivateDestinationChecks = Required<
  Pick<PodWriter, "verifyPrivateDestination" | "confirmPrivateWrite">
>;

interface SessionOptions {
  readonly fetch: typeof fetch;
  readonly storageUrl: string;
  readonly webId: string;
  readonly signal?: AbortSignal;
}

/**
 * Discovery reads the pod, plus the one address outside it that the pod's own root names as its
 * storage description: Community Solid Server keeps a single description for all of its pods, at
 * `<origin>/.well-known/solid`, above each of them. Only a GET of that exact address on the
 * pod's origin is let through, without following a redirect. All else stays inside the pod.
 */
function createDiscoveryFetch(
  root: string,
  transport: typeof fetch,
  scopedFetch: typeof fetch,
): typeof fetch {
  let description: string | undefined;
  return async (input, init) => {
    if (description && input === description && init?.method === "GET")
      return transport(description, { ...init, redirect: "manual" });
    const response = await scopedFetch(input, init);
    if (input === root && init?.method === "HEAD" && response.ok) {
      const target = parseLinkHeaders(response.headers.get("link"), root).find(
        ({ context, rel }) =>
          context === root && rel.includes(SOLID.storageDescription.toLowerCase()),
      )?.target;
      description = target && new URL(target).origin === new URL(root).origin ? target : undefined;
    }
    return response;
  };
}

/** Open owner-only destination checks for an authenticated Pod session. */
export function createSessionPrivateDestinationChecks(
  options: SessionOptions,
): PrivateDestinationChecks {
  const { storageUrl, webId, signal } = options;
  const root = normalizePodBase(storageUrl);
  async function openStorage(signal?: AbortSignal): Promise<StorageClient> {
    const transport = signal ? abortableFetch(options.fetch, signal, true) : options.fetch;
    const scopedFetch = createPodScopedFetch(root, { fetch: transport });
    let discovered: StorageClient;
    try {
      const { storage } = await createPodClient({
        storage: root,
        fetch: createDiscoveryFetch(root, transport, scopedFetch),
        signal,
        capabilities: createMemoryCache(),
      });
      discovered = storage;
    } catch (error) {
      // Legacy Solid roots may expose WAC without a storage-description or Updates-Via link.
      if (!(error instanceof CapabilitiesError && error.code === "no-storage-link")) throw error;
      if ((await accessModel({ fetch: scopedFetch, storage: root, signal })) !== "wac") throw error;
      const storage = createWacImportStorage({ root, fetch: scopedFetch });
      const head = await storage.head(root, { revalidate: true, signal });
      if (
        !(head.links.get("type") ?? []).some(
          ({ target }) => target === "http://www.w3.org/ns/pim/space#Storage",
        )
      )
        throw error;
      return storage;
    }
    // CSS can advertise storage discovery but return only CORS headers on OPTIONS.
    // Fill in an unknown model only after examining the advertised access document.
    // Preserve protocol and root so pod-access still checks both, plus the target policy.
    if (
      discovered.features.accessControl.state === "unknown" &&
      (await accessModel({ fetch: scopedFetch, storage: root, signal })) === "wac"
    ) {
      return {
        ...discovered,
        features: {
          ...discovered.features,
          accessControl: { state: "available", evidence: "verified-wac", detail: { model: "wac" } },
        },
      };
    }
    return discovered;
  }
  return createOwnerOnlyDestinationChecks({
    podRoot: root,
    ownerWebId: webId,
    openStorage,
    ...(signal && { signal }),
  });
}

/** Verify the containing policy and any existing resource policy before writing. */
export function createSessionPrivateDestinationVerifier(options: SessionOptions) {
  return createSessionPrivateDestinationChecks(options).verifyPrivateDestination;
}
