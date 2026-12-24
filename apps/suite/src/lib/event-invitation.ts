// AUTHORED-BY Claude Opus 5.6
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { MAX_ROOM_URL_LENGTH } from "./chat-invitation-room";

/**
 * The page where a guest reads and answers the event an inbox Offer names, or undefined when it
 * names something else. Events keeps each one in `…/events/<id>/index.ttl`, in the organiser's
 * pod. The sender chooses the address, so only a plain one of a bounded length is accepted. Free
 * of the Events model, which the always-loaded shell must not load.
 */
export function eventInvitationHref(value: string): string | undefined {
  if (value.length > MAX_ROOM_URL_LENGTH || safeHttpIri(value) !== value) return undefined;
  const url = new URL(value);
  if (url.username || url.password || value.includes("?")) return undefined;
  if (url.hash && url.hash !== "#it") return undefined;
  if (!/\/events\/[^/]+\/index\.ttl$/.test(url.pathname)) return undefined;
  url.hash = "";
  return `/events/view?${new URLSearchParams({ event: url.href })}`;
}
