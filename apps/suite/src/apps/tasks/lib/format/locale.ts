// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "@/lib/dates";

/** Dates and times are shown in the reader's own format, never a fixed one. */
export function readerLocale(): string {
  browserLocale ??= new Intl.DateTimeFormat().resolvedOptions().locale;
  return dateLocale() ?? browserLocale;
}
/** Building a formatter costs far more than using it, and a long list shows thousands of dates. */
const formatters = new Map<string, Intl.DateTimeFormat>();
let browserLocale: string | undefined;
/**
 * A moment as the reader's clock and calendar show it. The formatter keeps no zone of its own, so
 * a computer that changes time zone while Tasks is open goes on showing the right time.
 */
export function formatLocal(
  date: Date,
  locale: string,
  options: Omit<Intl.DateTimeFormatOptions, "timeZone" | "timeZoneName">,
): string {
  if (Number.isNaN(date.getTime())) return String(date);
  const key = `${locale} ${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
    formatters.set(key, formatter);
  }
  const shown = new Date(date);
  shown.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  shown.setUTCHours(date.getHours(), date.getMinutes(), date.getSeconds());
  return formatter.format(shown);
}
/** Typed dates are read in English: the reader's format decides between 3/11 and 11/3. */
export function inputLocale(locale = readerLocale()): "en-GB" | "en-US" {
  return /^en-us\b/i.test(locale) ? "en-US" : "en-GB";
}
/** For a date field: dates typed and shown in English, on the clock chosen in Settings. */
export function fieldLocale(input: "en-GB" | "en-US" = inputLocale()): string {
  const clock = /-hc-(h\d\d)\b/.exec(dateLocale() ?? "")?.[1];
  return clock ? `${input}-u-hc-${clock}` : input;
}
/** The time of day, such as 17:00 or 5:00 PM. */
export function formatTime(date: Date, locale = readerLocale()): string {
  return formatLocal(date, locale, { timeStyle: "short" });
}
