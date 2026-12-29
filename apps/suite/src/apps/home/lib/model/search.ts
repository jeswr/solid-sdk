// AUTHORED-BY Claude Opus 5.5
/**
 * The domain search box above Home's cards (03-home-permissions §6 `serverSearch`). With a search
 * service the query runs over the domain's classes on the server; without one it filters the cards
 * already loaded. Both paths end in the same card list, so the grid keeps one renderer.
 */

import type { TypedViewData } from "@jeswr/suite-ui";
import { type DomainItem, resourceUrl } from "./discovery";
import { classAliases, type DataCategory } from "./domains";

/** Case- and accent-insensitive comparison text. */
export function foldText(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en");
}

/** Every word of the query, folded; an empty query has no words. */
export function queryWords(query: string): string[] {
  return foldText(query).split(/\s+/).filter(Boolean);
}

/**
 * The text a viewer can see on a card: its title, data type and visible field values. Raw
 * identifiers never take part, so a query can't match text the card doesn't show.
 */
export function cardText(item: DomainItem, view: TypedViewData | undefined): string {
  const parts = [item.title, item.dataType?.label ?? ""];
  for (const property of view?.properties ?? []) parts.push(property.label, ...property.values);
  return foldText(parts.filter((part) => !/http/i.test(part)).join(" "));
}

/** True when every word of the query appears in the card's visible text. */
export function matchesFilter(
  item: DomainItem,
  view: TypedViewData | undefined,
  query: string,
): boolean {
  const words = queryWords(query);
  if (!words.length) return true;
  const text = cardText(item, view);
  return words.every((word) => text.includes(word));
}

/** The classes a domain's server search covers, with their legacy aliases, de-duplicated. */
export function domainSearchTypes(domain: DataCategory): string[] {
  const classes = domain.dataTypes.flatMap((type) => type.classes);
  return [...new Set(classes.flatMap((iri) => classAliases(iri)))];
}

/** Cards whose document is among the server's results; a result URL may name a fragment. */
export function serverMatches(
  items: readonly DomainItem[],
  urls: Iterable<string>,
): { items: DomainItem[]; unloaded: string[] } {
  const documents = new Set<string>();
  for (const url of urls) documents.add(resourceUrl(url));
  const loaded = new Set(items.map((item) => resourceUrl(item.url)));
  return {
    items: items.filter((item) => documents.has(resourceUrl(item.url))),
    unloaded: [...documents].filter((url) => !loaded.has(url)),
  };
}
