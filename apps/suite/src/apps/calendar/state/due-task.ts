// AUTHORED-BY Claude Opus 5.5
import type { CalendarDate } from "../lib/model";

// Apart from task-due.ts, which needs React and Tasks: the browser extension also builds view.ts.
/** An open task with a due date, shown read-only on the calendar. */
export interface DueTask {
  url: string;
  title: string;
  projectTitle: string;
  /** "YYYY-MM-DD" for an all-day due date, otherwise the due instant. */
  due: CalendarDate;
  href: string;
}
