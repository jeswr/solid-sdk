// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { mapConcurrent } from "@/lib/parallel";
import { fingerprint } from "../browser/chunks";
import { localZone } from "../diary-time";
import type {
  FhirResource,
  MedicationStatementResource,
  ObservationInput,
  ObservationResource,
} from "../fhir";
import { readHealthBackup } from "../fhir/check";
import { METRIC_CODES } from "../fhir/codes";
import { FHIR_DAYS, readTiming } from "../fhir/timing";
import { validateSchedule } from "../medication";
import {
  addMeasurement,
  type HealthDocument,
  METRICS,
  type Measurement,
  type MetricKind,
  measurementsOfKinds,
  mentions,
} from "../model";
import { pause } from "../pause";
import { type AllergyDraft, currentAllergies, loadAllergies, saveAllergy } from "./allergies";
import { allergyDraft, allergyExportId, allergySource } from "./allergy-file";
import { SIMPLE, schedule, toFhirRecords } from "./export";
import { byKnownMonth, MOST_IN_A_MONTH } from "./import";
import { changeShard, type HealthStore } from "./metrics";
import {
  type ClinicalKind,
  isRecordDate,
  loadRecords,
  type RecordDraft,
  saveRecord,
  scheduleFor,
} from "./records";

interface Reading {
  sample: Omit<Measurement, "iri">;
  day?: string;
  diastolic?: number;
  began: boolean;
  key: string;
  occurrence: number;
}
interface Item {
  kind: ClinicalKind;
  draft: RecordDraft;
}
export interface HealthFile {
  allergies?: (AllergyDraft & { sourceId?: string })[];
  readings: Reading[];
  records: (Item & { id: string })[];
  conflictingMedicines: (Item & { id: string })[];
  workouts: number;
  doses: number;
  unsupported: number;
}
export interface RestoreProgress {
  /** A blood pressure observation counts as one item throughout the preview and save. */
  added: number;
  kept: number;
  full: number;
}

const simpleKinds = new Map<string, keyof typeof SIMPLE>(
  (Object.keys(SIMPLE) as (keyof typeof SIMPLE)[]).map((kind) => [
    METRIC_CODES[SIMPLE[kind].metric].code,
    kind,
  ]),
);
const sleepStart = "The time is when this sleep began.";
const sleepNoted = "The time is when this sleep was noted.";
const sleepDay = "This is only the day this sleep was noted. No time was recorded.";
const identity = ({
  metric,
  effective,
  value,
  source,
  detail,
}: Pick<ObservationInput, "metric" | "effective" | "value" | "source" | "detail">) =>
  JSON.stringify([metric, effective, value, source, detail]);

/** Read only the precise units and components checked by assertFhirBundle. */
function reading(resource: ObservationResource, counts: Map<string, number>): Reading | undefined {
  const { effectiveDateTime: time, component } = resource;
  const code = resource.code.coding[0].code;
  const sleep = code === METRIC_CODES.sleepDuration.code;
  const untimed = isRecordDate(time);
  // Only use a UTC date to choose the monthly document. Persist the original
  // calendar day so a reader in another time zone never sees a made-up time.
  const at = new Date(untimed ? `${time}T12:00:00Z` : time);
  const [line, detail, extra] = resource.note[0].text.split("\n", 3);
  const source = line?.startsWith("Source: ") ? line.slice(8).trim() : "";
  if (!source || source.length > 256 || extra !== undefined) return;
  const began = detail === sleepStart;
  if (
    sleep ? (untimed ? detail !== sleepDay : !began && detail !== sleepNoted) : detail !== undefined
  )
    return;

  const amount = component
    ? component[0].valueQuantity.value
    : (resource.valueQuantity as { value: number }).value;
  const diastolic = component?.[1].valueQuantity.value;
  const kind = component
    ? "systolic"
    : sleep
      ? "sleep"
      : (simpleKinds.get(code) as keyof typeof SIMPLE);
  if (
    amount < 0 ||
    (diastolic !== undefined && diastolic < 0) ||
    (kind === "steps" && !Number.isInteger(amount))
  )
    return;
  // Health exports sleep in hours to four decimal places. Recover whole seconds when they fit.
  const seconds = amount * 3600;
  const rounded = Math.round(seconds);
  const duration = Math.round((rounded / 3600) * 10_000) / 10_000 === amount ? rounded : seconds;
  const key = identity({
    metric:
      kind === "systolic"
        ? "bloodPressure"
        : kind === "sleep"
          ? "sleepDuration"
          : SIMPLE[kind].metric,
    effective: untimed ? time : at.toISOString(),
    source,
    value: diastolic === undefined ? amount : { systolic: amount, diastolic },
    ...(detail ? { detail } : {}),
  });
  const occurrence = counts.get(key) ?? 0;
  counts.set(key, occurrence + 1);
  return {
    key,
    occurrence,
    began,
    ...(untimed ? { day: time } : {}),
    sample: {
      kind,
      at,
      source,
      value: sleep ? duration : amount,
    },
    ...(diastolic === undefined ? {} : { diastolic }),
  };
}

