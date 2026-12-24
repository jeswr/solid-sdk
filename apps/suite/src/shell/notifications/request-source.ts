// AUTHORED-BY Claude Opus 5.5
import { listRequests, MAX_MEMBERS } from "@jeswr/pod-access/requests-solid";
import type { PodSession } from "@/lib/session/types";
import {
  askedHeadline,
  askedResource,
  askedRole,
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
import { readAskedItem } from "../share/asked-item";
import type { BlockedSenders } from "./blocked-senders";

type Reader = Pick<PodSession, "fetch" | "webId" | "storageUrl" | "mode">;

/** Where every access request is reviewed: Home's consent sheet previews what approval grants. */
export const REQUESTS_HREF = "/permissions/requests";

/**
 * A request is reviewed, approved or denied only at /permissions/requests, whose ConsentSheet
 * shows the resolved targets before anything is granted. Tray items therefore carry no `request`
 * payload (which would offer the inline, preview-less decision used by the demo source).
 */
function trayItem(entry: ReadableRequest, asked?: string): SuiteNotification {
  const name = requesterName(entry);
  const created = Date.parse(entry.created ?? "");
  // The full account beside a requester-chosen name, which proves nothing by itself.
  const body = [`From ${requesterId(entry)}`, purposeLine(entry.purpose)]
    .filter(Boolean)
    .join(" · ");
  return {
    id: entry.id,
    kind: "access-request",
    title: asked ? askedHeadline(name, askedRole(entry), asked) : `${name} requested access`,
    body,
    href: `${REQUESTS_HREF}?request=${encodeURIComponent(entry.id)}`,
    createdAt: new Date(Number.isFinite(created) ? created : UNDATED),
    read: false,
    actor: { name, webId: entry.requester },
  };
}

/** Names are read for this many requests at a time in the tray; the rest say only who asked. */
const NAMED = 10;
/** Each item is read by itself, so the tray stops here and leaves the rest to the page above. */
const MOST = 3 * MAX_MEMBERS;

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
  let limit = MAX_MEMBERS;
  let cut = false;
  return {
    id: "pod-access-requests",
    optional: true,
    older: () => (cut ? { more: limit < MOST, overflowing: limit >= MOST } : undefined),
    showOlder() {
      limit = Math.min(limit + MAX_MEMBERS, MOST);
    },
    async list(signal) {
      signal.throwIfAborted();
      let truncated = false;
      const entries = await listRequests({
        fetch,
        webId,
        storage: storageUrl,
        ...(publicFetch ? { publicFetch } : {}),
        signal,
        limit,
        onTruncated: () => {
          truncated = true;
        },
      });
      cut = truncated;
      const pending = entries.filter(isReadable).filter((entry) => entry.status === "pending");
      const isBlocked = pending.length > 0 ? await blocked?.() : undefined;
      const shown = pending.filter((entry) => !isBlocked?.(entry.requester));
      // The owner's own name for the file, never one that the request gives it.
      const session = { fetch, webId, storageUrl, mode: "solid" } as Reader;
      return Promise.all(
        shown.map(async (entry, index) => {
          const url = askedResource(entry);
          if (!url || index >= NAMED) return trayItem(entry);
          const item = await readAskedItem(session, url).catch(() => undefined);
          return trayItem(entry, item?.name ?? (url.endsWith("/") ? "a folder" : "a file"));
        }),
      );
    },
  };
}
