// AUTHORED-BY Claude Opus 5.5
import { withRecordedChoices } from "./approval.js";
import { transport } from "./http.js";
import {
  type AccessRequestEntry,
  discoverInbox,
  type ListRequestsOptions,
  listInbox,
} from "./inbox.js";
import { withoutDeniedUnreadable } from "./unreadable.js";

/**
 * Discover ldp:inbox and list its newest `limit` (MAX_MEMBERS), each bounded to MAX_NOTIFICATION_BYTES, then
 * attach to each pending or Approving request the choices of an approval the owner's records
 * already pinned for it (read-only). Unreadable members the owner denied (denyUnreadable) are left
 * out.
 */
export async function listRequests(options: ListRequestsOptions): Promise<AccessRequestEntry[]> {
  return withRecordedChoices(
    await withoutDeniedUnreadable(await listInbox(options), options),
    options,
  );
}

/**
 * The storage-scoped ldp:inbox `listRequests` lists for these options (`options.inbox` when given,
 * else the first `ldp:inbox` of the owner's profile), or undefined when there is none. Pass it back
 * as `inbox` so later listings, and other readers of the same inbox, skip the profile read.
 */
export async function requestsInbox(options: ListRequestsOptions): Promise<string | undefined> {
  return discoverInbox(options, transport(options.fetch, options.signal));
}
