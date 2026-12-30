// AUTHORED-BY Claude Opus 5.6
/**
 * Alice's last four months, for the demo only. Every number comes from one seeded generator, so
 * the same clock always gives the same sample. A resumed seed relies on that.
 */
import { storyDates } from "@/lib/demo-pod/story/facts";
import type { DiaryDraft } from "../lib/data/diary";
import type { DoseLogInput } from "../lib/data/doses";
import type { ClinicalKind, RecordDraft } from "../lib/data/records";
import { diaryDay, localZone, shift } from "../lib/diary-time";
import type { Measurement } from "../lib/model";

export const SAMPLE_DAYS = 120;
const MINUTE = 60_000;
function generator(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  /** Roughly normal, never more than three either way. */
  const noise = () => (next() + next() + next() + next() + next() + next() - 3) * 1.41;
  return { next, noise };
}
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** A local clock time on the day `ago` days before `now`. */
function at(now: Date, ago: number, hour: number, minute = 0): Date {
  const time = shift(now, -ago);
  time.setHours(hour, minute, 0, 0);
  return time;
}
const weekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6;

export interface Place {
  name: string;
  lat: number;
  long: number;
  /** Metres above the sea, and how hilly it is. */
  base: number;
  hills: number;
  /** How far the loop wanders from a circle, and how squashed it is. */
  bends: readonly [number, number, number];
  squash: number;
}
export const PLACES = [
  {
    name: "Harbour loop",
    lat: 52.4781,
    long: 1.7512,
    base: 4,
    hills: 3,
    bends: [0.18, 0.1, 0.05],
    squash: 0.55,
  },
  {
    name: "Merewick Common",
    lat: 52.4893,
    long: 1.7304,
    base: 18,
    hills: 14,
    bends: [0.1, 0.22, 0.08],
    squash: 0.9,
  },
  {
    name: "Canal path",
    lat: 52.4702,
    long: 1.7189,
    base: 6,
    hills: 2,
    bends: [0.26, 0.04, 0.1],
    squash: 0.28,
  },
  {
    name: "Beach and back",
    lat: 52.4954,
    long: 1.7588,
    base: 2,
    hills: 6,
    bends: [0.08, 0.05, 0.16],
    squash: 0.18,
  },
] as const satisfies readonly Place[];
export interface SampleRun {
  id: string;
  name: string;
  start: Date;
  km: number;
  place: Place;
  /** Minutes per kilometre. */
  pace: number;
}
/** Where Alice ran on her weekend away with Carol. */
const GHENT: Place = {
  name: "Along the Leie, Ghent",
  lat: 51.0512,
  long: 3.7119,
  base: 6,
  hills: 2,
  bends: [0.2, 0.12, 0.06],
  squash: 0.45,
};
const RUN_WEEKS = 5;
/** Tuesday evenings and Sunday mornings, a little further each month. */
export function sampleRuns(now: Date): SampleRun[] {
  const random = generator(41);
  const { ghent } = storyDates(now.getTime());
  const runs: SampleRun[] = [];
  for (let ago = RUN_WEEKS * 7 - 1; ago >= 0; ago--) {
    const weekday = shift(now, -ago).getDay();
    const evening = weekday === 2;
    const [wander, pace, minute] = [random.next(), random.noise(), random.next()];
    if (!evening && weekday !== 0) continue;
    const start = at(now, ago, evening ? 18 : 9, 5 + Math.floor(minute * 45));
    const km = Number(((evening ? 3.1 : 4.6) + wander * 1.3).toFixed(1));
    if (start.getTime() + km * 7 * MINUTE > now.getTime()) continue;
    const day = diaryDay(start);
    const away = day >= ghent.start && day <= ghent.end;
    const place = away ? GHENT : (PLACES[runs.length % PLACES.length] as Place);
    runs.push({
      id: `sample-run-${day}`,
      name: place.name,
      start,
      km,
      place,
      pace: clamp(6.05 + pace * 0.18, 5.5, 6.7),
    });
  }
  return runs;
}
/**
 * A closed loop of the asked length, with bends, hills and an uneven pace. A point about every
 * 60 m still draws a smooth line.
 */
