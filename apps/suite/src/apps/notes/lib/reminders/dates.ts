// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
export type ReminderPreset = "today" | "tomorrow" | "evening" | "week";

/** Calendar arithmetic in the user's time zone, including DST transitions. */
export function reminderPreset(preset: ReminderPreset, now: Date): Date {
  const date = new Date(now);
  if (preset === "today" && now.getHours() < 18) date.setHours(20, 0, 0, 0);
  else {
    date.setDate(date.getDate() + (preset === "week" ? (8 - date.getDay()) % 7 || 7 : 1));
    date.setHours(preset === "evening" ? 18 : 8, 0, 0, 0);
  }
  return date;
}

/** The quick choices that still make sense now, each with the time it stands for. */
export function reminderChoices(now: Date): { label: string; time: string; at: Date }[] {
  const presets: [ReminderPreset, string][] = [
    ["today", "Later today"],
    ["tomorrow", "Tomorrow morning"],
    ["evening", "Tomorrow evening"],
    ["week", "Next week"],
  ];
  return presets
    .map(([preset, label]) => ({ preset, label, at: reminderPreset(preset, now) }))
    .filter(({ preset, at }) => preset !== "today" || at.toDateString() === now.toDateString())
    .map(({ preset, label, at }) => ({
      label,
      time: `${preset === "week" ? `${days[at.getDay()]} ` : ""}${pad(at.getHours())}:${pad(at.getMinutes())}`,
      at,
    }));
}

const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (value: number) => String(value).padStart(2, "0");

const YEAR_AFTER = 180 * 86_400_000;

/** Stable English labels with local calendar dates and a 24-hour clock. The year shows once half a
 * year or more away, where the day and month alone could mean either. */
export function formatReminder(iso: string, now: Date): string {
  const date = new Date(iso);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day =
    date.toDateString() === now.toDateString()
      ? "Today"
      : date.toDateString() === tomorrow.toDateString()
        ? "Tomorrow"
        : `${days[date.getDay()]} ${date.getDate()} ${months[date.getMonth()]}${Math.abs(date.getTime() - now.getTime()) < YEAR_AFTER ? "" : ` ${date.getFullYear()}`}`;
  return `${day}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function reminderInput(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
