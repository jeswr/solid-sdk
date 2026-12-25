// AUTHORED-BY Claude Opus 5.6
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { encodeRef } from "../../../lib/refs";
import { entryDocumentName } from "./add-to-calendar";

/** Where the Events app keeps an event in its host's pod: `events/<id>/<document>`. */
const EVENT_PATH = /\/events\/[^/]+\/[^/]+$/;

/**
 * The invitation, in the Events app, that an entry in the person's calendar came from; opening it
 * there also brings the entry up to date. Undefined for anything else. An event from a calendar
 * file says its `uid` itself, so only an entry that the suite made for that `uid` counts.
 */
export function invitationHref(
  entry: { url: string; uid: string | undefined },
  storageUrl: string,
): string | undefined {
  const { url, uid } = entry;
  if (!uid || !url.endsWith(`/${entryDocumentName(uid)}`) || !URL.canParse(uid)) return undefined;
  const event = new URL(uid);
  event.hash = "";
  if (
    !/^https?:$/.test(event.protocol) ||
    event.search ||
    !EVENT_PATH.test(event.pathname) ||
    podScopedUrl(storageUrl, event.href)
  )
    return undefined;
  return `/events?${new URLSearchParams({ show: "invited", invitation: encodeRef(event.href) })}`;
}
