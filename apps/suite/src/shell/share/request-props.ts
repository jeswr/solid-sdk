// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import type { Capabilities } from "@jeswr/suite-ui/sync";
import { createElement, lazy, Suspense } from "react";
import { accessRequestsEnabled } from "@/apps/home/lib/permissions/view";
import type { PodSession } from "@/lib/session/types";
import type { RequestAccessProps } from "./request-access";
import { WacSharingAdapter } from "./wac-adapter";

const NoticesOffer = lazy(() =>
  import("./notices-offer").then(({ NoticesOffer }) => ({ default: NoticesOffer })),
);

/** On unless `NEXT_PUBLIC_SUITE_CAPS` or this page's own capabilities switch it off. */
export function accessRequestsOn(capabilities: Capabilities): boolean {
  return capabilities.accessRequests ?? accessRequestsEnabled(process.env.NEXT_PUBLIC_SUITE_CAPS);
}

/** The parts of a session that a request needs. */
export type RequestingSession = Pick<PodSession, "fetch" | "webId"> &
  Partial<Pick<PodSession, "displayName" | "storageUrl" | "mode">> & { publicFetch?: typeof fetch };

/**
 * What a 403 view passes to `ForbiddenState` or `RequestAccess` (02-suite-shell §6, sst-cfb6).
 * The request goes to the owner the resource's storage description names, or, on a server that
 * names none, to the profile at the top of the storage if that profile names the storage itself
 * (see pod-access `request`). The session fetch refuses redirects, and an owner profile or inbox
 * outside a described storage is read only with the credential-free `publicFetch`.
 */
export function accessRequestProps(
  session: RequestingSession,
  url: string,
  capabilities: Capabilities,
): RequestAccessProps {
  return {
    url,
    webId: session.webId,
    adapter: new WacSharingAdapter({
      fetch: session.fetch,
      webId: session.webId,
      publicFetch: session.publicFetch,
      requesterName: session.displayName,
    }),
    caps: {
      accessRequests: accessRequestsOn(capabilities),
      grantPurpose: false,
      managerRole: false,
    },
    // The owner's answer needs somewhere to arrive, which is the asker's to turn on.
    ...(session.mode === "solid" && {
      canBeTold: async () => (await import("./notices-offer")).canBeTold(session as PodSession),
      offerNotices: (onReady: () => void) =>
        createElement(
          Suspense,
          { fallback: null },
          createElement(NoticesOffer, {
            session: session as PodSession,
            title: "Hear when the owner answers",
            onReady,
          }),
        ),
    }),
  };
}