/** Only the schedule suffix Health writes is reversible. Never infer a schedule from clinical text. */
function medicine(resource: MedicationStatementResource, draft: RecordDraft): boolean {
  const text = resource.dosage[0].text;
  if (text.length > 4096) return false;
  const repeatData = resource.dosage[0].timing?.repeat;
  if (repeatData) {
    const { boundsPeriod, period, periodUnit, dayOfWeek, timeOfDay } = repeatData;
    draft.date = boundsPeriod?.start ?? draft.date;
    draft.endDate = boundsPeriod?.end ?? resource.effectivePeriod.end;
    draft.times = timeOfDay.map((t) => t.slice(0, 5)).sort();
    if (dayOfWeek) {
      draft.frequency = "weekdays";
      draft.weekdays = dayOfWeek.map((d) => FHIR_DAYS.indexOf(d) + 1);
    } else if (periodUnit === "mo") draft.frequency = "monthly";
    else if (period === 1) draft.frequency = periodUnit === "wk" ? "weekly" : "daily";
    else {
      draft.frequency = periodUnit === "wk" ? "weeks" : "days";
      draft.interval = period;
    }
    const zone = /\(([^()]+)\)$/.exec(text)?.[1];
    if (zone) {
      // A one-day or one-week interval shares FHIR timing with the daily and
      // weekly presets. Keep the original choice only for our exact readback.
      if (period === 1 && periodUnit !== "mo") {
        const rule = {
          frequency: periodUnit === "wk" ? ("weeks" as const) : ("days" as const),
          interval: 1,
        };
        const intervalLabel = schedule({ ...draft, ...rule, timeZone: zone });
        if (text === intervalLabel || text.endsWith(`, ${intervalLabel}`))
          Object.assign(draft, rule);
      }
      const label = schedule({ ...draft, timeZone: zone });
      if (text === label || text.endsWith(`, ${label}`)) {
        draft.timeZone = zone;
        draft.dose = text.slice(0, Math.max(0, text.length - label.length - 2));
      } else draft.dose = text;
    } else draft.dose = text;
    try {
      validateSchedule(scheduleFor(resource.id, draft));
      new Intl.DateTimeFormat("en", { timeZone: draft.timeZone });
      return (
        draft.date >= resource.effectivePeriod.start &&
        (!resource.effectivePeriod.end ||
          (!!draft.endDate && draft.endDate <= resource.effectivePeriod.end))
      );
    } catch {
      return false;
    }
  }
  if (text.endsWith(", Schedule in words only")) {
    draft.frequency = "other";
    draft.dose = text.slice(0, -", Schedule in words only".length);
    draft.endDate = resource.effectivePeriod.end;
    return true;
  }
  const match = /(?:^|, )(?:As needed|(Daily|Weekly) at ([\d:, and]+) \(([^()]+)\))$/.exec(text);
  if (!match) return false;
  const [, repeat, times, zone] = match;
  draft.dose = text.slice(0, match.index);
  draft.endDate = resource.effectivePeriod.end;
  if (repeat && times && zone) {
    draft.frequency = repeat === "Daily" ? "daily" : "weekly";
    draft.timeZone = zone;
    draft.times = times.split(/, | and /);
  }
  try {
    validateSchedule(scheduleFor(resource.id, draft));
    new Intl.DateTimeFormat("en", { timeZone: draft.timeZone });
    return [draft.dose, schedule(draft)].filter(Boolean).join(", ") === text;
  } catch {
    return false;
  }
}

type Clinical = Exclude<
  FhirResource,
  { resourceType: "Observation" | "MedicationAdministration" | "AllergyIntolerance" }
>;
function record(
  resource: Clinical,
  timeZone: string,
  unsupportedTiming: boolean,
): Item | undefined {
  const draftFor = (name: string, date: string): RecordDraft => ({
    name: name.trim(),
    date,
    note: "",
    frequency: "none",
    dose: "",
    times: ["08:00"],
    timeZone,
  });
  if (resource.resourceType === "Condition")
    return { kind: "conditions", draft: draftFor(resource.code.text, resource.onsetDateTime) };
  if (resource.resourceType === "Immunization")
    return {
      kind: "immunisations",
      draft: draftFor(resource.vaccineCode.text, resource.occurrenceDateTime),
    };
  const draft = draftFor(resource.medicationCodeableConcept.text, resource.effectivePeriod.start);
  if (!unsupportedTiming && medicine(resource, draft)) return { kind: "medications", draft };
  if (unsupportedTiming || resource.dosage[0].timing)
    return {
      kind: "medications",
      draft: {
        ...draftFor(resource.medicationCodeableConcept.text, resource.effectivePeriod.start),
        endDate: resource.effectivePeriod.end,
        frequency: "other",
        dose: resource.dosage[0].text,
      },
    };
  return undefined;
}

