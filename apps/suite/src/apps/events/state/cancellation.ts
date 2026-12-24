// AUTHORED-BY Claude Opus 5.6
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import type { PodSession } from "@/lib/session/pod-session";
import { type News, NOTICES } from "../lib/invitations";

export interface Told {
  reached: InviteeData[];
  missed: InviteeData[];
}
/** Tell guests through their own inboxes that an event is off or has changed, and say who that did
 * not reach. Only ever called because the person asked for it. */
export async function tellGuests(
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl">,
  event: Pick<Invitation, "url">,
  guests: readonly InviteeData[],
  news: News,
): Promise<Told> {
  const notify = createNotify({
    fetch: session.fetch,
    webId: session.webId,
    ownStorageRoots: [session.storageUrl],
  });
  const results = await Promise.all(
    guests.map(async ({ webId }) => {
      if (!webId) return false;
      // No name or date: an inbox can be readable by others, and the event page says them.
      return notify(webId, {
        ...roomInvitation(event.url),
        summary: NOTICES[news],
        actor: session.webId,
      }).then(
        ({ delivered }) => delivered,
        () => false,
      );
    }),
  );
  return {
    reached: guests.filter((_, index) => results[index]),
    missed: guests.filter((_, index) => !results[index]),
  };
}
