// AUTHORED-BY Claude Opus 5.5
import { listRequests } from "@jeswr/pod-access/requests-solid";
import {
  isReadable,
  purposeLine,
  type ReadableRequest,
  requesterId,
  requesterName,
} from "../../apps/home/lib/requests/model";
import {
  type NotificationSource,
  type SuiteNotification,
  UNDATED,
} from "../lib/notifications-model";
import type { BlockedSenders } from "./blocked-senders";

/** Where every access request is reviewed: Home's consent sheet previews what approval grants. */
export const REQUESTS_HREF = "/permissions/requests";

/**
 * A request is reviewed, approved or denied only at /permissions/requests, whose ConsentSheet
 * shows the resolved targets before anything is granted. Tray items therefore carry no `request`
 * payload (which would offer the inline, preview-less decision used by the demo source).
 */
function trayItem(entry: ReadableRequest): SuiteNotification {
  const name = requesterName(entry);
  const created = Date.parse(entry.created ?? "");
  // The full account beside a requester-chosen name, which proves nothing by itself.
  const body = [`From ${requesterId(entry)}`, purposeLine(entry.purpose)]
    .filter(Boolean)
    .join(" · ");
  return {
    id: entry.id,
    kind: "access-request",
    title: `${name} requested access`,
    body,
    href: `${REQUESTS_HREF}?request=${encodeURIComponent(entry.id)}`,
    createdAt: new Date(Number.isFinite(created) ? created : UNDATED),
    read: false,
    actor: { name, webId: entry.requester },
  };
}

/**
 * Pending access requests in the signed-in owner's inbox (02-suite-shell §7 "access request").
 * Credentials stay in the owner's storage: listRequests reads only storage-scoped URLs with the
 * session fetch, and an owner profile hosted elsewhere is read only through `publicFetch`.
 */
export function createAccessRequestSource({
  webId,
  storageUrl,
  fetch,
  publicFetch,
  blocked,
}: {
  webId: string;
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  publicFetch?: typeof globalThis.fetch | undefined;
  /** People whose requests are left out of the tray. Their requests stay on the page above. */
  blocked?: BlockedSenders | undefined;
}): NotificationSource {
  return {
    id: "pod-access-requests",
    optional: true,
    async list(signal) {
      signal.throwIfAborted();
      const entries = await listRequests({
        fetch,
        webId,
        storage: storageUrl,
        ...(publicFetch ? { publicFetch } : {}),
        signal,
      });
      const pending = entries.filter(isReadable).filter((entry) => entry.status === "pending");
      const isBlocked = pending.length > 0 && (await blocked?.());
      return pending.filter((entry) => !(isBlocked && isBlocked(entry.requester))).map(trayItem);
    },
  };
}
