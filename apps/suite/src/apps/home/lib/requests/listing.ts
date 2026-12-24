// AUTHORED-BY Claude Opus 5.5
/**
 * The Requests inbox listing. pod-access `listRequests` reports every inbox member, and every
 * member that isn't an access request is `unreadable`, deliberately. Share Announces are
 * ordinary notifications, not broken requests, so the members `@jeswr/suite-sdk/shared`
 * recognises as shares are returned beside the entries for the split to leave out.
 *
 * The inbox is resolved once (`requestsInbox`) and passed to every reader, so the listing and
 * share recognition always read the same inbox and the profile is read once (504-F12). Share
 * recognition first uses Shared with me's read of that inbox, when one is supplied and it read
 * every member; only otherwise are the unreadable members read a second time (504-F8). An inbox
 * holding nothing but requests costs no extra request.
 */

import {
  type AccessRequestEntry,
  type ListRequestsOptions,
  listRequests,
  requestsInbox,
} from "@jeswr/pod-access/requests-solid";
import {
  isAccessAnswer,
  isShareNotification,
  type SharedInboxRead,
  shareNotificationUrls,
} from "@jeswr/suite-sdk/shared";

type Notification = Parameters<typeof isShareNotification>[0];
/** Ordinary notifications: a share, or an owner's answer to a request this account sent. */
const isOther = (notification: Notification) =>
  isShareNotification(notification) || isAccessAnswer(notification);

export interface InboxListing {
  entries: AccessRequestEntry[];
  /** Unreadable entries' ids that are share notifications or answers to this account's requests. */
  shares: ReadonlySet<string>;
  /** Set when the inbox holds more than was read: only the newest `read` of `listed` items. */
  truncated?: { listed: number; read: number };
}

function href(url: string): string {
  return URL.canParse(url) ? new URL(url).href : url;
}

export async function listInboxRequests(
  options: ListRequestsOptions,
  /** Shared with me's read for the same session, consulted only when a member is unreadable. */
  sharedRead?: () => Promise<SharedInboxRead>,
): Promise<InboxListing> {
  const inbox = options.inbox ?? (await requestsInbox(options));
  if (inbox === undefined) return { entries: [], shares: new Set() };
  let cut: Pick<InboxListing, "truncated"> = {};
  const entries = await listRequests({
    ...options,
    inbox,
    onTruncated: (listed, read) => {
      cut = { truncated: { listed, read } };
    },
  });
  const unreadable = entries.flatMap((entry) => (entry.status === "unreadable" ? [entry.id] : []));
  if (!unreadable.length) return { entries, shares: new Set(), ...cut };
  const read = await sharedRead?.().catch(() => undefined);
  options.signal?.throwIfAborted();
  if (read?.status === "ok" && href(read.inbox) === href(inbox) && !read.truncated) {
    const known = new Set(read.notifications.filter(isOther).map((n) => href(n.url)));
    return { entries, shares: new Set(unreadable.filter((id) => known.has(href(id)))), ...cut };
  }
  const shares = await shareNotificationUrls(unreadable, {
    fetch: options.fetch,
    webId: options.webId,
    // Credentials stay inside the storage; a profile elsewhere is read credential-free.
    storageUrl: options.storage,
    inbox,
    recognise: isOther,
    ...(options.publicFetch && { publicFetch: options.publicFetch }),
    ...(options.signal && { signal: options.signal }),
  }).catch((): ReadonlySet<string> => {
    // Recognising shares only tidies the unreadable note: a failure leaves them counted.
    options.signal?.throwIfAborted();
    return new Set();
  });
  return { entries, shares, ...cut };
}
