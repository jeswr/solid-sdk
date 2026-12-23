// AUTHORED-BY Claude Sonnet 5.5
import { isOwnPodIri, podScopedFetch } from "@jeswr/suite-sdk/pod-scoped-fetch";
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import type { ImageResolver } from "@jeswr/suite-ui";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { isOwnStorage } from "../client/ownership";
import { createPreviewImageResolver } from "./image-resolver";

/** Largest image a previewed foreign document may make the browser read. */
export const FOREIGN_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

interface PreviewSession {
  storageUrl: string;
  mode?: string;
  fetch?: typeof fetch;
}

/** The demo's fictional pods exist only inside the browser: the demo session answers for them. */
function demoAware(session: PreviewSession, http: typeof fetch): typeof fetch {
  const { mode, fetch: demoFetch } = session;
  if (mode !== "demo" || !demoFetch) return http;
  return (input, init) =>
    isDemoAddress(input instanceof Request ? input.url : String(input))
      ? demoFetch(input, init)
      : http(input, init);
}

/**
 * Reads for a previewed resource: the session inside the storage, credential-free elsewhere.
 * `granted` is a folder outside it that the reader agreed to open with their account.
 */
export function foreignPreviewFetch(
  session: PreviewSession & { fetch: typeof fetch },
  granted?: string,
): typeof fetch {
  const { fetch: signedIn, storageUrl } = session;
  return demoAware(session, podScopedFetch(signedIn, granted ? [storageUrl, granted] : storageUrl));
}

/**
 * Secondary reads named by a foreign response (preview images, a storage description, an owner
 * WebID) stay inside the previewed resource's own origin, over public HTTPS, and never reach the
 * user's own pod. They carry no credentials: the scope list is empty, so nothing is "own".
 */
export function foreignSecondaryFetch(session: PreviewSession, resourceUrl: string): typeof fetch {
  const origin = (() => {
    try {
      return new URL(resourceUrl).origin;
    } catch {
      return undefined;
    }
  })();
  const credentialFree = demoAware(session, podScopedFetch(fetch, []));
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const allowed =
      origin !== undefined &&
      isPublicHttpsUrl(resourceUrl) &&
      isPublicHttpsUrl(url) &&
      isOwnPodIri(url, `${origin}/`) &&
      !isOwnPodIri(url, session.storageUrl);
    if (!allowed) return Promise.reject(new TypeError("Blocked a request outside the shared pod"));
    return credentialFree(input, init);
  };
}

/**
 * Images a previewed document names: read with the session inside the user's storage exactly as
 * before; for a document outside it, same origin as that document, credential-free and capped.
 */
export function previewImageResolverFor(
  session: PreviewSession & { fetch: typeof fetch },
  resourceUrl: string,
): ImageResolver {
  return isOwnStorage(resourceUrl, session.storageUrl)
    ? createPreviewImageResolver((url, init) => session.fetch(url, init))
    : createPreviewImageResolver(foreignSecondaryFetch(session, resourceUrl), {
        maxBytes: FOREIGN_IMAGE_MAX_BYTES,
      });
}
