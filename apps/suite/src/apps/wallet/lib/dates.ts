// AUTHORED-BY Claude Opus 5.6

import type { WalletItemData } from "@jeswr/solid-wallet";
import { dateLocale } from "@/lib/dates";
import { type CardType, cardType } from "./card-types";

/**
 * Card dates are calendar days stored at midnight UTC. "Today" is the day where the person is,
 * so a card does not expire the evening before for someone west of Greenwich.
 */
const DAY = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");
/** The person's own calendar day, `YYYY-MM-DD`. */
export function localDay(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
/** The calendar day of a stored card date. */
export const storedDay = (date: Date) => date.toISOString().slice(0, 10);
export function daysUntil(date: Date, now: Date): number {
  return Math.round((Date.parse(storedDay(date)) - Date.parse(localDay(now))) / DAY);
}
/** `days` after a calendar day. */
export function addDays(day: string, days: number): string {
  return storedDay(new Date(Date.parse(day) + days * DAY));
}
/** The same date `years` later; 29 February becomes 28 February. */
export function addYears(day: string, years: number): string {
  const date = new Date(day);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + years);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return storedDay(date);
}
/**
 * The day a renewed card's years count from: the end of the old one, so that renewing early loses
 * nothing, or today when that has passed. An ID runs from the day it is issued, whatever was left.
 */
export function renewsFrom(type: CardType, expires: Date | undefined, now: Date): string {
  const today = localDay(now);
  const end = expires && type.group !== "id" ? storedDay(expires) : today;
  return end > today ? end : today;
}
/** "8 January 2027", in the person's own locale. */
export function longDate(date: Date, locale = dateLocale()): string {
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
/** "Fri 8 Jan". */
export function shortDate(date: Date, locale = dateLocale()): string {
  return date.toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}
const inDays = (days: number) =>
  days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;

/** A card's date in plain words; undefined when it has none. */
export function expiryText(
  item: Pick<WalletItemData, "expires" | "kind" | "tags" | "credential">,
  now: Date,
  locale = dateLocale(),
): string | undefined {
  if (!item.expires) return undefined;
  const days = daysUntil(item.expires, now);
  if (cardType(item).dated)
    return days < 0
      ? `Was ${longDate(item.expires, locale)}`
      : days === 0
        ? "Today"
        : days === 1
          ? "Tomorrow"
          : days <= 60
            ? `${shortDate(item.expires, locale)}, in ${days} days`
            : longDate(item.expires, locale);
  if (days < 0)
    return days === -1
      ? "Expired yesterday"
      : days >= -60
        ? `Expired ${-days} days ago`
        : `Expired ${longDate(item.expires, locale)}`;
  return `Expires ${days <= 60 ? inDays(days) : longDate(item.expires, locale)}`;
}
/** Whether a card has run out or is close enough to it that its owner should act. */
export function expiryAlert(
  item: Pick<WalletItemData, "expires" | "kind" | "tags" | "credential">,
  now: Date,
): "expired" | "soon" | undefined {
  const type = cardType(item);
  if (!item.expires || type.dated) return undefined;
  const days = daysUntil(item.expires, now);
  return days < 0 ? "expired" : days <= type.warnDays ? "soon" : undefined;
}
/** When to start renewing: ahead of the warning, but never in the past. */
export function renewalDay(type: CardType, expires: Date, now: Date): string {
  const today = localDay(now);
  const ideal = addDays(storedDay(expires), -type.warnDays);
  return ideal > today ? ideal : addDays(today, 1);
}
