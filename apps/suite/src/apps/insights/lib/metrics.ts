// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { localeUnits, SPLIT, type Units } from "@/apps/health/lib/display-units";
import { convertUnit } from "@/apps/health/lib/units";
import { dateLocale } from "@/lib/dates";
import type { Measure } from "./sources";

/** How Insights talks about one kind of record. The phrases finish "On days …". */
export interface Metric {
  more: string;
  less: string;
  most: string;
  /** Said after a daily average. */
  daily: string;
  /**
   * Whether this is counted, so that a day without a record had none and a week is best told as a
   * total. For the rest, a day without a record is unknown.
   */
  total: boolean;
  /** What a day with a record had, for something counted: "with spending on 12". */
  some?: string;
  /**
   * Counted as it happens, so a quiet day right up to yesterday had none. Without this the records
   * may simply stop, as spending does at the last statement brought in.
   */
  current?: boolean;
  format(value: number): string;
  /** A difference, where that needs other words than the value itself. */
  amount?(value: number): string;
  /** What a chart counts in, where that isn't the stored unit: minutes, drawn as hours. */
  per?: number;
  /** Short, for a chart's axis. */
  axis(value: number): string;
}
const number = (value: number, digits = 0) =>
  value.toLocaleString(dateLocale(), { maximumFractionDigits: digits });
const counted = (one: string, many: string) => (value: number) => {
  const text = number(value, Math.abs(value) < 10 ? 1 : 0);
  return `${text} ${text === "1" ? one : many}`;
};
/** Minutes as people say them: "7 h 12 min". */
export function duration(minutes: number): string {
  const whole = Math.round(minutes);
  const [hours, rest] = [Math.floor(whole / 60), whole % 60];
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
/** Steps are a rough count, so their averages are told to the nearest ten. */
const steps = (value: number) => `${number(Math.round(value / 10) * 10)} steps`;
const money = (currency: string) => (amount: number) => {
  // Sums of pence leave a residue that would otherwise be told as "£0.00".
  const value = Math.round(amount * 100) / 100;
  return value.toLocaleString(dateLocale(), {
    style: "currency",
    currency,
    maximumFractionDigits: value < 100 ? 2 : 0,
    minimumFractionDigits: value < 100 && value % 1 ? 2 : 0,
  });
};

const METRICS: Record<string, Metric> = {
  "health.steps": {
    more: "you walk more",
    less: "you walk less",
    most: "you walk most",
    daily: " a day",
    total: false,
    format: steps,
    axis: (value) => number(value),
  },
  "health.sleep": {
    more: "you sleep longer",
    less: "you sleep less",
    most: "you sleep longest",
    daily: " a night",
    total: false,
    format: duration,
    per: 60,
    axis: (value) => `${number(value / 60, 1)} h`,
  },
  "health.heartRate": {
    more: "your heart rate is higher",
    less: "your heart rate is lower",
    most: "your heart rate is highest",
    daily: "",
    total: false,
    format: (value) => `${number(value)} bpm`,
    axis: (value) => number(value),
  },
  "journal.mood": {
    more: "your mood is better",
    less: "your mood is lower",
    most: "your mood is best",
    daily: "",
    total: false,
    format: (value) => `${number(value, 1)} out of 5`,
    amount: (value) => `${number(value, 1)} points`,
    axis: (value) => number(value, 1),
  },
  "music.listens": {
    more: "you play more music",
    less: "you play less music",
    most: "you play most music",
    daily: " a day",
    total: true,
    some: "music",
    format: counted("play", "plays"),
    axis: (value) => number(value, 1),
  },
  "tasks.completed": {
    more: "you finish more tasks",
    less: "you finish fewer tasks",
    most: "you finish most tasks",
    daily: " a day",
    total: true,
    some: "tasks finished",
    current: true,
    format: counted("task", "tasks"),
    axis: (value) => number(value, 1),
  },
  "calendar.events": {
    more: "your calendar is fuller",
    less: "your calendar is emptier",
    most: "your calendar is fullest",
    daily: " a day",
    total: true,
    some: "events",
    current: true,
    format: counted("event", "events"),
    axis: (value) => number(value, 1),
  },
};
/** A label within a sentence: "heart rate", and "spending (GBP)" with its currency as it is. */
export const inSentence = (label: string) =>
  label.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase());
function weight(unit: Units["weight"]): Metric {
  const per = convertUnit(1, unit === "st" ? "[stone_av]" : unit, "kg", "mass");
  const tell = (kg: number, change = false) => {
    if (unit !== "st") return `${number(kg / per, 1)} ${unit}`;
    // Round before splitting to carry 14 lb into the next stone as Health does.
    const stone = SPLIT.st.per * 10;
    const tenths = Math.round(convertUnit(kg, "kg", "lb", "mass") * 10);
    const pounds = `${number((tenths % stone) / 10, 1)} lb`;
    return change && tenths < stone ? pounds : `${number(Math.floor(tenths / stone))} st ${pounds}`;
  };
  return {
    more: "you weigh more",
    less: "you weigh less",
    most: "you weigh most",
    daily: "",
    total: false,
    per,
    format: tell,
    amount: (kg) => tell(kg, true),
    axis: (kg) => number(kg / per, unit === "st" ? 2 : 1),
  };
}
type MeasureLabel = Pick<Measure, "id" | "label" | "unit" | "weightUnit">;
export function metric(series: MeasureLabel): Metric {
  if (series.id === "health.weight")
    return weight(series.weightUnit ?? localeUnits(dateLocale()).weight);
  const known = METRICS[series.id];
  if (known) return known;
  if (series.id.startsWith("money.spending."))
    return {
      more: "you spend more",
      less: "you spend less",
      most: "you spend most",
      daily: " a day",
      total: true,
      some: "spending",
      format: money(series.unit),
      axis: (value) =>
        value.toLocaleString(dateLocale(), {
          style: "currency",
          currency: series.unit,
          maximumFractionDigits: 0,
        }),
    };
  const name = inSentence(series.label);
  return {
    more: `${name} is higher`,
    less: `${name} is lower`,
    most: `${name} is highest`,
    daily: "",
    total: false,
    format: (value) => `${number(value, 1)} ${series.unit}`,
    axis: (value) => number(value, 1),
  };
}
/** How a chart draws one kind of record: its values, its axis, and a point told in full. */
export function drawn(series: MeasureLabel) {
  const { per = 1, axis, format } = metric(series);
  return {
    of: (value: number) => value / per,
    axis: (value: number) => axis(value * per),
    value: (value: number) => format(value * per),
  };
}
