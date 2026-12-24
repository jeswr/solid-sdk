// AUTHORED-BY Claude Opus 5.6
import type { WalletRecord } from "@jeswr/solid-wallet";
import type { CalendarEntry } from "@/apps/calendar/state/add-to-calendar";
import { cardType, issuerText } from "./card-types";
import { storedDay } from "./dates";

/** The line a pass file puts in the notes. */
const TIME = /^Time: (\d{2}:\d{2})$/m;
/**
 * What Calendar gets of a ticket: its name, its day and who issued it, never its number or code.
 * The hour of a ticket is that of the place it is for, which may be in another time zone, and a
 * calendar would move it. So it stands in the name of an entry for the whole day.
 */
export function ticketEntry(item: WalletRecord): CalendarEntry | undefined {
  if (!item.expires || !cardType(item).dated) return undefined;
  const time = TIME.exec(item.notes ?? "")?.[1];
  return {
    source: item.url,
    name: time ? `${item.name}, ${time}` : item.name,
    start: storedDay(item.expires),
    description: issuerText(item.issuerName),
  };
}
