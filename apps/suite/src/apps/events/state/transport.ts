// AUTHORED-BY Claude Opus 5.6
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { publicEventFetch } from "@jeswr/solid-events";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";

const hostFetch: typeof globalThis.fetch = async (input, init) =>
  (await import("../demo/host")).demoHostFetch(input, init);

const own = new WeakMap<typeof globalThis.fetch, typeof globalThis.fetch>();
/**
 * How the person's own events are read. There is one per session, so that a card in the list and
 * the event it opens share the replies that were read.
 */
export function ownEventFetch(session: PodSession): typeof globalThis.fetch {
  if (session.mode === "demo") return session.fetch;
  let fetch = own.get(session.fetch);
  if (!fetch) {
    fetch = publicEventFetch(session.fetch);
    own.set(session.fetch, fetch);
  }
  return fetch;
}

/**
 * How an invitation in someone else's pod is read and answered. The guarded transport refuses
 * redirects, private networks and large documents. A signed-in session's own fetch decides whether
 * credentials go with a request: it sends none to another person's storage until the person has
 * agreed to open that address with their account.
 */
export function invitationFetch(
  session: PodSession | undefined,
  url: string,
): typeof globalThis.fetch {
  if (session?.mode === "demo") {
    if (isWithinPodScope(session.storageUrl, url)) return session.fetch;
    if (isDemoAddress(url)) return hostFetch;
  }
  return publicEventFetch(
    session && session.mode !== "demo"
      ? session.fetch
      : (input, init) => globalThis.fetch(input, { ...init, credentials: "omit" }),
  );
}
