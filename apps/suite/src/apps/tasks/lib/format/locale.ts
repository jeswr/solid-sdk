// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "@/lib/dates";

/** Dates and times are shown in the reader's own format, never a fixed one. */
export function readerLocale(): string {
  return dateLocale() ?? new Intl.DateTimeFormat().resolvedOptions().locale;
}
/** Typed dates are read in English: the reader's format decides between 3/11 and 11/3. */
export function inputLocale(locale = readerLocale()): "en-GB" | "en-US" {
  return /^en-us\b/i.test(locale) ? "en-US" : "en-GB";
}
/** The time of day, such as 17:00 or 5:00 PM. */
export function formatTime(date: Date, locale = readerLocale()): string {
  return new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(date);
}
