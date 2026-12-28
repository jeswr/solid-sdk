// AUTHORED-BY GPT-6.3 Astra
import { createNotifications, type NotificationsClient } from "@jeswr/pod-notifications";
import { createPodClient } from "@jeswr/storage-client";
import { deriveSuiteCaps } from "@jeswr/suite-sdk/react";
import type { YSolidOptions } from "@jeswr/y-solid";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/pod-session";
import type { SuiteEnv } from "@/shell/lib/env";

export type LiveMode = "live" | "reconnecting" | "updates" | "poll";
export type Services = Pick<YSolidOptions, "storage" | "fetch" | "live" | "mode"> & {
  /** Immediately false on sign-out, including before the editor is unmounted. */
  active?(): boolean;
  notifyAgents?: boolean;
  notifications?: Pick<NotificationsClient, "subscribe">;
};

/** The services of the storage that holds `document`, which may be another person's pod. */
export async function liveServices(
  session: PodSession,
  caps: SuiteEnv["SUITE_TEST_CAPS"],
  document = session.storageUrl,
): Promise<Services> {
  const own = document.startsWith(session.storageUrl);
  // Another pod's description chooses the addresses used below, such as where to subscribe. The
  // reader's credentials go only to the server that holds the document, never to the reader's
  // own storage or to a third site.
  const http: typeof fetch = own
    ? session.fetch
    : async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, document).href;
        if (url.startsWith(session.storageUrl))
          throw new TypeError("Another storage's services cannot use your own storage.");
        if (new URL(url).origin !== new URL(document).origin)
          throw new TypeError(
            "Another storage's services can only use the server that holds the document.",
          );
        return session.fetch(input, { ...init, redirect: "error" });
      };
  const { storage, features } = await createPodClient({
    storage: own ? session.storageUrl : document,
    fetch: http,
    capabilities: await sessionCapabilitiesCache(session),
  });
  const available = deriveSuiteCaps(features);
  const push = caps.liveUpdates !== false && available.liveUpdates;
  return {
    storage,
    ...(session.active && { active: () => session.active?.() !== false }),
    notifyAgents: caps.notifyAgents !== false && available.notifyAgents,
    fetch: http,
    mode: caps.realtimeCollab === false ? "log" : "auto",
    ...(push && { notifications: createNotifications({ storage, fetch: http }) }),
  };
}
