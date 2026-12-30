// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { diaryDay } from "../diary-time";
import type { Measurement, WorkoutSummary } from "../model";
import { dashboardRange } from "./dashboard";
import { type DoseRecord, doseRange, loadDoses } from "./doses";
import { createGoalStore, type StoredGoals } from "./goals";
import { type HealthStore, loadMeasurements } from "./metrics";
import { type ClinicalRecord, loadRecords } from "./records";

export interface SummaryReadings {
  entries: Measurement[];
  /** How many readings are left out because Health can't convert their unit. */
  leftOut: number;
}
/** The readings behind the summary's cards. */
export async function loadSummaryReadings(
  store: HealthStore,
  now = new Date(),
): Promise<SummaryReadings> {
  const leftOut = new Set<string>();
  const entries = await loadMeasurements(store, dashboardRange(now), (iri) => leftOut.add(iri));
  return { entries, leftOut: leftOut.size };
}
/** The logged doses that can still matter on this day, as `diaryDay` writes it. */
export const loadDosesFor = (
  store: HealthStore,
  day: string,
  records?: Promise<ClinicalRecord[]>,
): Promise<DoseRecord[]> => loadDoses(store, doseRange(new Date(`${day}T12:00:00`)), records);

interface Reads {
  readings: SummaryReadings;
  workouts: WorkoutSummary[];
  goals: StoredGoals;
  medications: ClinicalRecord[];
  doses: DoseRecord[];
}
/**
 * What the summary shows, read while Health still checks that its folders are private, so that the
 * two don't wait for each other. Nothing is shown before that check has passed. Each read is for
 * the first view alone: it is handed out once, and `clear` drops what nobody asked for in time.
 */
export class Opening {
  #reads: { [Name in keyof Reads]?: Promise<Reads[Name]> } = {};
  start(store: HealthStore, now = new Date()): void {
    const medications = loadRecords(store, "medications");
    this.#reads = {
      readings: loadSummaryReadings(store, now),
      workouts: store.loadWorkouts(),
      goals: createGoalStore(store).load(),
      medications,
      doses: loadDosesFor(store, diaryDay(now), medications),
    };
    // One that failed is read again when it is asked for.
    for (const read of Object.values(this.#reads)) read.catch(() => {});
  }
  clear(): void {
    this.#reads = {};
  }
  /** What was read early, or else what `read` finds now. */
  take<Name extends keyof Reads>(
    name: Name,
    read: () => Promise<Reads[Name]>,
  ): Promise<Reads[Name]> {
    const early = this.#reads[name];
    delete this.#reads[name];
    return early ? early.catch(read) : read();
  }
}
