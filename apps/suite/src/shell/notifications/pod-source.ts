// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  createInboxManager,
  createInboxReader,
  type InboxNotification,
  type InboxReader,
  inboxNotificationDate,
  notificationKind,
  projectInbox,
  shareDetails,
  withAbortSignal,
} from "@jeswr/pod-access/notify";
import { sharedItemsFromInbox } from "@jeswr/suite-sdk/shared";
import { sharedItemPage } from "../../lib/app-item";
import { invitationRoomTarget as invitationRoom } from "../../lib/chat-invitation-room";
import { chatPage } from "../../lib/chat-link";
// AUTHORED-BY GPT-6.3 Astra
import { coHostHref, eventInvitationHref } from "../../lib/event-invitation";
import { watchLive } from "../../lib/live-watch";
import { encodeRef } from "../../lib/refs";
import { ANNOUNCED_QUERY } from "../../lib/shared/announced";
import { onInboxChange } from "../../lib/shared/inbox-change";
import {
  type NotificationCleaner,
  type NotificationSource,
  type OlderNotifications,
  type SuiteNotification,
  UNDATED,
} from "../lib/notifications-model";
import { askedBefore } from "../share/asked-before";
import type { BlockedSenders } from "./blocked-senders";

const presentation = {
  share: { kind: "shared", title: "A resource was shared with you" },
  assignment: { kind: "task", title: "A task was assigned to you" },
  mention: { kind: "comment", title: "You were mentioned in a comment" },
  // An access request is an Offer too, and names no object here.
  invitation: { kind: "shared", title: "You have a new invitation or request" },
  other: { kind: "system", title: "New inbox notification" },
} as const;

function actorLabel(webId: string): string {
  try {
    return new URL(webId).hostname || "Unknown sender";
  } catch {
    return "Unknown sender";
  }
}

/** What an Offer invites to, when it is something the suite can open. */
function invitationOf(
  object: string | undefined,
  storageUrl?: string,
): { title: string; href: string } | undefined {
  if (!object) return undefined;
  const cohost = coHostHref(object);
  if (cohost) return { title: "You were invited to co-host an event", href: cohost };
  const event = eventInvitationHref(object);
  if (event) return { title: "You were invited to an event", href: event };
  try {
    return {
      title: "You were invited to a room",
      href: `/chat/r/${encodeRef(invitationRoom(object, storageUrl))}`,
    };
  } catch {
    return undefined;
  }
}

function notificationHref(
  notification: InboxNotification,
  storageUrl?: string,
): string | undefined {
  const kind = notificationKind(notification);
  const object = kind === "mention" ? notification.target : notification.object;
  if (!object) return undefined;
  try {
    if (kind === "assignment") return `/tasks/inbox?task=${encodeRef(object)}`;
    const page = chatPage(object, storageUrl) ?? sharedItemPage(object, storageUrl);
    if (page) return page;
    const document = new URL(object);
    document.hash = "";
    // The same references used by Drive and shell search; encodeRef permits only http(s).
    const href = `/drive/${document.pathname.endsWith("/") ? "f" : "p"}/${encodeRef(document.href)}`;
    // Outside the user's storage the address is the sender's choice: Drive keeps that mark, so it
    // is requested only when the user opens it.
    return storageUrl && document.href.startsWith(storageUrl) ? href : `${href}?${ANNOUNCED_QUERY}`;
  } catch {
    return undefined;
  }
}

/** An answer to nothing that was asked for here: it says only that somebody sent one. */
const UNKNOWN_ANSWER = "Someone answered a request for access";

/**
 * An owner's answer to a request for access. Anyone could have sent it, so what it says is repeated
 * only when this person did ask for this item here; it then opens the page they asked from.
 * Otherwise an approval opens Drive's page for an announced item, like a share.
 */
function answerOf(
  notification: InboxNotification,
  webId: string,
  storageUrl?: string,
): { title: string; href?: string } | undefined {
  const { type, target } = notification;
  if ((type !== "Accept" && type !== "Reject") || !notification.object) return undefined;
  const asked = target ? askedBefore(webId).find(({ url }) => url === target) : undefined;
  if (asked)
    return {
      title:
        type === "Reject"
          ? "Your request for access was declined"
          : `You can now open ${notification.summary?.trim() || "something you asked for"}`,
      href: asked.page,
    };
  const href =
    type === "Accept" && target
      ? notificationHref({ ...notification, object: target }, storageUrl)
      : undefined;
  return { title: UNKNOWN_ANSWER, ...(href ? { href } : {}) };
}

function suiteNotification(
  notification: InboxNotification,
  webId: string,
  now: number,
  storageUrl?: string,
): SuiteNotification {
  const type = notificationKind(notification);
  const answer = answerOf(notification, webId, storageUrl);
  const invitation =
    type === "invitation" ? invitationOf(notification.object, storageUrl) : undefined;
  const kind = answer ? "shared" : presentation[type].kind;
  // A share names the thing in its summary or on its first line; the sharer's message follows.
  const [shared] = type === "share" ? sharedItemsFromInbox([notification]) : [];
  const content = notification.content?.trim();
  const body =
    shared && !shareDetails(notification)?.name
      ? content?.split("\n").slice(1).join("\n").trim()
      : content;
  const title = shared
    ? `“${shared.name}” was shared with you`
    : answer?.title ||
      notification.summary?.trim() ||
      (invitation?.title ?? presentation[type].title);
  // When it arrived, as far as anyone but the sender can tell; never a date in the future.
  const date = Date.parse(inboxNotificationDate(notification, now) ?? "");
  const href = answer
    ? answer.href
    : type === "invitation"
      ? invitation?.href
      : notificationHref(notification, storageUrl);
  return {
    id: notification.url,
    kind,
    title,
    ...(type === "mention" ? { category: "direct-mention" } : {}),
    ...((notification.target ?? notification.object)
      ? {
          target: {
            id: (notification.target ?? notification.object) as string,
            title,
          },
        }
      : {}),
    ...(body ? { body } : {}),
    ...(href ? { href } : {}),
    // Undated items are stable across refreshes, sort last, and show no time in the tray.
    createdAt: new Date(Number.isFinite(date) ? date : UNDATED),
    read: false,
    // Inbox actors are sender assertions, not verified identities. Never read their profiles
    // or project inbox content into the separate, actionable access-request source.
    ...(notification.actor
      ? { actor: { name: actorLabel(notification.actor), webId: notification.actor } }
      : {}),
  };
}