export function runGpx({ name, start, km, place, pace }: SampleRun, pointsPerKm = 16): string {
  const count = Math.round(km * pointsPerKm);
  const [first, second, third] = place.bends;
  const shape = Array.from({ length: count + 1 }, (_, index) => {
    const turn = (index / count) * 2 * Math.PI;
    const radius =
      1 +
      first * Math.sin(2 * turn + place.hills) +
      second * Math.sin(3 * turn + 1) +
      third * Math.sin(7 * turn);
    return { x: radius * Math.cos(turn), y: radius * Math.sin(turn) * place.squash, turn };
  });
  let length = 0;
  const travelled = shape.map((point, index) => {
    const previous = shape[index - 1];
    if (previous) length += Math.hypot(point.x - previous.x, point.y - previous.y);
    return length;
  });
  const metres = (km * 1000) / length;
  let clock = start.getTime();
  const points = shape.map(({ x, y, turn }, index) => {
    const climb = place.hills * Math.sin(turn * 2 - 0.6);
    if (index) {
      const covered =
        (((travelled[index] as number) - (travelled[index - 1] as number)) * metres) / 1000;
      // Slower uphill, and a steadier second half.
      const effort = 1 + 0.07 * Math.cos(turn * 2 - 0.6) + 0.04 * Math.sin(turn * 5);
      clock += covered * pace * effort * MINUTE;
    }
    const lat = place.lat + (y * metres) / 111_195;
    const long = place.long + (x * metres) / (111_195 * Math.cos((place.lat * Math.PI) / 180));
    const height = Math.max(0.5, place.base + place.hills * 0.6 + climb * 0.6);
    return `<trkpt lat="${lat.toFixed(6)}" lon="${long.toFixed(6)}"><ele>${height.toFixed(1)}</ele><time>${new Date(Math.round(clock / 1000) * 1000).toISOString()}</time></trkpt>`;
  });
  return `<?xml version="1.0"?><gpx version="1.1" creator="Solid Suite" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name><trkseg>${points.join("")}</trkseg></trk></gpx>`;
}

/** Steps, sleep, resting heart rate, weight and a weekly blood pressure, oldest day first. */
export function sampleMeasurements(base: string, now: Date): Measurement[] {
  const random = generator(7);
  const samples: Measurement[] = [];
  const add = (
    ago: number,
    kind: Measurement["kind"],
    value: number,
    when: Date,
    source = "Apple Health",
  ) => {
    if (when > now) return;
    samples.push({
      iri: `${base}observations/sample#sample-${kind}-${ago}`,
      kind,
      value,
      at: when,
      source,
    });
  };
  let stepsBefore = 8000;
  let sleepBefore = 7;
  for (let ago = SAMPLE_DAYS; ago >= 0; ago--) {
    const day = shift(now, -ago);
    const weekday = day.getDay();
    // Sleep is recorded on the morning it ends, so it follows the day before.
    const sleep = clamp(
      6.75 +
        (weekend(day) ? 0.55 : 0) +
        (stepsBefore - 8200) * 0.00014 +
        (7 - sleepBefore) * 0.15 +
        random.noise() * 0.48,
      4.6,
      9.4,
    );
    const woke = at(now, ago, weekend(day) ? 8 : 6, 35 + Math.floor(random.next() * 24));
    add(ago, "sleep", Math.round(sleep * 60) * 60, woke);
    add(
      ago,
      "heartRate",
      Math.round(65.5 - (1 - ago / SAMPLE_DAYS) * 5 + (7 - sleep) * 1.4 + random.noise() * 1.2),
      new Date(woke.getTime() + 15 * MINUTE),
    );
    const weighed = random.next() < 0.72 || ago === SAMPLE_DAYS;
    const weight = 75.4 - (1 - ago / SAMPLE_DAYS) * 2.5 + random.noise() * 0.28;
    if (weighed)
      add(
        ago,
        "weight",
        Number(weight.toFixed(1)),
        new Date(woke.getTime() + 25 * MINUTE),
        "Manual entry",
      );
    const [systolic, diastolic] = [random.noise(), random.noise()];
    if (weekday === 0) {
      const evening = at(now, ago, 19, 40);
      add(ago, "systolic", Math.round(119 + systolic * 4), evening, "Manual entry");
      add(
        ago,
        "diastolic",
        Math.round(76 + systolic * 2 + diastolic * 1.5),
        evening,
        "Manual entry",
      );
    }
    const running = weekday === 2 || weekday === 0;
    const quiet = random.next() < 0.08;
    const total = Math.round(
      clamp(
        (weekday === 6 ? 9300 : weekday === 0 ? 5600 : 7100) +
          (running ? 2600 : 0) -
          (quiet ? 3200 : 0) +
          (1 - ago / SAMPLE_DAYS) * 700 +
          random.noise() * 1500,
        1400,
        19_000,
      ),
    );
    if (ago) add(ago, "steps", total, at(now, ago, 21, 30));
    else {
      // Today is still going: the share of the day walked so far.
      const hours = now.getHours() + now.getMinutes() / 60;
      const share = clamp((hours - 7) / 14.5, 0, 1);
      const sofar = Math.round(total * share * share * (3 - 2 * share));
      if (sofar > 0)
        add(ago, "steps", sofar, new Date(Math.floor(now.getTime() / MINUTE - 1) * MINUTE));
    }
    stepsBefore = total;
    sleepBefore = sleep;
  }
  return samples;
}

