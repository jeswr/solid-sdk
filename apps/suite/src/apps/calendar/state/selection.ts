// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { decodeRef, encodeRef } from "../../../lib/refs";
import { type CalendarDate, expandEvent } from "../lib/model";
import { calendarHolding, decodeEventRef, storedEvent } from "./editing";
import { importedEvent } from "./imported";
import { type CalendarAccount, eventContainer } from "./repository";
import type { SharedRow } from "./shared-calendars";
import type { CalendarInfo, Occurrence } from "./view";

/** The open event in an address: `event` names its document, `at` which repeat of it. */
export const SELECTION_PARAMS = ["event", "at"] as const;
const startText = (start: CalendarDate) =>
  typeof start === "string" ? start : start.toISOString();

/** The same address with the event opened, or with none. */
export function selectionHref(
  href: string,
  occurrence: Pick<Occurrence, "url" | "data"> | undefined,
): string {
  const url = new URL(href);
  for (const name of SELECTION_PARAMS) url.searchParams.delete(name);
  if (occurrence) {
    url.searchParams.set("event", encodeRef(occurrence.url));
    if (occurrence.data.recurrence) url.searchParams.set("at", startText(occurrence.data.start));
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
/** Whether the address already names this occurrence. */
export function isSelected(
  occurrence: Occurrence | undefined,
  ref: string,
  at: string | null,
): boolean {
  if (!occurrence || encodeRef(occurrence.url) !== ref) return false;
  return !at || startText(occurrence.data.start) === at;
}
/** The calendar on the list of other people's that an address leads into, opened or not. */
export function sharedRow(rows: readonly SharedRow[], ref: string): SharedRow | undefined {
  try {
    const url = decodeRef(ref);
    return rows.find((row) => podScopedUrl(eventContainer(row.url), url, { allowRoot: false }));
  } catch {
    return undefined;
  }
}
/** Read the event an address names; undefined when it, or that repeat of it, is gone. */
export async function loadSelection(
  account: CalendarAccount,
  calendars: readonly CalendarInfo[],
  ref: string,
  at: string | null,
  zone: string,
): Promise<Occurrence | undefined> {
  const [document] = decodeRef(ref).split("#");
  const imported = calendars.find((c) => c.imported && c.url === document);
  const url = imported ? decodeRef(ref) : decodeEventRef(ref, account.storageUrl, calendars);
  const calendar = imported ?? (calendarHolding(calendars, url) as CalendarInfo);
  const item = await (imported
    ? importedEvent(account, imported, url)
    : storedEvent(calendar.shared?.reader ?? account, url));
  if (!item) return undefined;
  let data: Occurrence["data"] | undefined = item.data;
  if (at && item.data.recurrence) {
    const from = new Date(at);
    data = expandEvent(item.data, from, new Date(+from + 1), zone).find(
      (event) => +new Date(event.start) === +from,
    );
  }
  return data && { ...item, data, id: JSON.stringify([url, data.start]), calendar };
}
const SOURCES = [
  ["trips", "in Trips"],
  ["events", "in Events"],
] as const;
/** The app an entry was added from, told by where in the person's own storage its source is. */
export function entrySource(
  uid: string | undefined,
  storageUrl: string,
): { label: string; href: string } | undefined {
  if (!uid?.startsWith(storageUrl)) return undefined;
  const [folder] = uid.slice(storageUrl.length).split("/");
  const found = SOURCES.find(([name]) => name === folder);
  return found && { label: found[1], href: `/${found[0]}` };
}