/** The inbox without what blocked people sent. Nothing is removed from the inbox itself. */
function withoutBlocked(reader: InboxReader, blocked: BlockedSenders): InboxReader {
  return {
    ...reader,
    async list(...request) {
      const items = await reader.list(...request);
      if (!items.some(({ actor }) => actor)) return items;
      const isBlocked = await blocked();
      return items.filter(({ actor }) => !actor || !isBlocked(actor));
    },
  };
}

function withoutRequests(reader: InboxReader): InboxReader {
  return {
    ...reader,
    list: async (...request) =>
      (await reader.list(...request)).filter(
        (item) => item.object || notificationKind(item) !== "invitation",
      ),
  };
}

/** How many notifications the tray shows at first, and how many more each time. */
export const TRAY_PAGE = 50;

/** One reader/discovery cache per authenticated session; disposal fences late responses. */
export function createPodNotificationSource({
  webId,
  storageUrl,
  fetch: authenticatedFetch,
  blocked,
  requestsElsewhere = false,
  clock,
  live = true,
}: {
  webId: string;
  storageUrl?: string;
  fetch: typeof globalThis.fetch;
  /** People whose notifications are left out, by the sender the tray would name. */
  blocked?: BlockedSenders;
  /**
   * Requests for access have a source of their own, which knows when one was answered. An Offer
   * that names nothing is one of those, so it is left out here.
   */
  requestsElsewhere?: boolean;
  clock?: () => number;
  /** False when live updates are turned off, whatever the server offers. */
  live?: boolean;
}): NotificationSource & { dispose(): void } {
  const lifetime = new AbortController();
  const fetch = withAbortSignal(authenticatedFetch, lifetime.signal);
  let cut: "items" | "bytes" | undefined;
  const open = () => {
    // Each refresh reads only inbox children this reader has not read (#600 F11).
    const inbox = createInboxReader({
      fetch,
      remember: true,
      newestFirst: true,
      onTruncated: (_listed, _read, by) => {
        cut = by;
      },
      ...(clock ? { clock } : {}),
    });
    const wanted = requestsElsewhere ? withoutRequests(inbox) : inbox;
    return { inbox, reader: blocked ? withoutBlocked(wanted, blocked) : wanted };
  };
  let { inbox, reader } = open();
  // A reader remembers for a while that there is no inbox, or that there was one.
  lifetime.signal.addEventListener(
    "abort",
    onInboxChange(() => {
      ({ inbox, reader } = open());
    }),
  );
  let shown = TRAY_PAGE;
  let older: OlderNotifications | undefined;
  const now = clock ?? Date.now;
  const manager = (storage: string) =>
    createInboxManager({ webId, storageRoots: [storage], fetch, clock: now });
  return {
    id: "pod-inbox",
    older: () => older,
    showOlder() {
      shown += TRAY_PAGE;
    },
    ...(storageUrl
      ? {
          cleaner: {
            find: async (isRead, signal) =>
              (await manager(storageUrl))?.findOld({ isRead, now: now(), signal }) ?? {
                urls: [],
                truncated: false,
              },
            clear: async (urls, signal) =>
              (await manager(storageUrl))?.clear(urls, { signal }) ?? {
                cleared: [],
                kept: [...urls],
              },
          } satisfies NotificationCleaner,
        }
      : {}),
    ...(storageUrl && live
      ? {
          live: true,
          subscribe(onChange: () => void) {
            const watch = () =>
              watchLive({ storageUrl, fetch, topic: () => inbox.inbox(webId), onChange });
            let stop = watch();
            const forget = onInboxChange(() => {
              stop();
              stop = watch();
            });
            return () => {
              forget();
              stop();
            };
          },
        }
      : {}),
    async list(requestSignal) {
      const signal = AbortSignal.any([lifetime.signal, requestSignal]);
      signal.throwIfAborted();
      cut = undefined;
      const found = await projectInbox({
        reader,
        webId,
        signal,
        // One more than is shown tells whether there are more.
        limit: shown + 1,
        normalise(notification) {
          let key = notification.url;
          if (notificationKind(notification) === "invitation" && notification.object) {
            try {
              // Sender, summary and body are poster claims: only Offers that read the same
              // collapse, so a forged newer Offer for a room never replaces another (#600 F14).
              key = JSON.stringify([
                invitationRoom(notification.object, storageUrl),
                notification.actor ?? "",
                notification.summary?.trim() ?? "",
                notification.content?.trim() ?? "",
              ]);
            } catch {
              // Keep malformed notifications in the tray without an actionable room link.
            }
          }
          return { key, value: suiteNotification(notification, webId, now(), storageUrl) };
        },
      });
      const more = found.length > shown || cut === "items";
      older = more || cut ? { more, overflowing: cut === "bytes" } : undefined;
      return found.slice(0, shown);
    },
    dispose() {
      lifetime.abort();
    },
  };
}
