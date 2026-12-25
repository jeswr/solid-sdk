// AUTHORED-BY Claude Opus 5.6
/** Temperature, blood sugar, oxygen and height, and the units that they are asked and kept in. */
import { describe, expect, it } from "vitest";
import type { PodItem } from "../src/index.js";
import { measureText } from "../src/phrases.js";
import { make } from "./pod.js";
import { answer, holds, pay } from "./rows.js";

const measured = (title: string, unit: string, ...values: [at: string, value: number][]) =>
  make("health", title, {
    also: { type: "reading" },
    readings: { unit, values: values.map(([at, value]) => ({ at, value })) },
  });
const run = (title: string, date: string, metres: number, unit: "km" | "mi") =>
  make("health", title, {
    also: { type: "workout" },
    date,
    group: "Run",
    effort: { metres, seconds: 1800, unit },
  });
const metric: PodItem[] = [
  measured("Weight", "kg", ["2026-12-01T07:00:00Z", 72], ["2026-12-22T07:00:00Z", 70]),
  measured(
    "Body temperature",
    "°C",
    ["2026-12-20T08:00:00Z", 37.5],
    ["2026-12-21T08:00:00Z", 38.2],
  ),
  measured("Blood glucose", "mmol/L", ["2026-12-21T08:00:00Z", 5.6], ["2026-12-22T08:00:00Z", 6.1]),
  measured("Blood oxygen", "%", ["2026-12-22T08:00:00Z", 97]),
  measured("Height", "cm", ["2026-03-02T08:00:00Z", 172.5]),
  run("Morning run", "2026-12-20T08:00:00Z", 5000, "km"),
];

describe("what Health has measured", () => {
  // Ask knew only weight, blood pressure, heart rate, sleep and steps.
  holds(
    [
      ["What is my temperature?", "38.2 °C", "21 December"],
      ["What was my highest temperature?", "highest body temperature was 38.2 °C"],
      ["What was my temperature on Sunday?", "37.5 °C"],
      ["What's my blood sugar?", "6.1 mmol/L", "22 December"],
      ["What is my average blood glucose?", "5.9 mmol/L", "two readings"],
      ["What are my oxygen levels?", "97 %"],
      ["How tall am I?", "You are 172.5 cm tall", "2 March"],
      ["What's my height?", "172.5 cm"],
    ],
    metric,
  );
  it.each([
    "What's the temperature?",
    "What temperature is the oven?",
    "How tall is Bob?",
    "How tall is my desk?",
    "How much sugar do I have?",
    "What height is the shelf in my office?",
  ])("doesn't take a reading of the owner for an answer to “%s”", (question) => {
    expect(answer(question, metric).text).not.toMatch(/38\.2|172\.5|6\.1|97/u);
  });
});

describe("the unit that is asked for", () => {
  // "In stone" was a word that nothing in Health had, and "in kg" was taken to be the unit kept.
  holds(
    [
      ["How much do I weigh in stone?", "11 st 0.3 lb"],
      ["How much do I weigh in pounds?", "154.3 lb"],
      ["How much do I weigh in kg?", "70 kg"],
      ["How much weight have I lost in pounds?", "4.4 lb less"],
      ["How tall am I in feet?", "5 ft 7.9 in"],
      ["What is my temperature in Fahrenheit?", "100.8 °F"],
      ["How many miles did I run this month?", "3.1 mi"],
    ],
    metric,
  );
  const imperial = [
    measured("Weight", "st", ["2026-12-01T07:00:00Z", 160], ["2026-12-22T07:00:00Z", 154]),
    measured("Height", "ft", ["2026-03-02T08:00:00Z", 68]),
    run("Morning run", "2026-12-20T08:00:00Z", 5000, "mi"),
  ];
  holds(
    [
      ["How much do I weigh?", "Your weight was 11 st "],
      ["How much weight have I lost?", "11 st 6 lb", "6 lb less"],
      ["How much do I weigh in kg?", "69.9 kg"],
      ["How tall am I?", "5 ft 8 in"],
      ["What was my last run?", "3.1 mi in 30 minutes"],
      ["How many km did I run this month?", "5 km"],
    ],
    imperial,
  );
  it("never gives 14 pounds or 12 inches where that makes one more of the larger", () => {
    expect(measureText("st", 167.98)).toBe("12 st");
    expect(measureText("ft", 71.97)).toBe("6 ft");
    expect(measureText("st", 3)).toBe("3 lb");
    expect(measureText("ft", 0)).toBe("0 in");
  });
});

describe("a bill that is split between categories", () => {
  // Two halves on one day looked like two payments, so the bill was not a monthly one.
  const half = (date: string, group: string) =>
    pay("Merewick Energy", date, -30, { group, part: { payment: `urn:${date}` } });
  const items = ["2026-10-02", "2026-11-02", "2026-12-02"].flatMap((date) => [
    half(date, "Gas"),
    half(date, "Electricity"),
  ]);
  it("is one monthly bill of the whole amount", () => {
    const { text } = answer("What bills are coming up?", items);
    expect(text).toContain("Merewick Energy");
    expect(text).toContain("£60");
    expect(text).not.toContain("£30");
  });
});
