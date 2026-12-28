// AUTHORED-BY Claude Opus 5.6
/**
 * The assistant and the apps must do the same to a repeating event or task. Many made-up ones
 * are changed by both, and what each would then show is compared. No server is needed.
 */
import { asDate, type CalendarEvent, expandEvent } from "@jeswr/solid-scheduling/events";
import { afterEach, describe, expect, it } from "vitest";
import {
  changeSeries,
  type SeriesChange,
} from "../../../packages/solid-mcp/src/everyday/series.js";
import { nextDue } from "../../../packages/solid-mcp/src/everyday/task-repeat.js";
import { planSeriesEdit } from "../../suite/src/apps/calendar/state/editing.js";
import {
  nextOccurrence,
  type RecurrenceRule as TaskRule,
} from "../../suite/src/apps/tasks/lib/model/recurrence.js";

/** The same made-up cases every run (mulberry32). */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const whole = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  const pick = <T>(values: readonly T[]) => values[whole(0, values.length - 1)] as T;
  return { whole, pick, chance: (part: number) => next() < part };
}

const ZONES = ["Europe/London", "America/New_York", "Australia/Lord_Howe", "UTC"];
const WEEK = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const DAY = 86_400_000;
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

function shown(
  change: { series: CalendarEvent | null; split?: CalendarEvent | undefined },
  zone: string,
) {
  return [change.series, change.split]
    .flatMap((event) =>
      event ? expandEvent(event, new Date("2026-06-01"), new Date("2029-06-01"), zone) : [],
    )
    .map((one) => [one.name, String(one.start), String(one.end)].join(" | "))
    .sort();
}

describe("a change to a repeating event", () => {
  it("shows the same as the Calendar app's own", () => {
    const { whole, pick, chance } = random(20261224);
    let compared = 0;
    for (let round = 0; round < 600; round++) {
      const zone = pick(ZONES);
      const allDay = chance(0.3);
      const at = Date.UTC(2027, whole(0, 11), whole(1, 28), whole(0, 23), pick([0, 15, 30]));
      const frequency = pick(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const);
      const limit = pick(["none", "count", "until"] as const);
      const series: CalendarEvent = {
        name: "series",
        start: allDay ? iso(at) : new Date(at),
        end: allDay ? iso(at + whole(1, 3) * DAY) : new Date(at + whole(1, 30) * 900_000),
        timeZone: allDay ? undefined : zone,
        uid: "uid",
        recurrence: {
          frequency,
          interval: whole(1, 3),
          ...(frequency === "WEEKLY" && chance(0.4) ? { byDay: [pick(WEEK), pick(WEEK)] } : {}),
          ...(limit === "count" ? { count: whole(2, 12) } : {}),
          ...(limit === "until"
            ? { until: allDay ? iso(at + 200 * DAY) : new Date(at + 200 * DAY) }
            : {}),
        },
      };
      const all = expandEvent(series, asDate(series.start), new Date(at + 900 * DAY), zone);
      if (all.length < 2) continue;
      if (chance(0.4))
        (series.recurrence as { exceptDate?: unknown }).exceptDate = [pick(all).start];
      const left = expandEvent(series, asDate(series.start), new Date(at + 900 * DAY), zone);
      const one = left[whole(0, Math.min(left.length - 1, 8))];
      if (!one) continue;
      const by = whole(-3, 3) * DAY + (allDay ? 0 : whole(-4, 4) * 1_800_000);
      const move = (date: string | Date) =>
        typeof date === "string" ? iso(Date.parse(date) + by) : new Date(+date + by);
      const edited = chance(0.25)
        ? null
        : { ...one, name: "changed", start: move(one.start), end: one.end && move(one.end) };
      for (const which of ["this", "following", "all"] as const) {
        let app: ReturnType<typeof planSeriesEdit>;
        try {
          app = planSeriesEdit(series, one.start, edited, which, zone);
        } catch (error) {
          // It gives up when a date that was taken out moves to a clock time that is skipped.
          expect(String(error)).toMatch(/Local time does not exist/);
          continue;
        }
        const ours: SeriesChange = changeSeries(series, one.start, edited, which, zone);
        expect(shown(ours, zone), `round ${round} ${which}`).toEqual(
          shown({ series: app.original, split: app.created }, zone),
        );
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(1200);
  });
});

describe("the next date of a repeating task", () => {
  const own = process.env.TZ;
  afterEach(() => {
    if (own === undefined) delete process.env.TZ;
    else process.env.TZ = own;
  });

  it("is the one the Tasks app gives on a device in that zone", () => {
    const { whole, pick, chance } = random(7);
    const days = [
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ] as const;
    for (let round = 0; round < 1500; round++) {
      const zone = pick(ZONES);
      process.env.TZ = zone;
      const allDay = chance(0.5);
      const due = allDay
        ? new Date(2027, whole(0, 11), whole(1, 31))
        : new Date(Date.UTC(2027, whole(0, 11), whole(1, 31), whole(0, 23), pick([0, 30])));
      const local = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
      const frequency = pick(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const);
      const interval = whole(1, 4);
      const rule: TaskRule = { frequency, interval };
      if (frequency === "WEEKLY" && chance(0.6))
        rule.byDay = [...new Set([pick(days), pick(days)])];
      if (frequency === "MONTHLY") {
        if (chance(0.4)) rule.byMonthDay = whole(1, 31);
        else if (chance(0.6)) {
          rule.byDay = [pick(days)];
          rule.bySetPos = pick([-1, 1, 2, 3, 4, 5]);
        }
      }
      if (chance(0.3)) {
        const end = new Date(+due + whole(1, 120) * DAY);
        rule.until = chance(0.5) ? iso(+end) : end;
      }
      const app = nextOccurrence(rule, due, due, allDay);
      const { byDay, byMonthDay, bySetPos, until } = rule;
      const ours = nextDue(
        {
          rule: {
            frequency,
            interval,
            until,
            byDay: (byDay ?? []).map((day) => WEEK[days.indexOf(day)] as (typeof WEEK)[number]),
            byMonthDay: byMonthDay === undefined ? [] : [byMonthDay],
          },
          position: bySetPos,
        },
        allDay ? local : due,
        zone,
      );
      const said =
        app && allDay
          ? `${app.getFullYear()}-${String(app.getMonth() + 1).padStart(2, "0")}-${String(app.getDate()).padStart(2, "0")}`
          : app;
      expect(ours, `round ${round} ${zone} ${local} ${JSON.stringify(rule)}`).toEqual(said);
    }
  });
});
