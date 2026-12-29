// AUTHORED-BY Claude Opus 5.5
import { type RequestMode, request } from "@jeswr/pod-access/requests-solid";
import { ShareError, type ShareRole, type SharingAdapter } from "./types";

/** What each role asks for. Approval grants Viewer or Editor; Manager is never requested. */
const ROLE_MODES: Readonly<Record<Exclude<ShareRole, "manager">, readonly RequestMode[]>> = {
  viewer: ["read"],
  commenter: ["read", "append"],
  editor: ["read", "write"],
};

export type AccessRequestSender = NonNullable<SharingAdapter["requestAccess"]>;

/**
 * 02-suite-shell §6 "Request access": write a real request into the resource owner's inbox via
 * pod-access `request()`. The session fetch reads discovery only on the resource's origin and
 * writes only inside its described storage; an owner or inbox elsewhere is reached only through
 * the credential-free `publicFetch`, or not at all.
 */
export function createAccessRequestSender({
  fetch,
  webId,
  publicFetch,
  requesterName,
}: {
  fetch: typeof globalThis.fetch;
  webId: string;
  /** What the owner reads beside the account that asks. It proves nothing by itself. */
  requesterName?: string | undefined;
  publicFetch?: typeof globalThis.fetch | undefined;
}): AccessRequestSender {
  return async (url, { role, message, purpose }) => {
    if (role === "manager") throw new ShareError("unsupported");
    await request(
      {
        requester: webId,
        ...(requesterName?.trim() ? { requesterName: requesterName.trim() } : {}),
        targets: [url],
        modes: ROLE_MODES[role],
        ...(message ? { message } : {}),
        ...(purpose ? { purpose } : {}),
      },
      { fetch, ...(publicFetch ? { publicFetch } : {}) },
    );
  };
}
