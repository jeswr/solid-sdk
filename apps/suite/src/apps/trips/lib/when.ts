// AUTHORED-BY Claude Opus 5.6
/** How Trips writes dates and times: a booking's own clock, in words people use. */
import {
  bookingMinutes,
  isAllDay,
  type Reservation,
  type Trip,
  type TripDay,
  type TripMoment,
} from "@jeswr/solid-trips";

const DAY = 86_400_000;
const noon = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00Z`);
const style = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  return (date: string) => format.format(noon(date)).replace(",", "");
};
/** "Fri 8 Jan". */
export const shortDay = style({ weekday: "short", day: "numeric", month: "short" });
/** "Friday 8 January". */
export const longDay = style({ weekday: "long", day: "numeric", month: "long" });
const dayMonth = style({ day: "numeric", month: "long" });
const fullDate = style({ day: "numeric", month: "long", year: "numeric" });
/** "8 to 11 January 2027", leaving out whatever the two ends share. */
export function dateRange(start: string, end: string): string {
  if (start === end) return fullDate(start);
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${fullDate(start)} to ${fullDate(end)}`;
  const from =
    start.slice(0, 7) === end.slice(0, 7) ? String(Number(start.slice(8))) : dayMonth(start);
  return `${from} to ${fullDate(end)}`;
}
/** The person's own calendar day. */
export function localDay(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
const daysFrom = (from: string, to: string) => Math.round((+noon(to) - +noon(from)) / DAY);
/** "In 16 days", "Tomorrow", "Day 2 of 4"; nothing once a trip is over. */
export function countdown(trip: Pick<Trip, "startDate" | "endDate">, today: string) {
  if (today > trip.endDate) return undefined;
  const away = daysFrom(today, trip.startDate);
  if (away > 1) return `In ${away} days`;
  if (away === 1) return "Tomorrow";
  if (trip.startDate === trip.endDate) return "Today";
  return `Day ${1 - away} of ${daysFrom(trip.startDate, trip.endDate) + 1}`;
}
/** "09:30", on the clock of wherever it happens. A date alone has no time to show. */
export function clock(value: string | undefined): string | undefined {
  return value && !isAllDay(value) ? value.slice(11, 16) : undefined;
}
/** "2 h 45 min". */
export function duration(item: Pick<Reservation, "kind" | "start" | "end">): string | undefined {
  const minutes = bookingMinutes(item);
  if (!minutes) return undefined;
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}
/** "3 nights". */
export function nights(item: Pick<Reservation, "start" | "end">): string | undefined {
  const count = item.start && item.end ? daysFrom(item.start, item.end) : 0;
  return count > 0 ? `${count} night${count === 1 ? "" : "s"}` : undefined;
}
/** How many calendar days later something ends, for "arrives 06:40, the next day". */
export function daysLater(item: Pick<Reservation, "start" | "end">): number {
  return item.start && item.end ? Math.max(0, daysFrom(item.start, item.end)) : 0;
}
const offset = (value: string | undefined) =>
  /(?:Z|[+-]\d{2}:\d{2})$/.exec(value?.slice(10) ?? "")?.[0];
/** The clocks at the two ends differ, so the times alone would mislead. */
export function changesClocks(item: Pick<Reservation, "start" | "end">): boolean {
  const [from, to] = [offset(item.start), offset(item.end)].map((value) =>
    value === "Z" ? "+00:00" : value,
  );
  return !!from && !!to && from !== to;
}
/** When something happens. A time without a zone is taken as the person's own, for want of better. */
export function instant(value: string): Date {
  return new Date(isAllDay(value) ? `${value.slice(0, 10)}T00:00:00` : value);
}
export interface Upcoming {
  moment: TripMoment;
  /** Under way: a journey between its ends, or a table being sat at. */
  now: boolean;
}
/** The first thing that has not happened yet, or the journey the person is on. */
export function upcoming(days: readonly TripDay[], at: Date): Upcoming | undefined {
  for (const day of days)
    for (const moment of day.moments) {
      const { item, phase } = moment;
      const value = (phase === "start" ? item.start : item.end) as string;
      const time = instant(value);
      // A date alone stays next until its day is over.
      if (isAllDay(value) ? +time + DAY > +at : time > at) return { moment, now: false };
      const holds = item.kind !== "LodgingReservation" && item.kind !== "RentalCarReservation";
      if (holds && item.end && !isAllDay(item.end) && instant(item.end) > at)
        return { moment, now: true };
    }
  return undefined;
}
