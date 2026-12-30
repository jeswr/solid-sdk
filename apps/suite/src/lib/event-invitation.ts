// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
  if (url.pathname.includes("/hosted/events/") && !hosted(value, "event")) return undefined;
  if (!/\/events\/[^/]+\/index\.ttl$/.test(url.pathname)) return undefined;
  url.hash = "";
  return `/events/view?${new URLSearchParams({ event: url.href })}`;
}

// A lexical check only. The Events page verifies the storage boundary and
// account by public discovery before offering a credentialled read.
function hosted(value: string, kind: "event" | "brief") {
  if (value.length > MAX_ROOM_URL_LENGTH || safeHttpIri(value) !== value) return false;
  const url = new URL(value);
  if (url.href !== value || value.includes("./")) return false;
  const match =
    /^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/(?:[A-Za-z0-9._~-]+\/)*hosted\/events\/[\w-]{22,128}\/(index\.ttl|hosting\/[\w-]{22,128}\/brief\.ttl)$/.exec(
      value,
    );
  return !!match && (match[1] === "index.ttl") === (kind === "event");
}
export function coHostHref(value: string): string | undefined {
  if (hosted(value, "brief")) return `/events?${new URLSearchParams({ cohost: value })}`;
  return undefined;
}
