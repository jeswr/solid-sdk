// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import type { PodSession } from "@/lib/session/pod-session";
import { type News, NOTICES } from "../lib/invitations";

export interface Told {
  reached: InviteeData[];
  missed: InviteeData[];
}
/** Tell guests something through their own inboxes, and say who that did not reach. Only ever
 * called because the person asked for it. */
export async function tellGuests(
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl">,
  event: Pick<Invitation, "url">,
  guests: readonly InviteeData[],
  news: News | "invited",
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
        summary: news === "invited" ? "You’re invited to an event" : NOTICES[news],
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
