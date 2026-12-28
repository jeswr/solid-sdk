// AUTHORED-BY Claude Opus 5.5
import { isOwnPodIri, podScopedFetch } from "@jeswr/suite-sdk/pod-scoped-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import { docContainerUrls } from "../lib/model/layout";
import { type PictureOwner, pictureOwner } from "./picture-queue";

/**
 * Credentials reach the user's storage and the opened document's own container (comments,
 * versions, update log and assets), so a document shared from another pod keeps working without
 * granting credentials to the rest of that pod. Chips keep the strict storage-only scope.
 */
export function documentCredentialRoots(storageUrl: string, resource?: string): string[] {
  if (!resource) return [storageUrl];
  try {
    return [storageUrl, docContainerUrls(resource).container];
  } catch {
    return [storageUrl];
  }
}

/** Reads the resource per request, so a draft that is created later gains its own container. */
export function documentScopedFetch(
  session: Pick<PodSession, "fetch" | "storageUrl">,
  resource: () => string | undefined,
): typeof fetch {
  return (input, init) =>
    podScopedFetch(session.fetch, documentCredentialRoots(session.storageUrl, resource()))(
      input,
      init,
    );
}

/**
 * Which images an open document may request. An image outside the user's storage and the
 * document's own container waits for a click, because its host learns who opened the document
 * and when. A choice lasts while the document is open.
 */
export interface ImageConsent {
  pictureOwner?: () => PictureOwner | undefined;
  allowed(src: string): boolean;
  allow(src: string): void;
  /** Every image in this document, including ones added while it is open. */
  allowAll(): void;
  subscribe(listener: () => void): () => void;
}

export function imageConsent(
  session: Pick<PodSession, "storageUrl">,
  resource: () => string | undefined,
): ImageConsent {
  const chosen = new Set<string>();
  const listeners = new Set<() => void>();
  let all = false;
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    allowed: (src) =>
      all ||
      chosen.has(src) ||
      isOwnPodIri(src, documentCredentialRoots(session.storageUrl, resource())),
    allow(src) {
      chosen.add(src);
      changed();
    },
    allowAll() {
      all = true;
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

type OpenDocument = {
  readonly session: Pick<PodSession, "storageUrl"> & Partial<Pick<PodSession, "webId">>;
  readonly stored?:
    | { readonly url: string; data?: { instanceId?: string | undefined } }
    | undefined;
};
const consents = new WeakMap<OpenDocument, ImageConsent>();
/** One choice per open document, shared by its editor and its version previews. */
export function documentImageConsent(runtime: OpenDocument): ImageConsent {
  let consent = consents.get(runtime);
  if (!consent) {
    consent = imageConsent(runtime.session, () => runtime.stored?.url);
    consent.pictureOwner = () => pictureOwner(runtime.session, runtime.stored);
    consents.set(runtime, consent);
  }
  return consent;
}
