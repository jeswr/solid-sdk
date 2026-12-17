// AUTHORED-BY Claude Opus 5.5
import type { Capabilities } from "@jeswr/suite-ui/sync";
import type { PodSession } from "@/lib/session/types";
import type { RequestAccessProps } from "./request-access";
import { WacSharingAdapter } from "./wac-adapter";

/**
 * What a 403 view passes to `ForbiddenState` or `RequestAccess` (02-suite-shell §6, sst-cfb6).
 * Requests stay off unless the `accessRequests` capability is on: approving a request for one
 * resource is not settled yet (sst-c88c). The request goes to the owner the resource's storage
 * description names; the session fetch refuses redirects, and an owner profile or inbox outside
 * that storage is read only with the session's credential-free `publicFetch`.
 */
export function accessRequestProps(
  session: Pick<PodSession, "fetch" | "webId"> & { publicFetch?: typeof fetch },
  url: string,
  capabilities: Capabilities,
): RequestAccessProps {
  return {
    url,
    adapter: new WacSharingAdapter({
      fetch: session.fetch,
      webId: session.webId,
      publicFetch: session.publicFetch,
    }),
    caps: {
      accessRequests: capabilities.accessRequests === true,
      grantPurpose: false,
      managerRole: false,
    },
  };
}
