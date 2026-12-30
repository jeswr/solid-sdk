// AUTHORED-BY GPT-6.3 Astra

// AUTHORED-BY Claude Opus 5.6
/** Health's records, readings, workouts and doses, as Health itself reads them. */
import type { PodDue, PodFact, PodItem } from "@jeswr/pod-ask";
import { HealthAllergy, NoKnownAllergies } from "@jeswr/solid-health";
import { parseMeal, parseSymptom } from "@jeswr/solid-health-diary";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { allergyIn, allergySummary, currentAllergies } from "@/apps/health/lib/data/allergies";
import { packageDataset } from "@/apps/health/lib/data/diary";
import { scheduledDoses } from "@/apps/health/lib/data/doses";
import { CATALOGUE, type MetricId, oneSourceADay, valueIn } from "@/apps/health/lib/data/metrics";
import {
  type ClinicalKind,
  type ClinicalRecord,
  clinicalRecord,
  nextDose,
} from "@/apps/health/lib/data/records";
import { unitsIn } from "@/apps/health/lib/data/unit-settings";
import { countedWorkouts, metresOf, secondsOf } from "@/apps/health/lib/data/workout-stats";
import { shift } from "@/apps/health/lib/diary-time";
import { localeUnits, splitOf, unitOf } from "@/apps/health/lib/display-units";
import { ruleLabel, ruleText } from "@/apps/health/lib/medication/calendar-rule";
import { type DoseRecord, doses } from "@/apps/health/lib/model/doses";
import { METRICS, type MetricKind, measurements } from "@/apps/health/lib/model/metrics";
import { HealthDocument } from "@/apps/health/lib/model/model";
import { records } from "@/apps/health/lib/model/records";
import { workouts } from "@/apps/health/lib/model/workouts";
import { createBucketer } from "@/apps/health/lib/stats/buckets";
import { dateLocale } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import { fact, isoOf, item, type PodSource, typedSubjects } from "./source";

const TYPES = {
  conditions: "condition",
  medications: "medication",
  immunisations: "immunisation",
} as const satisfies Record<ClinicalKind, string>;
/** As Health keeps them. */
const UNITS: Record<MetricId, string> = {
  steps: "steps",
  heartRate: "bpm",
  sleep: "s",
  weight: "kg",
  "blood-pressure": "mmHg",
  glucose: "mmol/L",
  temperature: "°C",
  oxygen: "%",
  height: "cm",
};
/** What Health writes for the codes of units. */
const WRITTEN: Record<string, string> = { Cel: "°C", "[degF]": "°F" };
const EVER = { start: new Date(0), end: new Date(8.64e15) };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dated = (label: string, value: string | undefined) =>
  value && DAY.test(value) ? fact(label, value, "date") : [];

/** "every day" and "every Sunday". Times are told apart when they are of another time zone. */
function repeats(record: ClinicalRecord, timeZone: string): PodFact[] {
  const { frequency, date, times } = record;
  if (frequency === "none") return fact("repeats", "as needed");
  if (frequency === "other") return fact("repeats", "on a schedule of its own");
  const weekday =
    frequency === "weekly" && DAY.test(date)
      ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", {
          weekday: "long",
          timeZone: "UTC",
        })
      : undefined;
  const often = ruleText(record)
    ? ruleLabel(record)
    : frequency === "daily"
      ? "every day"
      : `every ${weekday ?? "week"}`;
  return record.timeZone === timeZone
    ? [...fact("repeats", often), ...fact("times", times.join(", "))]
    : fact("repeats", `${often} at ${times.join(" and ")} (${record.timeZone} time)`);
}

/** How far back it is said which doses were marked, and how many days ahead what is due. */
const BACK = 400;
const AHEAD = 9;
/**
 * What became of each dose, as Health counts it: from the first day that one was marked, or that
 * the schedule changed. Days before anybody kept track are not days that were missed.
 */
