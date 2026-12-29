// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
/** Date-only strings are civil dates; Date instances are instants. End dates are exclusive. */
export type CalendarDate = Date | string;
export const WEEKDAYS = {
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
  SU: "Sunday",
} as const;
export type Weekday = keyof typeof WEEKDAYS;
/** The numbered weekdays a monthly invitation can name, in iCalendar notation. */
export type MonthlyWeekday = `${1 | 2 | 3 | 4 | -1}${Weekday}`;
export const isMonthlyWeekday = (day: string): day is MonthlyWeekday =>
  /^(?:[1-4]|-1)(?:MO|TU|WE|TH|FR|SA|SU)$/.test(day);
export interface RecurrenceRule {
  frequency: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval?: number | undefined;
  count?: number | undefined;
  until?: CalendarDate | undefined;
  byDay?: (Weekday | MonthlyWeekday)[] | undefined;
  byMonthDay?: number[] | undefined;
  byMonth?: number[] | undefined;
  exceptDate?: CalendarDate[] | undefined;
}
export interface Reminder {
  triggerOffset?: string | undefined;
  triggerTime?: Date | undefined;
}
export interface CalendarEvent {
  name: string;
  start: CalendarDate;
  end?: CalendarDate | undefined;
  /** IANA zone for wall-clock recurrence; absent events use the caller's zone. */
  timeZone?: string | undefined;
  location?: string | undefined;
  description?: string | undefined;
  inCalendar?: string | undefined;
  uid?: string | undefined;
  recurrence?: RecurrenceRule | undefined;
  reminders?: Reminder[] | undefined;
  /**
   * For a new document split off a series (this occurrence, the following ones, or a move):
   * the series document whose objects the model cannot show (a Place node or IRI location)
   * the new document copies. Never read from or written to RDF itself.
   */
  retainFrom?: string | undefined;
}
export interface Calendar {
  title: string;
  color?: string | undefined;
}
export interface StoredItem<T> {
  url: string;
  etag: string | null;
  data: T;
}
