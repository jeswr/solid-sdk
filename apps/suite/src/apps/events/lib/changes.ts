// AUTHORED-BY Claude Opus 5.6
import type { EventData } from "@jeswr/solid-events";
import { hostOf, nameList, period } from "./format";

/** What a guest plans around. A change of anything else can wait until they open the event. */
export type WhenWhere = Pick<EventData, "startDate"> & {
  [Key in "endDate" | "location" | "address" | "onlineUrl"]?: EventData[Key] | undefined;
};
export const whenWhere = ({
  startDate,
  endDate,
  location,
  address,
  onlineUrl,
}: WhenWhere): WhenWhere => ({ startDate, endDate, location, address, onlineUrl });

export const placeOf = ({
  location,
  address,
}: {
  location?: string | undefined;
  address?: string | undefined;
}): string => [location, address].filter(Boolean).join(", ");

export interface Change {
  what: "time" | "place" | "online link";
  /** What it was before, in words; empty when there was none. */
  was: string;
}
/** What is different about when and where, with what it was. */
export function changesBetween(before: WhenWhere, now: WhenWhere): Change[] {
  const changes: Change[] = [];
  if (+before.startDate !== +now.startDate || before.endDate?.getTime() !== now.endDate?.getTime())
    changes.push({ what: "time", was: period(before as Pick<EventData, "startDate" | "endDate">) });
  if (placeOf(before) !== placeOf(now)) changes.push({ what: "place", was: placeOf(before) });
  if (before.onlineUrl !== now.onlineUrl)
    changes.push({ what: "online link", was: hostOf(before.onlineUrl) ?? "" });
  return changes;
}
/** "the time and place". */
export const changedText = (changes: readonly Change[]): string =>
  `the ${nameList(changes.map(({ what }) => what))}`;