const RECORD = {
  endDate: "",
  note: "",
  dose: "",
  frequency: "none",
  times: ["08:00"],
} satisfies Partial<RecordDraft>;
export function sampleRecords(now: Date): { id: string; kind: ClinicalKind; draft: RecordDraft }[] {
  const timeZone = localZone();
  const day = (ago: number) => diaryDay(shift(now, -ago));
  const draft = (values: Partial<RecordDraft> & Pick<RecordDraft, "name" | "date">) => ({
    ...RECORD,
    timeZone,
    ...values,
  });
  const autumn = new Date(now.getFullYear(), 9, 12, 12);
  if (autumn > now) autumn.setFullYear(autumn.getFullYear() - 1);
  return [
    {
      id: "sample-vitamin",
      kind: "medications",
      draft: draft({ name: "Vitamin D", dose: "1 tablet", date: day(75), frequency: "daily" }),
    },
    {
      id: "sample-iron",
      kind: "medications",
      draft: draft({
        name: "Iron",
        dose: "1 tablet",
        note: "With orange juice, away from tea.",
        date: day(52),
        frequency: "daily",
        times: ["19:00"],
      }),
    },
    {
      id: "sample-weekly",
      kind: "medications",
      draft: draft({
        name: "Vitamin B12",
        dose: "1 tablet",
        // Every seventh day from here, which was a Sunday.
        date: day(56 + now.getDay()),
        frequency: "weekdays",
        weekdays: [7],
        times: ["09:30"],
      }),
    },
    {
      id: "sample-antihistamine",
      kind: "medications",
      draft: draft({ name: "Loratadine", dose: "10 mg", note: "For hay fever.", date: day(110) }),
    },
    {
      id: "sample-condition",
      kind: "conditions",
      draft: draft({ name: "Hay fever", note: "Worst in May and June.", date: "2016-05-14" }),
    },
    {
      id: "sample-iron-deficiency",
      kind: "conditions",
      draft: draft({
        name: "Low iron",
        note: "Found in a routine blood test. Repeat test in the spring.",
        date: day(54),
      }),
    },
    {
      id: "sample-influenza",
      kind: "immunisations",
      draft: draft({ name: "Flu", note: "At the pharmacy, left arm.", date: diaryDay(autumn) }),
    },
    {
      id: "sample-hepatitis",
      kind: "immunisations",
      draft: draft({ name: "Hepatitis A", note: "Before a trip.", date: "2024-02-08" }),
    },
    {
      id: "sample-tetanus",
      kind: "immunisations",
      draft: draft({ name: "Tetanus booster", date: "2023-05-20" }),
    },
  ];
}
const DOSE_HISTORY = 31;
/** The last month, with a few forgotten and one skipped. Today's are left for the visitor. */
export function sampleDoses(base: string, now: Date): DoseLogInput[] {
  const random = generator(23);
  const result: DoseLogInput[] = [];
  const add = (id: string, ago: number, due: Date, outcome: "taken" | "skipped", delay: number) =>
    result.push({
      id: `sample-dose-${id}-${ago}`,
      statement: `${base}medications/sample-${id}.ttl#it`,
      medication: `${base}medications/sample-${id}.ttl#it-concept`,
      outcome,
      scheduledAt: due,
      at: new Date(due.getTime() + delay * MINUTE),
    });
  for (let ago = DOSE_HISTORY; ago >= 1; ago--) {
    const delay = Math.floor(random.next() * 40);
    if (![4, 13, 22].includes(ago)) add("vitamin", ago, at(now, ago, 8), "taken", delay);
    if (![2, 9, 17, 18, 26].includes(ago))
      add("iron", ago, at(now, ago, 19), ago === 11 ? "skipped" : "taken", delay + 5);
    if (shift(now, -ago).getDay() === 0) add("weekly", ago, at(now, ago, 9, 30), "taken", delay);
  }
  for (const [ago, hour] of [
    [24, 14],
    [8, 10],
  ] as const) {
    const taken = at(now, ago, hour, 20);
    result.push({
      id: `sample-dose-antihistamine-${ago}`,
      statement: `${base}medications/sample-antihistamine.ttl#it`,
      medication: `${base}medications/sample-antihistamine.ttl#it-concept`,
      outcome: "taken",
      scheduledAt: null,
      at: taken,
    });
  }
  return result;
}