function dueTimes(record: ClinicalRecord, logged: readonly DoseRecord[], now: Date): PodDue[] {
  const today = shift(now, 0);
  const first = logged.reduce(
    (day, { scheduledAt, at }) => Math.min(day, (scheduledAt ?? at).getTime()),
    today.getTime(),
  );
  const start = Math.max(
    shift(new Date(first), 0).getTime(),
    !record.past && record.scheduleChanged ? shift(record.scheduleChanged, 0).getTime() : 0,
    shift(now, -BACK).getTime(),
  );
  const from = new Date(Math.min(start, today.getTime()));
  const result: PodDue[] = [];
  const end = shift(now, AHEAD);
  for (let at = from; at < end; at = shift(at, 28)) {
    const until = shift(at, 28);
    for (const { scheduledAt, state } of scheduledDoses(
      record,
      logged,
      at,
      until < end ? until : end,
      now,
    ))
      result.push({ at: scheduledAt.toISOString(), state });
  }
  if (ruleText(record) && !result.some((d) => d.state === "later")) {
    const next = nextDose(record, end);
    if (next) result.push({ at: next.toISOString(), state: "later" });
  }
  return result;
}

/** One item for each record and workout, and one for each thing that is measured. */
export function health(source: PodSource): PodItem[] {
  const { now, timeZone } = source;
  const documents = source
    .kept(["health"])
    .flatMap(({ url, dataset, modified }) =>
      dataset && [...typedSubjects(dataset).values()].some((types) => [...types].some(isHealth))
        ? [{ url, modified, document: new HealthDocument(dataset, DataFactory) }]
        : [],
    );
  // A document that Health could not show either leaves out only what is in it.
  const read = <T>(work: (document: HealthDocument, url: string, modified?: string) => T[]): T[] =>
    documents.flatMap(({ document, url, modified }) => {
      try {
        return work(document, url, modified);
      } catch {
        return [];
      }
    });
  const taken = new Map<string, DoseRecord[]>();
  for (const dose of read(doses))
    taken.set(dose.statement, [...(taken.get(dose.statement) ?? []), dose]);

  const clinical = (Object.keys(TYPES) as ClinicalKind[]).flatMap((kind) =>
    read((document, url, modified) =>
      records(document, kind)
        // Another document may mention a record. The one it is in describes it.
        .filter(({ value }) => value.startsWith(url))
        .map(({ value }) => {
          const record = clinicalRecord(value, document, kind);
          const medication = kind === "medications";
          const logged = taken.get(value) ?? [];
          return item({
            url: value,
            kind: "health",
            app: "health",
            href: `/health/${kind}`,
            title: record.name,
            text: record.note,
            date: !medication && DAY.test(record.date) ? record.date : undefined,
            facts: [
              ...fact("type", TYPES[kind]),
              ...fact("dose", record.dose),
              ...(medication
                ? [
                    ...repeats(record, timeZone),
                    ...dated("started", record.date),
                    ...dated("ends", record.endDate),
                  ]
                : []),
            ],
            doses: logged
              .toSorted((a, b) => a.at.getTime() - b.at.getTime())
              .map(({ at, outcome, scheduledAt }) => ({
                at: at.toISOString(),
                taken: outcome === "taken",
                ...(scheduledAt ? { due: scheduledAt.toISOString() } : {}),
              })),
            ...(medication ? { schedule: dueTimes(record, logged, now) } : {}),
            modified,
          });
        }),
    ),
  );

  // As Health shows them: by what somebody chose there, or else by their language.
  const shown = {
    ...localeUnits(dateLocale()),
    ...source
      .kept(["health"])
      .flatMap(({ url, dataset }) =>
        dataset && source.path(url) === "health/units.ttl"
          ? [unitsIn(new URL(".", url).href, new HealthDocument(dataset, DataFactory))]
          : [],
      )[0],
  };
  // A watch and a phone may both have recorded a workout, which happened once.
  const effort = countedWorkouts(read((document) => workouts(document))).map((workout) => {
    const metres = metresOf(workout);
    const seconds = secondsOf(workout);
    return item({
      url: workout.iri,
      kind: "health",
      app: "health",
      href: `/health/w/${encodeRef(workout.iri)}`,
      title: workout.name ?? workout.activity ?? "Workout",
      date: isoOf(workout.start),
      group: workout.activity,
      facts: fact("type", "workout"),
      effort: {
        ...(metres === null ? {} : { metres }),
        ...(seconds === null ? {} : { seconds }),
        ...(metres === null ? {} : { unit: shown.distance }),
      },
    });
  });

  const all = (kind: MetricKind) =>
    read((document) => measurements(document, kind, EVER, () => {})).sort(
      (a, b) => a.at.getTime() - b.at.getTime() || a.iri.localeCompare(b.iri),
    );
  const measured = CATALOGUE.flatMap(({ id, label, kinds }) => {
    const [kind, other] = kinds;
    const found = all(kind);
    const [first] = found;
    if (!first) return [];
    let values: { at: string; value: number; second?: number }[];
    const unit = unitOf(kind, shown);
    if (kind === "steps" || kind === "sleep") {
      const days = new Map<string, number>();
      for (const [{ value }, day] of oneSourceADay(found, kind, timeZone).counted)
        days.set(day, (days.get(day) ?? 0) + value);
      values = [...days]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([at, value]) => ({ at, value }));
    } else {
      const seconds = new Map(
        (other ? all(other) : []).map(({ at, value }) => [at.getTime(), value]),
      );
      const smaller = splitOf(unit)?.unit ?? unit;
      values = found.map(({ at, value: kept }) => {
        const value = smaller ? valueIn(kind, kept, smaller) : kept;
        const second = seconds.get(at.getTime());
        return { at: at.toISOString(), value, ...(second === undefined ? {} : { second }) };
      });
    }
    return [
      item({
        url: `${first.iri.split("#")[0]}#${id}`,
        kind: "health",
        app: "health",
        href: `/health/m/${id}`,
        title: label,
        facts: fact("type", "reading"),
        readings: {
          unit: unit ? (WRITTEN[unit] ?? unit) : UNITS[id],
          daily: METRICS[kind].sum,
          values,
        },
      }),
    ];
  });
  const history = read((doc, url, modified) => {
    const entry = allergyIn(url, doc);
    return entry ? [{ entry, url, modified }] : [];
  });
  const current = new Set(currentAllergies(history.map(({ entry }) => entry)));
  const allergies = history.map(({ entry, url, modified }) => {
    const historical = !current.has(entry);
    return item({
      url,
      kind: "health",
      app: "health",
      href: "/health/medications#allergies",
      title: entry.name,
      text: historical ? `Historical statement from ${entry.date}` : allergySummary(entry),
      facts: [
        ...fact("type", entry.kind === "none" ? "allergy statement" : "allergy"),
        ...fact(
          "status",
          historical ? "historical" : entry.kind === "none" ? "stated" : entry.status,
        ),
      ],
      modified,
    });
  });
  return [...allergies, ...clinical, ...effort, ...measured, ...diary(source)];
}

