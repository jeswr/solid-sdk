// AUTHORED-BY Claude Opus 5.5
import { safeHttpIri } from "@jeswr/rdf-serialize";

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
