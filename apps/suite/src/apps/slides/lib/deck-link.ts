// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";

const DECK_PARAM = "deck";
/** A link that opens Slides on one presentation. */
export function deckHref(url: string): string {
  return `/slides?${new URLSearchParams({ [DECK_PARAM]: url })}`;
}
/** The presentation a link asks for, from the page's query; null when there is none. */
export function deckFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get(DECK_PARAM);
  return value && safeHttpIri(value) === value ? value : null;
}
/** Whether an address has the layout Slides gives a presentation: a file directly in `slides/`. */
export function isDeckAddress(url: string): boolean {
  const { pathname, search, hash } = new URL(url);
  // `deckFromSearch` turns away an address that isn't a safe IRI.
  return !search && !hash && safeHttpIri(url) === url && /\/slides\/[^/]+\.ttl$/.test(pathname);
}
/**
 * Whether a link may be followed. A presentation outside the reader's own server must be at a
 * public https address, so a link can't make their browser ask something on their own network.
 */
export function mayOpenDeck(
  session: Pick<PodSession, "mode" | "storageUrl">,
  url: string,
): boolean {
  return (
    new URL(url).origin === new URL(session.storageUrl).origin ||
    (session.mode === "demo" && isDemoAddress(url)) ||
    isPublicHttpsUrl(url)
  );
}
