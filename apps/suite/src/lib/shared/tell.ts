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
 * What a notice says: the name on the first line and the message after it, which is what
 * `sharedItemsFromInbox` and the notifications tray read.
 */
export function noticeText(name: string, message = ""): string {
  const text = message.trim().slice(0, MESSAGE_LIMIT);
  return [name.replace(/\s+/g, " ").trim(), ...(text ? [text] : [])].join("\n");
}

/**
 * Leave a notice for people who were just given access, from the sharer's own press of Add.
 * Resolves with those who could not be told, whatever the reason; their access is saved.
 *
 * Inboxes are chosen by the people who own them, on any site, so they are found and written to
 * without this account's credentials.
 */
export async function tellShared(
  session: PodSession,
  shared: { url: string; name: string; role: string; people: readonly string[]; message?: string },
  notifier: (options: CreateNotifyOptions) => Notify = createNotify,
): Promise<string[]> {
  if (session.mode === "demo") return [...shared.people];
  const { publicFetch } = session;
  const notify = notifier({
    webId: session.webId,
    // A transport of its own: inboxes are remembered for a while per transport, and somebody may
    // have turned theirs on since the last share.
    fetch: (input, init) => publicFetch(input, init),
    ownStorageRoots: [session.storageUrl],
  });
  const content = noticeText(shared.name, shared.message);
  const told = await Promise.all(
    shared.people.map(async (webId) => {
      const { delivered } = await notify(webId, {
        ...shareNotification(shared.url, shared.role),
        content,
        actor: session.webId,
      }).catch(() => ({ delivered: false }));
      return delivered;
    }),
  );
  return shared.people.filter((_, index) => !told[index]);
}
