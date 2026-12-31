// AUTHORED-BY GPT-6.3 Astra
import { array, date, periodOrdered, record, requireValid, text } from "./validation";

export interface Timing {
  /** The complete cadence in words for a backup with explicit clock times. */
  code?: { text: string };
  repeat: {
    period?: number;
    periodUnit?: string;
    dayOfWeek?: string[];
    timeOfDay: string[];
    boundsPeriod?: { start?: string; end?: string };
  };
}
export const FHIR_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** Snapshot data fields once. Only a complete, representable repeat may drive reminders. */
export function readTiming(value: unknown, restoring = false): Timing {
  const code = "INVALID_BUNDLE";
  const check = (ok: boolean) => requireValid(ok, code, "Unsupported medication timing");
  const timing = record(value, ["repeat"], ["code"], code);
  let cadence: string | undefined;
  if (timing.code !== undefined) {
    const description = record(timing.code, ["text"], [], code);
    check(text(description.text));
    cadence = description.text as string;
  }
  const r = record(
    timing.repeat,
    ["timeOfDay"],
    ["period", "periodUnit", "frequency", "boundsPeriod", "dayOfWeek"],
    code,
  );
  const times = array(r.timeOfDay, code);
  check(
    times.length > 0 &&
      times.length <= 24 &&
      times.every((t) => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d:00$/.test(t)) &&
      new Set(times).size === times.length,
  );
  const repeat: Timing["repeat"] = { timeOfDay: times as string[] };
  if (r.boundsPeriod !== undefined) {
    const { start, end } = record(r.boundsPeriod, [], ["start", "end"], code);
    check(
      (start !== undefined || end !== undefined) &&
        (start === undefined || date(start)) &&
        (end === undefined || date(end)) &&
        (!start || !end || periodOrdered(start, end)),
    );
    repeat.boundsPeriod = {
      ...(start ? { start: start as string } : {}),
      ...(end ? { end: end as string } : {}),
    };
  }
  // R4 timeOfDay carries the clock times. Do not emit a second, conflicting
  // period or frequency. An older Health backup can carry both.
  const legacy = r.period !== undefined || r.periodUnit !== undefined || r.frequency !== undefined;
  check(!legacy || (restoring && !cadence));
  if (r.dayOfWeek !== undefined) {
    const days = array(r.dayOfWeek, code);
    check(
      days.length > 0 &&
        days.every((d) => FHIR_DAYS.includes(d as string)) &&
        new Set(days).size === days.length,
    );
    check(
      !cadence &&
        (!legacy || (r.frequency === undefined && r.period === 1 && r.periodUnit === "wk")),
    );
    repeat.dayOfWeek = days as string[];
  } else if (legacy) {
    check(
      Number.isInteger(r.period) &&
        Number(r.period) >= 1 &&
        Number(r.period) <= 99999 &&
        (r.periodUnit === "d" ||
          r.periodUnit === "wk" ||
          (r.periodUnit === "mo" && r.period === 1)) &&
        (r.frequency === undefined || r.frequency === times.length),
    );
    repeat.period = r.period as number;
    repeat.periodUnit = r.periodUnit as string;
  }
  return cadence ? { code: { text: cadence }, repeat } : { repeat };
}
