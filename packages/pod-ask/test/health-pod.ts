// AUTHORED-BY Claude Opus 5.6
/** What an invented Health app has recorded, with sums that are easy to check. "Now" is Wednesday 23 December 2026, 18:30. */
import type { PodDue, PodItem } from "../src/index.js";
import { make } from "./pod.js";

const medication = (title: string, also: Record<string, string>, rest: Partial<PodItem> = {}) =>
  make("health", title, { also: { type: "medication", ...also }, ...rest });
const marks = (...at: string[]) =>
  at.map((mark) => {
    const [when = "", due] = mark.replace("!", "").split(" for ");
    return { at: when, taken: !mark.startsWith("!"), ...(due ? { due } : {}) };
  });
/** "21T08 taken": a time of this December and what became of it. */
const due = (...times: string[]) =>
  times.map((time) => {
    const [at = "", state] = time.split(" ");
    return { at: `2026-12-${at}:00:00Z`, state: state as PodDue["state"] };
  });

export const medications: readonly PodItem[] = [
  medication(
    "Iron",
    { dose: "1 tablet", repeats: "every day", times: "08:00, 20:00", started: "2026-12-01" },
    {
      text: "With orange juice.",
      doses: marks(
        ...["18", "19", "20", "21"].flatMap((day) => [
          `2026-12-${day}T08:05:00Z for 2026-12-${day}T08:00:00Z`,
          `2026-12-${day}T20:05:00Z for 2026-12-${day}T20:00:00Z`,
        ]),
        "2026-12-22T08:10:00Z for 2026-12-22T08:00:00Z",
        "!2026-12-22T20:15:00Z for 2026-12-22T20:00:00Z",
        "2026-12-23T08:02:00Z for 2026-12-23T08:00:00Z",
        "not a moment",
      ),
      schedule: [
        ...["18", "19", "20", "21"].flatMap((day) => due(`${day}T08 taken`, `${day}T20 taken`)),
        ...due("22T08 taken", "22T20 skipped", "23T08 taken", "23T20 later"),
        ...due("24T08 later", "24T20 later"),
        { at: "2026-12-25", state: "later" },
      ],
    },
  ),
  medication(
    "Vitamin D",
    { dose: "2 drops", repeats: "every day", times: "08:00", started: "2026-11-01" },
    { schedule: due("23T08 due", "24T08 later") },
  ),
  medication(
    "Vitamin B12",
    { repeats: "every Sunday", times: "09:30" },
    { schedule: [{ at: "2026-12-27T09:30:00Z", state: "later" }] },
  ),
  medication(
    "Loratadine",
    { dose: "10 mg", repeats: "as needed" },
    { text: "For hay fever.", doses: marks("2026-12-16T10:20:00Z") },
  ),
  medication("Amoxicillin", {
    dose: "1 capsule",
    repeats: "every day",
    times: "09:00",
    started: "2026-10-01",
    ends: "2026-10-08",
  }),
];
export const conditions: readonly PodItem[] = [
  make("health", "Low iron", {
    date: "2026-10-31",
    text: "Test again in the spring.",
    also: { type: "condition" },
  }),
  make("health", "Hay fever", { date: "2016-05-14", also: { type: "condition" } }),
  make("health", "Migraine", { also: { type: "condition" } }),
];
export const immunisations: readonly PodItem[] = [
  make("health", "Flu", { date: "2026-10-12", also: { type: "immunisation" } }),
  make("health", "Hepatitis A", { date: "2024-02-08", also: { type: "immunisation" } }),
  make("health", "Typhoid", { also: { type: "immunisation" } }),
];
const reading = (
  title: string,
  unit: string,
  daily: boolean,
  values: NonNullable<PodItem["readings"]>["values"],
) => make("health", title, { also: { type: "reading" }, readings: { unit, daily, values } });
const HOUR = 3600;
export const series: readonly PodItem[] = [
  reading("Steps", "steps", true, [
    { at: "2026-11-30", value: 4000 },
    { at: "2026-12-20", value: 12_000 },
    { at: "2026-12-21", value: 6000 },
    { at: "2026-12-22", value: 9000 },
    { at: "2026-12-23", value: 1500 },
  ]),
  reading("Heart rate", "bpm", false, [
    { at: "2026-12-21T07:00:00Z", value: 60 },
    { at: "2026-12-22T07:00:00Z", value: 64 },
  ]),
  reading("Sleep", "s", true, [
    { at: "2026-12-21", value: 8 * HOUR },
    { at: "2026-12-22", value: 6 * HOUR },
    { at: "2026-12-23", value: 7 * HOUR + 60 },
  ]),
  reading("Weight", "kg", false, [
    { at: "2026-10-31T09:22:00Z", value: 75 },
    { at: "2026-12-02T07:19:00Z", value: 74.2 },
    { at: "2026-12-20", value: 74.2 },
    { at: "2026-12-23T07:08:00Z", value: 73.4 },
    { at: "not a moment", value: 1 },
  ]),
  reading("Blood pressure", "mmHg", false, [
    { at: "2026-11-08T19:40:00Z", value: 120, second: 80 },
    { at: "2026-11-22T19:40:00Z", value: 116, second: 76 },
    { at: "2026-12-20T19:40:00Z", value: 113, second: 72 },
  ]),
];
const workout = (
  title: string,
  date: string,
  group: string,
  effort?: { metres?: number; seconds?: number },
) =>
  make("health", title, { date, group, also: { type: "workout" }, ...(effort ? { effort } : {}) });
export const efforts: readonly PodItem[] = [
  workout("Harbour loop", "2026-12-20T09:00:00Z", "Run", { metres: 5000, seconds: 1800 }),
  workout("Common", "2026-12-08T09:00:00Z", "Run", { metres: 3000, seconds: 900 }),
  workout("Canal path", "2026-11-29T09:00:00Z", "Run", { metres: 10_000, seconds: 4000 }),
  workout("Treadmill", "2026-11-28T09:00:00Z", "Run", { seconds: 600 }),
  workout("Seaside ride", "2026-11-14T09:00:00Z", "Ride", { metres: 20_000 }),
  workout("Stretching", "2026-11-10T09:00:00Z", "Yoga"),
];
export const healthPod: readonly PodItem[] = [
  ...medications,
  ...conditions,
  ...immunisations,
  ...series,
  ...efforts,
];
