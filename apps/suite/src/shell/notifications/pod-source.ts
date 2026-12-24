// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  createInboxReader,
  type InboxNotification,
  notificationKind,
  projectInbox,
  withAbortSignal,
} from "@jeswr/pod-access/notify";
import { invitationRoomTarget as invitationRoom } from "../../lib/chat-invitation-room";
import { eventInvitationHref } from "../../lib/event-invitation";
import { encodeRef } from "../../lib/refs";
import { ANNOUNCED_QUERY } from "../../lib/shared/announced";
import {
  type NotificationSource,
  type SuiteNotification,
  UNDATED,
} from "../lib/notifications-model";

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

function suiteNotification(
  notification: InboxNotification,
  storageUrl?: string,
): SuiteNotification {
  const type = notificationKind(notification);
  const invitation =
    type === "invitation" ? invitationOf(notification.object, storageUrl) : undefined;
  const { kind } = presentation[type];
  const title = invitation?.title ?? presentation[type].title;
  const published = Date.parse(notification.published ?? "");
  const body = notification.content?.trim();
  const href =
    type === "invitation" ? invitation?.href : notificationHref(notification, storageUrl);
  return {
    id: notification.url,
    kind,
    title: notification.summary?.trim() || title,
    ...(type === "mention" ? { category: "direct-mention" } : {}),
    ...((notification.target ?? notification.object)
      ? {
          target: {
            id: (notification.target ?? notification.object) as string,
            title: notification.summary?.trim() || title,
          },
        }
      : {}),
    ...(body ? { body } : {}),
    ...(href ? { href } : {}),
    // Undated items are stable across refreshes, sort last, and show no time in the tray.
    createdAt: new Date(Number.isFinite(published) ? published : UNDATED),
    read: false,
    // Inbox actors are sender assertions, not verified identities. Never read their profiles
    // or project inbox content into the separate, actionable access-request source.
    ...(notification.actor
      ? { actor: { name: actorLabel(notification.actor), webId: notification.actor } }
      : {}),
  };
}

/** One reader/discovery cache per authenticated session; disposal fences late responses. */
export function createPodNotificationSource({
  webId,
  storageUrl,
  fetch: authenticatedFetch,
  clock,
}: {
  webId: string;
  storageUrl?: string;
  fetch: typeof globalThis.fetch;
  clock?: () => number;
}): NotificationSource & { dispose(): void } {
  const lifetime = new AbortController();
  const fetch = withAbortSignal(authenticatedFetch, lifetime.signal);
  // Each refresh reads only inbox children this reader has not read (#600 F11).
  const reader = createInboxReader({ fetch, remember: true, ...(clock ? { clock } : {}) });
  return {
    id: "pod-inbox",
    async list(requestSignal) {
      const signal = AbortSignal.any([lifetime.signal, requestSignal]);
      signal.throwIfAborted();
      return projectInbox({
        reader,
        webId,
        signal,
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
          return { key, value: suiteNotification(notification, storageUrl) };
        },
      });
    },
    dispose() {
      lifetime.abort();
    },
  };
}
