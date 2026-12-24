// AUTHORED-BY Claude Opus 5.6
import { dateLocale } from "../../../../lib/dates";

/** Calendar days between two instants in the viewer's own time zone. */
function daysApart(from: Date, to: Date): number {
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((day(to) - day(from)) / 86_400_000);
}

/**
 * When a conversation's latest message was sent, short enough for a list: the time today,
 * "Yesterday", the weekday within a week, then the date (with its year once that has passed).
 */
export function shortWhen(at: Date, now: Date, locale = dateLocale()): string {
  const days = daysApart(at, now);
  // A clock slightly ahead of this one still reads as today.
  if (days <= 0) return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return at.toLocaleDateString(locale, { weekday: "short" });
  return at.toLocaleDateString(
    locale,
    at.getFullYear() === now.getFullYear()
      ? { day: "numeric", month: "short" }
      : { day: "numeric", month: "short", year: "numeric" },
  );
}
