// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import type { PodSession } from "@/lib/session/pod-session";
import { createDiaryStore } from "../lib/data/diary";
import { writeSamples } from "../lib/data/import";
import { saveRecord } from "../lib/data/records";
import { createHealthDataStore } from "../lib/data/store";
import { importGpx, PartialGpxImportError } from "../lib/data/workouts";
import { emptyHealthDocument, HealthIoError, Instant, type Measurement } from "../lib/model";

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
async function seed(session: PodSession, current: Date) {
  if (session.mode !== "demo") return;
  const store = createHealthDataStore(session.fetch, session.storageUrl, session.webId);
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
  const samples: Measurement[] = [];
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  for (let day = 59; day >= 0; day--) {
    const at = new Date(today.getTime() - day * 86400000);
    const add = (kind: Measurement["kind"], value: number, source = "Apple Health") =>
      samples.push({
        iri: `${store.base}observations/sample#sample-${kind}-${day}`,
        kind,
        value,
        at,
        source,
      });
    add("steps", 6200 + ((day * 137) % 3800));
    add("heartRate", 61 + (day % 7));
    add("sleep", (7 + (day % 5) * 0.2) * 3600);
    if (day % 3 === 0) add("weight", 73.2 + day * 0.025, "Manual entry");
    if (day % 10 === 0) {
      add("systolic", 116 + (day % 9), "Manual entry");
      add("diastolic", 74 + (day % 6), "Manual entry");
    }
  }
  await writeSamples(store, samples, session.webId, () => {});
  const draft = {
    name: "Vitamin D",
    dose: "1 tablet",
    note: "Sample record — replace with your own information.",
    date: today.toISOString().slice(0, 10),
    frequency: "daily" as const,
    time: "08:00",
    timeZone: "UTC",
  };
  await alreadyDone(() =>
    saveRecord(store, session.webId, "medications", "sample-vitamin", draft, { create: true }, now),
  );
  await alreadyDone(() =>
    saveRecord(
      store,
      session.webId,
      "medications",
      "sample-weekly",
      {
        ...draft,
        name: "Weekly supplement",
        dose: "As recorded on the label",
        frequency: "weekly",
        time: "08:00",
      },
      { create: true },
      now,
    ),
  );
  await alreadyDone(() =>
    saveRecord(
      store,
      session.webId,
      "conditions",
      "sample-condition",
      { ...draft, name: "Seasonal hay fever", dose: "", frequency: "none", date: "2024-04-01" },
      { create: true },
      now,
    ),
  );
  for (const [id, name, date] of [
    ["influenza", "Influenza", "2025-10-12"],
    ["tetanus", "Tetanus booster", "2023-05-20"],
  ]) {
    await alreadyDone(() =>
      saveRecord(
        store,
        session.webId,
        "immunisations",
        `sample-${id}`,
        { ...draft, name: name as string, date: date as string, dose: "", frequency: "none" },
        { create: true },
        now,
      ),
    );
  }
  for (let day = 1; day <= 3; day++)
    await alreadyDone(() =>
      importGpx(store, `sample-run-${day}`, sampleGpx(new Date(today.getTime() - day * 86400000))),
    );
  const diary = createDiaryStore(session.fetch, session.storageUrl, session.webId);
  for (let day = 6; day >= 0; day--) {
    for (const [hour, foods, tags] of [
      [8, ["Porridge", "Banana"], ["breakfast", "oats"]],
      [12, day % 2 ? ["Lentil soup", "Bread"] : ["Rice", "Roast vegetables"], ["lunch"]],
      [18, ["Baked potato", "Salad"], ["dinner"]],
    ] as const) {
      const at = new Date(today.getTime() - day * 86400000 + hour * 3600000);
      if (at > now) continue;
      await diary.save(
        {
          kind: "meal",
          at,
          foods: [...foods],
          ingredients: "",
          tags: [...tags],
          note: "Sample diary entry",
        },
        `sample-meal-${day}-${hour}`,
      );
    }
    if (day === 5 || day === 3 || day === 1)
      await diary.save(
        {
          kind: "symptom",
          at: new Date(today.getTime() - day * 86400000 + 16 * 3600000),
          symptomType: day === 3 ? "headache" : "bloating",
          severity: day === 3 ? 3 : 4,
          durationMinutes: 60,
          note: "Sample diary entry — no cause inferred.",
        },
        `sample-symptom-${day}`,
      );
  }
  await alreadyDone(() => store.write(COMPLETE, emptyHealthDocument(), { create: true }));
}
export function sampleGpx(date: Date): string {
  const points = Array.from(
    { length: 14 },
    (_, index) =>
      `<trkpt lat="${51.5 + index * 0.0006}" lon="${-0.12 + Math.sin(index / 3) * 0.002}"><ele>${25 + Math.sin(index / 3) * 8}</ele><time>${new Date(date.getTime() + index * 90000).toISOString()}</time></trkpt>`,
  ).join("");
  return `<?xml version="1.0"?><gpx version="1.1" creator="Solid Suite" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Riverside run</name><trkseg>${points}</trkseg></trk></gpx>`;
}
