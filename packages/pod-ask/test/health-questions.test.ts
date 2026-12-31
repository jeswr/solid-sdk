// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import { jabs, medicines, readings, workouts } from "../src/answers/health.js";
import { Calendar } from "../src/calendar.js";
import { Claims } from "../src/claims.js";
import { Corpus } from "../src/corpus.js";
import type { PodItem } from "../src/index.js";
import { read } from "../src/reading.js";
import { make, options } from "./pod.js";

// Exercise the Health answerers before a generic full-text answer can take over.
const context = (text: string, items: readonly PodItem[]) => {
  const corpus = new Corpus(items, new Calendar(options.now, options.timeZone), options.owner);
  const reading = read(text, corpus);
  return { corpus, reading, claims: new Claims(reading) };
};
const tablet = (title: string, fields: Partial<PodItem> = {}, facts: Record<string, string> = {}) =>
  make("health", title, { ...fields, also: { type: "medication", ...facts } });
const question = (text: string, ...items: PodItem[]) => medicines(context(text, items))?.text;
const zinc = tablet("Zinc", { schedule: [] });
const iron = tablet("Iron", { schedule: [] }, { repeats: "every Sunday", times: "08:00" });
describe("what the medicine record can support", () => {
  it("keeps dates when directions were never supplied", () => {
    expect(question("Do I take zinc?", zinc)).toBe("Health has Zinc.");
    expect(question("Do I take zinc?", tablet("Zinc", {}, { started: "2027-02-01" }))).toContain(
      "starting",
    );
    expect(question("Do I take zinc?", tablet("Zinc", {}, { ends: "2026-02-01" }))).toContain(
      "until",
    );
    expect(question("What medication do I take?", zinc, iron)).toContain("two current medications");
    expect(question("Which tablets are due tomorrow?", zinc, iron)).toContain(
      "no dose due tomorrow",
    );
  });
  it("distinguishes a date-only log from an exact time", () => {
    const pill = tablet("Zinc", {
      doses: [
        { at: "2026-12-23", taken: true },
        { at: "2026-12-22", taken: false },
      ],
    });
    expect(question("When did I last take zinc?", pill)).toMatch(/as taken today.*December\.$/);
    expect(question("Did I skip zinc yesterday?", pill)).toContain("Marked as skipped");
    expect(question("When did I last take zinc yesterday?", pill)).toContain(
      "no dose of Zinc marked as taken yesterday",
    );
    expect(question("Have I ever taken zinc?", pill)).toBeUndefined();
  });
  it("counts no marks and a single unmarked dose without inferring earlier misses", () => {
    const pill = tablet("Zinc", {
      schedule: [{ at: "2026-12-22T08:00Z", state: "missed" }],
      doses: [{ at: "2026-12-22T12:30Z", taken: false }],
    });
    expect(question("Have I missed a dose of zinc?", pill)).toContain("Not marked");
    expect(question("Have I taken zinc?", pill)).toContain("no dose of Zinc marked");
    expect(question("How many times did I take zinc?", pill)).toContain(
      "no dose of Zinc marked as taken",
    );
    expect(question("How many times did I take zinc yesterday?", pill)).toContain(
      "marked as taken yesterday",
    );
    expect(question("Did I take zinc this week?", pill)).toContain("none of 1 dose due");
  });
  it("answers a repeating weekday separately from a specific calendar date", () => {
    const daily = tablet("Drops", {}, { repeats: "every day" });
    const variable = tablet(
      "Spray",
      { schedule: [{ at: "2026-12-28T10:00Z", state: "later" }] },
      { repeats: "Mon, Wed and Fri" },
    );
    expect(question("What medicines do I take on Mondays?", variable, iron)).toBe(
      "Due on Monday 28 December: Spray at 10:00.",
    );
    expect
      .soft(question("What medicines do I take every Monday?", variable, iron))
      .toContain("Mon, Wed and Fri");
    expect
      .soft(question("What medicines do I take every Sunday?", variable, iron))
      .toContain("every Sunday");
    expect(question("What medicines do I take every Monday?", iron, zinc)).toContain(
      "no medication",
    );
    expect(question("What medicines do I take every Monday?", iron)).toContain("no dose of Iron");
    expect(question("What medicines do I take every Sunday?", daily, iron)).toContain("two");
    expect(question("What medication do I take in the morning?", iron)).toContain("Iron");
  });
  it("respects an open start and a time of day outside the forecast", () => {
    const tabletWithMarks = tablet("Zinc", {
      doses: [{ at: "2026-12-22T18:00Z", taken: true }],
      schedule: [{ at: "2026-12-22T18:00Z", state: "taken" }],
    });
    const asked = context("Did I take zinc?", [tabletWithMarks]);
    expect(
      medicines({
        ...asked,
        reading: { ...asked.reading, period: { to: "2026-12-22", label: "before today" } },
      })?.text,
    ).toContain("all 1 dose due");
    expect(question("Which medication do I take in the morning next month?", iron)).toContain(
      "Iron",
    );
  });
  it("keeps a final answered medicine distinct from an open dose", () => {
    const ended = tablet(
      "Drops",
      { schedule: [], doses: [{ at: "2026-10-01", taken: true }] },
      { ends: "2026-10-01" },
    );
    expect(question("What's my next dose?", ended, iron)).toMatch(/no later dose/);
  });
});
describe("dates and units in Health records", () => {
  const vaccine = (date?: string) =>
    make("health", "Flu", { ...(date ? { date } : {}), also: { type: "immunisation" } });
  it("lists undated vaccines and never treats a future one as a completed jab", () => {
    expect(
      jabs(context("What jabs have I had?", [vaccine(), vaccine("2026-10-01"), vaccine()]))?.text,
    ).toContain("three immunisations");
    const later = make("health", "Hepatitis A", {
      date: "2027-01-01",
      also: { type: "immunisation" },
    });
    expect(jabs(context("Have I had my hepatitis B jab?", [later]))?.text).toMatch(
      /^Health has no immunisation called .hepatitis B.\.$/,
    );
    const booking = make("event", "Flu jab", { start: "2026-12-30T13:00Z" });
    expect(jabs(context("When is my flu jab?", [vaccine(), booking]))).toBeUndefined();
  });
  const measurement = (unit: string, daily = false) =>
    make("health", "Weight", {
      also: { type: "reading" },
      readings: { unit, daily, values: [{ at: "2026-12-22", value: 65 }] },
    });
  it("leaves a missing measurement out of both a summary and a specific answer", () => {
    const none = make("health", "Weight", { also: { type: "reading" } });
    expect(readings(context("My latest readings", [none]))).toBeUndefined();
    expect(readings(context("My weight", [none]))).toBeUndefined();
    expect(readings(context("My latest readings", [none, measurement("kg")]))?.text).toContain(
      "65 kg",
    );
  });
  it("never infers a conversion, an activity, or a trend from a daily total", () => {
    const only = measurement("kg", true);
    expect(readings(context("My weight in feet", [only]))?.text).not.toContain("ft");
    expect(readings(context("How has my weight changed?", [only]))).toBeUndefined();
    expect(readings(context("My weight last night", [only]))?.text).toContain("only by the day");
    expect(readings(context("My weight after sleep", [only]))).toBeUndefined();
    expect(readings(context("What was the latest weight in kilograms?", [only]))).toBeUndefined();
  });
});
describe("workouts with missing or partial details", () => {
  const run = (name: string, effort?: PodItem["effort"]) =>
    make("health", name, {
      date: "2026-12-21",
      group: "Run",
      ...(effort ? { effort } : {}),
      also: { type: "workout" },
    });
  const answer = (q: string, ...items: PodItem[]) => workouts(context(q, items))?.text;
  it("leaves out an unreliable pace or distance", () => {
    const short = run("Loop");
    const timed = run("Track", { seconds: 600 });
    const ungrouped = make("health", "Home", { date: "2026-12-20", also: { type: "workout" } });
    expect(answer("What was my last workout?", ungrouped)).toContain("Home");
    expect(answer("What was my fastest run?", short)).toBeUndefined();
    expect(answer("How many runs have I done?", short, timed)).toContain("10 minutes");
    expect(answer("How many runs have I done?", short, run("Hill"))).not.toContain("in all");
    const week = answer("When did I run this week?", short, timed);
    expect.soft(week).toContain("Loop");
    expect.soft(week).toContain("Track");
    expect(week).not.toContain("one run");
  });
  it("matches a named long run only when the record says long", () => {
    expect(answer("What was my long run?", run("Loop"))).toBeUndefined();
    expect(answer("What was my long run?", run("Long run"))).toContain("Long run");
  });
});