const recordKey = ({ date, name }: Pick<RecordDraft, "date" | "name">) =>
  JSON.stringify([date, name.trim().toLowerCase()]);

/** The restore key can hold only one prescription. Resolve the entire file before
 * offering any of its medicines, so file order can never choose a dose. */
function separatePrescriptions(plan: HealthFile) {
  const regimens = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const { kind, draft } of plan.records) {
    if (kind !== "medications") continue;
    const key = recordKey(draft);
    const signature = JSON.stringify([
      draft.dose,
      draft.frequency,
      draft.weekdays,
      draft.interval,
      [...draft.times].sort(),
      draft.timeZone,
      draft.endDate,
    ]);
    if (regimens.has(key) && regimens.get(key) !== signature) conflicts.add(key);
    regimens.set(key, signature);
  }
  if (!conflicts.size) return;
  const records = plan.records;
  plan.records = [];
  for (const item of records) {
    if (item.kind === "medications" && conflicts.has(recordKey(item.draft)))
      plan.conflictingMedicines.push(item);
    else plan.records.push(item);
  }
}

/** Local preview only. No patient links, requests or writes. */
export function previewHealthFile(json: string): HealthFile {
  const raw = JSON.parse(json);
  const unsupported = new Set<string>();
  // Inspect only JSON data. Preserve words but never derive a repeat from the
  // dosage text if the accompanying structured timing was not understood.
  if (Array.isArray(raw?.entry))
    for (const item of raw.entry) {
      const r = item?.resource;
      const dose = r?.dosage?.[0];
      if (r?.resourceType === "MedicationStatement" && dose?.timing !== undefined) {
        try {
          readTiming(dose.timing);
        } catch {
          unsupported.add(r.id);
          delete dose.timing;
        }
      }
    }
  const bundle = readHealthBackup(raw);
  const plan: HealthFile = {
    readings: [],
    records: [],
    conflictingMedicines: [],
    workouts: 0,
    doses: 0,
    unsupported: 0,
  };
  const counts = new Map<string, number>();
  const zone = localZone();
  for (const { resource } of bundle.entry ?? []) {
    const patient =
      resource.resourceType === "Immunization" || resource.resourceType === "AllergyIntolerance"
        ? resource.patient
        : resource.subject;
    if (patient && "reference" in patient) throw new TypeError("This file names a patient");
    if (resource.resourceType === "AllergyIntolerance") {
      const entry = allergyDraft(resource);
      if (entry) {
        plan.allergies ??= [];
        const sourceId = allergySource(resource.id);
        plan.allergies.push(sourceId ? { ...entry, sourceId } : entry);
      } else plan.unsupported++;
    } else if (resource.resourceType === "MedicationAdministration") plan.doses++;
    else if (resource.resourceType === "Observation") {
      if (resource.code.coding[0].code === METRIC_CODES.exerciseDuration.code) {
        plan.workouts++;
        continue;
      }
      const item = reading(resource, counts);
      if (item) plan.readings.push(item);
      else plan.unsupported++;
    } else {
      const item = record(resource, zone, unsupported.has(resource.id));
      if (item && isRecordDate(item.draft.date)) plan.records.push({ ...item, id: resource.id });
      else plan.unsupported++;
    }
  }
  if (plan.allergies) {
    const current = currentAllergies(plan.allergies);
    plan.unsupported += plan.allergies.length - current.length;
    plan.allergies = current;
  }
  separatePrescriptions(plan);
  return plan;
}

const EVER = { start: new Date(-8.64e15), end: new Date(8.64e15) };
const blank = (): RestoreProgress => ({ added: 0, kept: 0, full: 0 });

