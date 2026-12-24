// AUTHORED-BY Claude Opus 5.6
const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
const STEPS = [
  ["minute", 60],
  ["hour", 3600],
  ["day", 86_400],
] as const;

/** How long ago something happened, and its date once that is more than a week. */
export function formatAge(date: Date, now = Date.now()): string {
  const seconds = Math.round((date.getTime() - now) / 1000);
  const age = Math.abs(seconds);
  if (age < 60) return "Just now";
  if (age > 7 * 86_400) return new Intl.DateTimeFormat(undefined, DAY).format(date);
  const [unit, size] = age < 3600 ? STEPS[0] : age < 86_400 ? STEPS[1] : STEPS[2];
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
    Math.round(seconds / size),
    unit,
  );
}