/** Health keeps when a meal was, not which one: its hour says that. */
function mealAt(at: Date, timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(at),
  );
  if (hour < 4 || hour >= 22) return "Snack";
  return hour < 11 ? "Breakfast" : hour < 16 ? "Lunch" : "Dinner";
}
/** The food diary: one item for each meal, and one for each time that something was wrong. */
function diary(source: PodSource): PodItem[] {
  const { timeZone } = source;
  const dayOf = createBucketer({ period: "day", timeZone });
  return source.kept(["health"]).flatMap(({ url, dataset, modified }) => {
    if (!dataset || !source.path(url).startsWith("health/diary/")) return [];
    const compatible = packageDataset(dataset);
    const base = (at: Date) =>
      ({
        url: `${url}#it`,
        kind: "other",
        app: "health",
        href: `/health/diary?date=${dayOf(at.getTime())}`,
        date: isoOf(at),
        modified,
      }) as const;
    const meal = parseMeal(url, compatible);
    if (meal)
      return [
        item({
          ...base(meal.startTime),
          title: meal.items.map(({ name }) => name).join(", "),
          text: meal.note,
          group: mealAt(meal.startTime, timeZone),
          facts: fact("type", "food diary"),
        }),
      ];
    const symptom = parseSymptom(url, compatible);
    if (!symptom) return [];
    const { onset, note, severity } = symptom;
    const name = symptom.symptomType.replaceAll("-", " ");
    return [
      item({
        ...base(onset),
        title: `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`,
        text: note,
        facts: [
          ...fact("type", "symptom"),
          ...fact("severity", severity === undefined ? undefined : `${severity} out of 10`),
        ],
      }),
    ];
  });
}
const isHealth = (type: string) =>
  type === HealthAllergy.typeIri ||
  type === NoKnownAllergies.typeIri ||
  type.startsWith(NS.HEALTH) ||
  type.startsWith(NS.POD_HEALTH) ||
  type === `${NS.SCHEMA}ExerciseAction` ||
  type === `${NS.SCHEMA}ConsumeAction`;