function exportedCounts(document: HealthDocument) {
  const entries = measurementsOfKinds(
    document,
    Object.keys(METRICS) as MetricKind[],
    EVER,
    () => {},
  );
  const counts = new Map<string, number>();
  for (const observation of toFhirRecords(entries, [], []).records.observations) {
    const key = identity(observation);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Export UUIDs and resource numbers change on each download. Instead, match the reading as
 * exported, including its source, time precision and occurrence among otherwise equal samples.
 * Its stable new address also respects corrections and deletion marks. Never merge prescriptions.
 */
export async function saveHealthFile(
  store: HealthStore,
  owner: string,
  plan: HealthFile,
  progress: (result: RestoreProgress) => void,
  signal: AbortSignal,
): Promise<RestoreProgress> {
  const total = blank();
  const addressed = await mapConcurrent(
    plan.readings,
    async (item) => {
      signal.throwIfAborted();
      const hash = await fingerprint(JSON.stringify([item.key, item.occurrence]));
      const iri = `#fhir-${item.began ? "start-" : ""}${hash}-${item.sample.kind}`;
      return { ...item.sample, iri, item };
    },
    64,
  );
  signal.throwIfAborted();
  // CSV and FHIR give the same observation different IDs. When looking for IDs
  // near a month boundary, also count the observations in those same reads.
  const requested = new Set(addressed.map(({ item }) => item.key));
  const nearby = new Map<string, Map<string, number>>();
  const months = await byKnownMonth(store, addressed, (month, document) => {
    for (const [key, count] of exportedCounts(document)) {
      if (!requested.has(key)) continue;
      const files = nearby.get(key) ?? new Map<string, number>();
      files.set(month, count);
      nearby.set(key, files);
    }
  });
  for (const [month, group] of months) {
    const path = `observations/${month}.ttl`;
    let saved = blank();
    await changeShard(store, path, async (document) => {
      saved = blank();
      let room = MOST_IN_A_MONTH - [...document.observations].length;
      // Use this attempt's version of the target, including on a 412 retry.
      const known = exportedCounts(document);
      for (const [index, { iri, item }] of group.entries()) {
        if (index && index % 200 === 0) await pause();
        signal.throwIfAborted();
        const address = `${store.base}${path}${iri}`;
        const parts: Measurement[] = [{ ...item.sample, iri: address }];
        if (item.diastolic !== undefined)
          parts.push({
            ...item.sample,
            iri: address.replace(/-systolic$/, "-diastolic"),
            kind: "diastolic",
            value: item.diastolic,
          });
        let copies = known.get(item.key) ?? 0;
        for (const [file, count] of nearby.get(item.key) ?? []) if (file !== month) copies += count;
        if (item.occurrence < copies || parts.some((part) => mentions(document, part.iri)))
          saved.kept++;
        else if (parts.length > room) saved.full++;
        else {
          for (const part of parts) {
            addMeasurement(document, part, item.day);
            document.observation(part.iri).patient = owner;
          }
          room -= parts.length;
          saved.added++;
        }
      }
      return saved.added > 0;
    });
    total.added += saved.added;
    total.kept += saved.kept;
    total.full += saved.full;
    progress({ ...total });
  }
  // An interrupted restore must never leave a medicine installed ahead
  // of a warning supplied in the very same file.
  if (plan.allergies) {
    // A second reaction need not have a different onset date. Re-import must also
    // recognise a previously restored record that the person subsequently edited.
    // The earlier importer used every field for the document ID. Recognise
    // those IDs even if the stored record was later edited.
    const legacyKey = (item: AllergyDraft) =>
      JSON.stringify([
        recordKey(item),
        item.kind,
        item.status,
        item.verification,
        item.confirmedBy,
        item.reaction,
        item.severity,
        item.note,
      ]);
    const existing = await loadAllergies(store);
    const ids = new Set(existing.map((item) => item.id));
    const sources = new Set(
      await mapConcurrent(existing, (item) => allergyExportId(store.base, item.id)),
    );
    const allergyKey = (item: AllergyDraft) =>
      JSON.stringify([
        recordKey(item),
        item.kind,
        item.reaction.trim().normalize("NFC").toLowerCase(),
      ]);
    const keys = new Set(existing.map(allergyKey));
    const current = currentAllergies([...existing, ...plan.allergies]);
    for (const item of plan.allergies) {
      signal.throwIfAborted();
      const key = allergyKey(item);
      const legacyId = `fhir-${await fingerprint(legacyKey(item))}`;
      const id = allergySource(item.sourceId ?? "") ?? `fhir-${await fingerprint(key)}`;
      signal.throwIfAborted();
      if (
        !current.includes(item) ||
        ids.has(legacyId) ||
        ids.has(id) ||
        sources.has(id) ||
        keys.has(key)
      )
        total.kept++;
      else {
        await saveAllergy(store, id, item);
        ids.add(id);
        keys.add(key);
        total.added++;
      }
      progress({ ...total });
    }
  }
  for (const kind of new Set(plan.records.map((item) => item.kind))) {
    signal.throwIfAborted();
    const existing = await loadRecords(store, kind);
    const ids = new Set(existing.map((item) => item.id));
    const names = new Set(existing.map(recordKey));
    for (const { draft } of plan.records.filter((item) => item.kind === kind)) {
      const key = recordKey(draft);
      const id = `fhir-${await fingerprint(key)}`;
      signal.throwIfAborted();
      if (ids.has(id) || names.has(key)) total.kept++;
      else {
        await saveRecord(store, owner, kind, id, draft, { create: true }, new Date());
        names.add(key);
        total.added++;
      }
      progress({ ...total });
    }
  }
  return total;
}
