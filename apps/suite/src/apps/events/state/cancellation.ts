// AUTHORED-BY Claude Opus 5.6
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import type { PodSession } from "@/lib/session/pod-session";

export interface Told {
  reached: InviteeData[];
  missed: InviteeData[];
}
/** Tell guests through their own inboxes that an event is off, and say who that did not reach.
 * Only ever called because the person ticked it. */
export async function tellCancelled(
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl">,
  event: Pick<Invitation, "url">,
  guests: readonly InviteeData[],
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
        summary: "An event you were invited to is cancelled",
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
