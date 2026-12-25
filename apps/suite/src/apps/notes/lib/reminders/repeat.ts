// AUTHORED-BY Claude Opus 5.6
/**
 * When a reminder comes round. A repeating one keeps its first time in the pod and works out the
 * others here, by the calendar of the reader's time zone: nothing is written when one passes, a
 * daily one stays at the same clock time when the clocks change, and one set for the 31st comes
 * on the last day of a shorter month.
 */
export const noteRepeats = ["daily", "weekly", "monthly", "yearly"] as const;
export type NoteRepeat = (typeof noteRepeats)[number];
export const repeatLabels: Record<NoteRepeat, string> = {
  daily: "Every day",
  weekly: "Every week",
  monthly: "Every month",
  yearly: "Every year",
};
const DAY = 86_400_000;
/** The longest any one round can take, so counting from here never starts too late. */
const LONGEST: Record<NoteRepeat, number> = {
  daily: DAY,
  weekly: 7 * DAY,
  monthly: 31 * DAY,
  yearly: 366 * DAY,
};

export interface ReminderTimes {
  reminder?: string | undefined;
  repeat?: NoteRepeat | undefined;
}

function round(first: Date, repeat: NoteRepeat, count: number): number {
  const date = new Date(first);
  if (repeat === "daily") date.setDate(date.getDate() + count);
  else if (repeat === "weekly") date.setDate(date.getDate() + 7 * count);
  else {
    const months = first.getMonth() + (repeat === "monthly" ? count : 12 * count);
    const last = new Date(first.getFullYear(), months + 1, 0).getDate();
    date.setMonth(months, Math.min(first.getDate(), last));
  }
  return date.getTime();
}

/** The latest time a reminder was due by `now`, and the next one after it. */
export function reminderRound(
  { reminder, repeat }: ReminderTimes,
  now: number,
): { last?: number; next?: number } {
  const first = Date.parse(reminder ?? "");
  if (!Number.isFinite(first)) return {};
  if (first > now) return { next: first };
  if (!repeat) return { last: first };
  const start = new Date(first);
  // An hour is lost where the clocks change, so the count starts one round early.
  let count = Math.max(0, Math.floor((now - first) / LONGEST[repeat]) - 1);
  while (round(start, repeat, count + 1) <= now) count += 1;
  return { last: round(start, repeat, count), next: round(start, repeat, count + 1) };
}

/** The time to show: the next one, or for a reminder that is over, when it was. */
export function reminderShown(times: ReminderTimes, now: number): string | undefined {
  const { last, next } = reminderRound(times, now);
  const time = next ?? last;
  return time === undefined ? undefined : new Date(time).toISOString();
}
