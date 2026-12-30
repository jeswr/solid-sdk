// AUTHORED-BY GPT-6.3 Astra
export const WEEK = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface CalendarRule {
  frequency: "weekdays" | "days" | "weeks" | "monthly" | "daily" | "weekly" | "none" | "other";
  weekdays?: number[] | undefined;
  interval?: number | undefined;
}

export function ruleText({ frequency, weekdays, interval }: CalendarRule) {
  switch (frequency) {
    case "weekdays":
      return `FREQ=WEEKLY;BYDAY=${weekdays?.map((day) => WEEK[day - 1]).join(",")}`;
    case "days":
      return `FREQ=DAILY;INTERVAL=${interval}`;
    case "weeks":
      return `FREQ=WEEKLY;INTERVAL=${interval}`;
    case "monthly":
      return "FREQ=MONTHLY";
    default:
      return "";
  }
}
export function ruleLabel({
  frequency,
  weekdays,
  interval,
  date,
}: CalendarRule & { date?: string }) {
  if (frequency === "weekdays")
    return new Intl.ListFormat("en-GB").format(
      (weekdays as number[]).map((day) => DAYS[day - 1] as string),
    );
  if (frequency === "monthly")
    return date ? `Monthly on day ${Number(date.slice(8))}` : "Monthly by date";
  return `Every ${interval} ${interval === 1 ? frequency.slice(0, -1) : frequency}`;
}
export function readRule(rule: string): CalendarRule {
  if (rule === "FREQ=MONTHLY") return { frequency: "monthly" };
  const match = /^FREQ=(DAILY|WEEKLY);INTERVAL=([1-9]\d{0,4})$/.exec(rule);
  if (match)
    return { frequency: match[1] === "DAILY" ? "days" : "weeks", interval: Number(match[2]) };
  const prefix = "FREQ=WEEKLY;BYDAY=";
  if (rule.startsWith(prefix)) {
    const weekdays = rule
      .slice(prefix.length)
      .split(",")
      .map((day) => WEEK.indexOf(day) + 1);
    if (!weekdays.includes(0) && new Set(weekdays).size === weekdays.length)
      return { frequency: "weekdays", weekdays };
  }
  return { frequency: "other" };
}