type Meal = readonly [string, string];
const PORRIDGE: Meal = ["Porridge, Banana", "breakfast"];
const TOAST: Meal = ["Toast, Peanut butter", "breakfast"];
const BREAKFASTS: readonly Meal[] = [
  PORRIDGE,
  TOAST,
  PORRIDGE,
  ["Yoghurt, Granola, Berries", "breakfast"],
  PORRIDGE,
  ["Eggs, Toast", "breakfast"],
  ["Pancakes", "breakfast"],
];
const SOUP: Meal = ["Lentil soup, Bread", "lunch"];
const LUNCHES: readonly Meal[] = [
  SOUP,
  ["Cheese sandwich, Apple", "lunch"],
  ["Rice salad", "lunch, leftovers"],
  SOUP,
  ["Falafel wrap", "lunch, eaten out"],
  ["Jacket potato, Beans", "lunch"],
  SOUP,
];
const DINNERS: readonly Meal[] = [
  ["Pasta, Tomato sauce", "dinner"],
  ["Vegetable curry, Rice", "dinner"],
  ["Baked salmon, Potatoes, Greens", "dinner"],
  ["Mushroom risotto", "dinner"],
  ["Pizza", "dinner, eaten out"],
  ["Roast vegetables, Couscous", "dinner"],
  ["Stir-fried noodles", "dinner"],
];
const DIARY_DAYS = 12;
/** Twelve days of meals, with a symptom now and then. */
export function sampleDiary(now: Date): { id: string; entry: DiaryDraft }[] {
  const random = generator(97);
  const result: { id: string; entry: DiaryDraft }[] = [];
  const pick = (options: readonly Meal[], ago: number) => options[ago % options.length] as Meal;
  for (let ago = DIARY_DAYS - 1; ago >= 0; ago--) {
    const minute = () => Math.floor(random.next() * 9) * 5;
    const lunch = pick(LUNCHES, ago);
    for (const [slot, hour, [foods, tags]] of [
      ["breakfast", 7, pick(BREAKFASTS, ago + 2)],
      ["lunch", 12, lunch],
      ["dinner", 18, pick(DINNERS, ago + 1)],
    ] as const) {
      const when = at(now, ago, hour, 10 + minute());
      if (when > now) continue;
      result.push({
        id: `sample-meal-${ago}-${slot}`,
        entry: {
          kind: "meal",
          at: when,
          foods: foods.split(", "),
          ingredients: "",
          tags: tags.split(", "),
          note: "",
        },
      });
    }
    const symptom = (
      type: "bloating" | "headache" | "fatigue",
      hour: number,
      severity: number,
      minutes: number,
      note = "",
    ) => {
      const when = at(now, ago, hour, minute());
      if (when <= now)
        result.push({
          id: `sample-symptom-${ago}-${type}`,
          entry: {
            kind: "symptom",
            at: when,
            symptomType: type,
            severity,
            durationMinutes: minutes,
            note,
          },
        });
    };
    if (lunch === SOUP && ago !== 6) symptom("bloating", 15, 3 + (ago % 2), 90);
    if (ago === 5) symptom("bloating", 21, 2, 45);
    if (ago === 9) symptom("headache", 16, 4, 120, "After a day at the screen.");
    if (ago === 2) symptom("fatigue", 14, 3, 60);
  }
  return result;
}
