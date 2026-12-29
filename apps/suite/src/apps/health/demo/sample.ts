// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import type { PodSession } from "@/lib/session/pod-session";
import { createDiaryStore } from "../lib/data/diary";
import { logDoses } from "../lib/data/doses";
import { createGoalStore } from "../lib/data/goals";
import { writeSamples } from "../lib/data/import";
import { saveRecord } from "../lib/data/records";
import { createHealthDataStore } from "../lib/data/store";
import { importGpx, PartialGpxImportError } from "../lib/data/workouts";
import { emptyHealthDocument, HealthIoError, Instant } from "../lib/model";
import {
  PLACES,
  runGpx,
  sampleDiary,
  sampleDoses,
  sampleMeasurements,
  sampleRecords,
  sampleRuns,
} from "./story";

const pending = new WeakMap<typeof globalThis.fetch, Promise<void>>();
export function ensureSample(session: PodSession, now = new Date()): Promise<void> {
  const existing = pending.get(session.fetch);
  if (existing) return existing;
  const task = seed(session, now).catch((error: unknown) => {
    pending.delete(session.fetch);
    throw error;
  });
  pending.set(session.fetch, task);
  return task;
}
/** Written last: the whole sample is in place. */
const COMPLETE = ".sample-complete.ttl";
/** Written first: the clock the sample was built for, so a resumed seed writes the same data. */
const PROGRESS = ".sample-progress.ttl";
/** A create conflict is a deterministic write that an interrupted earlier attempt completed. */
async function alreadyDone(write: () => Promise<unknown>) {
  try {
    await write();
  } catch (error) {
    const cause = error instanceof PartialGpxImportError ? error.cause : error;
    if (!(cause instanceof HealthIoError && cause.status === 412)) throw error;
  }
}
/** Waits for all of them, so that nothing is still being written when one has failed. */
async function everyOne(writes: readonly Promise<unknown>[]) {
  for (const result of await Promise.allSettled(writes))
    if (result.status === "rejected") throw result.reason;
}
async function seed(session: PodSession, current: Date) {
  if (session.mode !== "demo") return;
  const sample = { demoSample: true };
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId, sample);
  const exists = async (path: string) => {
    const response = await session.fetch(`${store.base}${path}`, {
      method: "HEAD",
      redirect: "error",
    });
    if (!response.ok && response.status !== 404)
      throw new Error("Couldn't check your Health storage");
    return response.ok;
  };
  if (await exists(COMPLETE)) return;
  const progressIri = `${store.base}${PROGRESS}#it`;
  const reserved = async () => {
    try {
      return new Instant(progressIri, (await store.read(PROGRESS)).document, DataFactory).dateTime;
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404) return undefined;
      throw error;
    }
  };
  const legacySample = async () => {
    try {
      const { document } = await store.read("observations/");
      return new Container(`${store.base}observations/`, document, DataFactory).contains.size > 0;
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404) return false;
      throw error;
    }
  };
  const reserve = async (): Promise<Date | undefined> => {
    const found = await reserved();
    if (found) return found;
    // A pod seeded before these markers existed already holds sample shards: keep it as it is.
    if (await legacySample()) return undefined;
    // Reserve the clock first, so a seed resumed on a later day writes the same samples (F16).
    await store.initialize();
    const document = emptyHealthDocument();
    const instant = new Instant(progressIri, document, DataFactory);
    instant.markInstant();
    instant.dateTime = current;
    await alreadyDone(() => store.write(PROGRESS, document, { create: true }));
    const stored = await reserved();
    if (!stored) throw new Error("Couldn't check your Health storage");
    return stored;
  };
  const now = await reserve();
  if (!now) return;
  await store.initialize();
  const goals = createGoalStore(store);
  const diary = createDiaryStore(session.fetch, session.storageUrl, session.webId, sample);
  // Side by side: the demo pod saves what is asked of it at once in one go. A new entry each time
  // means the whole pod is saved again.
  await everyOne([
    writeSamples(store, sampleMeasurements(store.base, now), session.webId, () => {}),
    ...sampleRecords(now).map(({ id, kind, draft }) =>
      alreadyDone(() => saveRecord(store, session.webId, kind, id, draft, { create: true }, now)),
    ),
    logDoses(store, session.webId, sampleDoses(store.base, now)),
    alreadyDone(async () => {
      if (!(await exists("goals.ttl")))
        await goals.save({ steps: 8000, sleep: 7.5 * 3600 }, { create: true });
    }),
    ...sampleRuns(now).map((run) => alreadyDone(() => importGpx(store, run.id, runGpx(run)))),
    ...sampleDiary(now).map(({ id, entry }) => diary.save(entry, id)),
  ]);
  await alreadyDone(() => store.write(COMPLETE, emptyHealthDocument(), { create: true }));
}
/** One short run by the river, for tests that need any valid GPX file. */
export function sampleGpx(date: Date): string {
  return runGpx(
    { id: "run", name: "Riverside run", start: date, km: 3, place: PLACES[0], pace: 6 },
    30,
  );
}
