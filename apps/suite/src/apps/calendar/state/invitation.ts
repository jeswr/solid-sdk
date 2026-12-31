// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { encodeRef } from "../../../lib/refs";
import { entryDocumentName } from "./add-to-calendar";

/** The invitation subject the suite writes. A calendar file can give an event any UID.
 * Keep this check local so opening Calendar doesn't load the Events repository. */
export function invitationDocument(uid: string | undefined): string | undefined {
  if (!uid || uid.length > 2000 || uid.includes("?") || !URL.canParse(uid)) return undefined;
  const event = new URL(uid);
  if (
    event.href !== uid ||
    !/^https?:$/.test(event.protocol) ||
    event.username ||
    event.password ||
    event.hash !== "#it" ||
    !/\/events\/[^/]+\/[^/]+$/.test(event.pathname)
  )
    return undefined;
  event.hash = "";
  return event.href;
}

/** Only a local entry made for this exact subject can lead back to an invitation. */
export function linkedInvitation(
  { url, uid }: { url: string; uid: string | undefined },
  storageUrl: string,
): string | undefined {
  const invitation = invitationDocument(uid);
  if (
    !invitation ||
    !podScopedUrl(storageUrl, url) ||
    /[?#]/.test(url) ||
    !url.endsWith(`/${entryDocumentName(uid as string)}`)
  )
    return undefined;
  return invitation;
}

export function guestInvitationDocument(
  entry: { url: string; uid: string | undefined },
  storageUrl: string,
): string | undefined {
  const invitation = linkedInvitation(entry, storageUrl);
  if (!invitation || podScopedUrl(storageUrl, invitation)) return undefined;
  return invitation;
}

export function invitationHref(
  entry: { url: string; uid: string | undefined },
  storageUrl: string,
): string | undefined {
  const invitation = guestInvitationDocument(entry, storageUrl);
  if (!invitation) return undefined;
  return `/events?${new URLSearchParams({ show: "invited", invitation: encodeRef(invitation) })}`;
}

/** An invitation the signed-in account may host. Ownership is checked again on the document. */
export function hostedInvitation(
  entry: { url: string; uid: string | undefined },
  storageUrl: string,
): string | undefined {
  const document = linkedInvitation(entry, storageUrl);
  return document && podScopedUrl(new URL("events/", storageUrl).href, document);
}
