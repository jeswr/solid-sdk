// AUTHORED-BY Claude Opus 5.6
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import type { PodSession } from "@/lib/session/pod-session";

export interface Told {
  reached: InviteeData[];
  missed: InviteeData[];
}
/** What guests are told. It names neither the event nor its date: an inbox can be readable by
 * others, and the event page says them. */
const NEWS = {
  cancelled: "An event you were invited to is cancelled",
  changed: "The time or place of an event you were invited to has changed",
} as const;
/** Tell guests something through their own inboxes, and say who that did not reach. Only ever
 * called because the person asked for it. */
export async function tellGuests(
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl">,
  event: Pick<Invitation, "url">,
  guests: readonly InviteeData[],
  news: keyof typeof NEWS,
): Promise<Told> {
  const notify = createNotify({
    fetch: session.fetch,
    webId: session.webId,
    ownStorageRoots: [session.storageUrl],
  });
  const results = await Promise.all(
    guests.map(async ({ webId }) => {
      if (!webId) return false;
      return notify(webId, {
        ...roomInvitation(event.url),
        summary: NEWS[news],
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
