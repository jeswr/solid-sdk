// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { MouseEvent } from "react";
import { encodeRef } from "@/lib/refs";

/** A list with or without its reading pane. Preserve search terms and any other filters. */
export function listAddress(pathname: string, params: URLSearchParams, iri?: string): string {
  const query = new URLSearchParams(params);
  if (iri) query.set("t", encodeRef(iri));
  else query.delete("t");
  return pathname + (query.size ? `?${query}` : "");
}

/** Only the query changes. Next follows the history API without loading the page again. */
export function updateListAddress(href: string, how: "push" | "replace") {
  if (href === window.location.pathname + window.location.search) return;
  if (how === "replace") window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
}

/** Leave opening in another tab or window to the browser. */
export const plainClick = (event: MouseEvent) =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey;

/**
 * Where the person is in the list they last looked at: which conversations it shows, in order, and
 * where to put them back. The list and the open conversation both read it, also when a phone
 * shows them on pages of their own. Kept in memory only, and gone with the tab.
 */
interface ListPlace {
  /** The list's own address, without an open conversation. */
  href: string;
  rows: readonly string[];
  /** The conversation opened last, or the one that took its place. */
  current?: string | undefined;
  scroll: number;
  /** Set while a conversation is open on its own page; the list takes it up when it is back. */
  away: boolean;
}
let place: ListPlace = { href: "", rows: [], scroll: 0, away: false };
/** A conversation a key just asked for: its page may not be here before the next key. */
let coming: { iri: string; until: number } | undefined;
/** What the keys do in the open conversation; the list hands them on. */
let reader: ((key: string) => boolean) | undefined;

const scroller = () => document.querySelector(".suite-main") ?? document.scrollingElement;

export function showRows(href: string, rows: readonly string[]): void {
  place = place.href === href ? { ...place, rows } : { href, rows, scroll: 0, away: false };
}
/** Called as a conversation opens on its own page. */
export function leaveList(iri: string): void {
  place = { ...place, current: iri, scroll: scroller()?.scrollTop ?? 0, away: true };
}
/** The conversation to go back to in this list, once after it was left. */
export function placeToRestore(href: string): string | undefined {
  return place.away && place.href === href ? place.current : undefined;
}
export function restored(row: HTMLElement | undefined): void {
  place = { ...place, away: false };
  if (!row) return;
  const main = scroller();
  if (main) main.scrollTop = place.scroll;
  // Scrolls on only when the row isn't in view there.
  row.focus();
}
export function neighbour(iri: string, step: 1 | -1): string | undefined {
  const index = place.rows.indexOf(iri);
  return index < 0 ? undefined : place.rows[index + step];
}
/** The conversation on screen changed without going back to the list. */
export function nowReading(iri: string): void {
  place = { ...place, current: iri };
}
/** Takes a conversation out of the list and gives the one that takes its place. */
export function without(iri: string): string | undefined {
  const next = neighbour(iri, 1) ?? neighbour(iri, -1);
  place = { ...place, rows: place.rows.filter((row) => row !== iri), current: next };
  return next;
}

export function setComing(iri: string | undefined): void {
  coming = iri === undefined ? undefined : { iri, until: Date.now() + 2000 };
}
export const comingNext = () => (coming && coming.until > Date.now() ? coming.iri : undefined);

export function setReader(run: ((key: string) => boolean) | undefined): void {
  reader = run;
}
export const readerKey = (key: string) => reader?.(key) ?? false;
