// AUTHORED-BY Claude Opus 5.6
import {
  type CreateNotifyOptions,
  createNotify,
  type Notify,
  shareNotification,
} from "@jeswr/pod-access/notify";
import type { PodSession } from "@/lib/session/types";

/** The longest personal message a notice carries. */
export const MESSAGE_LIMIT = 500;

/** The demo's people have no inbox that could be reached. */
export const canTell = (session: PodSession | undefined): boolean =>
  session !== undefined && session.mode !== "demo";

/**
 * Leave a notice for people who were just given access, from the sharer's own press of Add.
 * Resolves with those who could not be told, for one having no inbox; their access is saved.
 *
 * Inboxes are chosen by the people who own them, on any site, so they are found and written to
 * without this account's credentials. A name on the first line and the message after it is what
 * `sharedItemsFromInbox` and the notifications tray read.
 */
export async function tellShared(
  session: PodSession,
  shared: { url: string; name: string; role: string; people: readonly string[]; message?: string },
  notifier: (options: CreateNotifyOptions) => Notify = createNotify,
): Promise<string[]> {
  if (session.mode === "demo") return [...shared.people];
  const notify = notifier({
    webId: session.webId,
    fetch: session.publicFetch,
    ownStorageRoots: [session.storageUrl],
  });
  const message = shared.message?.trim().slice(0, MESSAGE_LIMIT);
  const content = [shared.name.replace(/\s+/g, " ").trim(), ...(message ? [message] : [])];
  const told = await Promise.all(
    shared.people.map(async (webId) => {
      const { delivered } = await notify(webId, {
        ...shareNotification(shared.url, shared.role),
        content: content.join("\n"),
        actor: session.webId,
      }).catch(() => ({ delivered: false }));
      return delivered;
    }),
  );
  return shared.people.filter((_, index) => !told[index]);
}
