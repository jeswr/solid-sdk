// AUTHORED-BY Claude Opus 5.5
import { withRecordedChoices } from "./approval.js";
import { type AccessRequestEntry, type ListRequestsOptions, listInbox } from "./inbox.js";
import { withoutDeniedUnreadable } from "./unreadable.js";

/**
 * Discover ldp:inbox and list at most MAX_MEMBERS, each bounded to MAX_NOTIFICATION_BYTES, then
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
