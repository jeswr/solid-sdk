// AUTHORED-BY Claude Opus 5.5
import { listRequests } from "@jeswr/pod-access/requests-solid";
import {
  isReadable,
  purposeLine,
  type ReadableRequest,
  requesterHost,
  requesterName,
} from "../../apps/home/lib/requests/model";
import {
  type NotificationSource,
  type SuiteNotification,
  UNDATED,
} from "../lib/notifications-model";

/** Where every access request is reviewed: Home's consent sheet previews what approval grants. */
export const REQUESTS_HREF = "/permissions/requests";

/**
 * A request is reviewed, approved or denied only at /permissions/requests, whose ConsentSheet
 * shows the resolved targets before anything is granted. Tray items therefore carry no `request`
 * payload (which would offer the inline, preview-less decision used by the demo source).
 */
function trayItem(entry: ReadableRequest): SuiteNotification {
  const name = requesterName(entry);
  const host = requesterHost(entry);
  const created = Date.parse(entry.created ?? "");
  // The host beside a requester-chosen name, which proves nothing by itself.
  const body = [host && host !== name ? `From ${host}` : undefined, purposeLine(entry.purpose)]
    .filter(Boolean)
    .join(" · ");
  return {
    id: entry.id,
    kind: "access-request",
    title: `${name} requested access`,
    ...(body ? { body } : {}),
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
}: {
  webId: string;
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  publicFetch?: typeof globalThis.fetch | undefined;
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
      return entries
        .filter(isReadable)
        .filter((entry) => entry.status === "pending")
        .map(trayItem);
    },
  };
}
