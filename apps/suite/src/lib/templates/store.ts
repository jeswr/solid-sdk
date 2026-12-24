// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { ensurePrivateContainerAccess } from "@jeswr/pod-access/roles";
import { createPodClient } from "@jeswr/storage-client";
import { createTemplateStore } from "@jeswr/suite-templates";
import { warnRegistrationFailed } from "../registration-notice";
import { sessionCapabilitiesCache } from "../session/capabilities-cache";
import type { PodSession } from "../session/pod-session";

const stores = new WeakMap<PodSession, Promise<ReturnType<typeof createTemplateStore>>>();
export function templatesForSession(session: PodSession) {
  let store = stores.get(session);
  if (!store) {
    store = sessionCapabilitiesCache(session)
      .then((capabilities) =>
        createPodClient({ fetch: session.fetch, storage: session.storageUrl, capabilities }),
      )
      .then(({ storage }) =>
        createTemplateStore({
          storage,
          profile: session.webId,
          fetch: session.fetch,
          // Registration only helps other apps find the folder; templates stay usable without it.
          onRegistrationError: () => warnRegistrationFailed("Templates"),
          // Provisions only a collection the store just created; an adopted one is verified.
          ensurePrivateAccess: async (url, { created }) =>
            (await ensurePrivateContainerAccess(session, url, { created, storage })).private,
        }),
      )
      .catch((error) => {
        stores.delete(session);
        throw error;
      });
    stores.set(session, store);
  }
  return store;
}
