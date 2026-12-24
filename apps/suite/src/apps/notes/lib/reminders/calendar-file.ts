// AUTHORED-BY Claude Opus 5.6
import { exportICal } from "@/apps/calendar/lib/ics";
import { reminderInput } from "./dates";
import type { NoteRepeat } from "./repeat";

const QUARTER = 15 * 60_000;
const stamp = (time: number) => new Date(time).toISOString().replace(/\.\d+/, "");

/**
 * A reminder as a calendar file with an alarm. The calendar of a phone or computer reminds with
 * every tab closed, which a page can't.
 */
export function reminderCalendarFile(
  note: { url: string; title: string; reminderId?: string | undefined },
  { reminder, repeat }: { reminder: string; repeat?: NoteRepeat | undefined },
  now = Date.now(),
): string {
  const start = Date.parse(reminder);
  // A repeating one has the clock time without a zone, so it stays at that time all year.
  const local = (time: number) => `${reminderInput(new Date(time).toISOString())}:00`;
  const at = repeat ? local : stamp;
  const name = note.title || "Untitled note";
  return exportICal({
    events: [
      {
        uid: note.reminderId ?? note.url,
        dtstamp: stamp(now),
        name,
        start: at(start),
        end: at(start + QUARTER),
        ...(repeat ? { recurrence: { frequency: repeat.toUpperCase() } } : {}),
        reminders: [{ action: "DISPLAY", triggerOffset: "PT0S", description: name }],
      },
    ],
  });
}
