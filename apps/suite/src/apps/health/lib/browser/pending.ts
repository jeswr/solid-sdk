// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { z } from "zod";
import { deviceWritesEnded } from "@/lib/session/device-storage";
import type { PodSession } from "@/lib/session/pod-session";
import {
  type DoseRecord,
  doseIri,
  regimenOf,
  removeDose,
  sameAnswer,
  sameDose,
} from "../data/doses";
import { MOST_IN_A_MONTH } from "../data/import";
import {
  changeShard,
  type HealthStore,
  MANUAL,
  readShard,
  type WriteChecks,
} from "../data/metrics";
import { clinicalRecord } from "../data/records";
import {
  addMeasurement,
  doses,
  HealthIoError,
  METRICS,
  type Measurement,
  type MetricKind,
  mentions,
  monthKey,
  putDose,
  sameReading,
  storedReading,
} from "../model";
import { HealthPrivacyError } from "../model/privacy";
import { withQueueLock } from "./entry-lock";
import { HEALTH_PENDING_PREFIX } from "./pending-key";

type Account = Pick<PodSession, "webId" | "storageUrl" | "mode" | "active">;
const key = (account: Account, id: string) =>
  HEALTH_PENDING_PREFIX + JSON.stringify([account.webId, account.storageUrl, account.mode, id]);
const at = z.iso.datetime();
const value = z.object({
  kind: z.enum(Object.keys(METRICS) as MetricKind[]),
  value: z.number().positive(),
});
const schema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("reading"),
    id: z.uuid(),
    at,
    note: z.string().max(2000),
    parts: z
      .array(value)
      .min(1)
      .max(3)
      .refine(
        (parts) =>
          parts.length === 1 ||
          (parts[0]?.kind === "systolic" &&
            parts[1]?.kind === "diastolic" &&
            (parts.length === 2 || parts[2]?.kind === "heartRate")),
      ),
  }),
  z.object({
    type: z.literal("dose"),
    id: z.string().regex(/^dose-[0-9a-f-]{36}$/),
    name: z.string(),
    statement: z.string(),
    unconfirmed: z.literal(true).optional(),
    undo: z.literal(true).optional(),
    etag: z.string().nullable(),
    at,
    scheduledAt: at.nullable(),
    outcome: z.enum(["taken", "skipped"]),
  }),
]);
export type PendingEntry = z.infer<typeof schema>;
export type PendingReading = Extract<PendingEntry, { type: "reading" }>;
export type PendingDose = Extract<PendingEntry, { type: "dose" }>;
const active = (account: Account) => account.active?.() !== false && !deviceWritesEnded(account);

/** An individual key keeps two tabs from replacing each other's work. Never store an
 * authenticated request or use a URL from storage as the target of a write. */
export function keepEntry(account: Account, entry: PendingEntry) {
  if (!active(account)) throw new Error("Signed out");
  const path = key(account, entry.id);
  const value = JSON.stringify(schema.parse(entry));
  const previous = localStorage.getItem(path);
  if (previous !== null && previous !== value) throw new Error("Different entry");
  localStorage.setItem(path, value);
  if (localStorage.getItem(path) !== value) throw new Error("Storage unavailable");
}
export function waiting(account: Account) {
  const entries: PendingEntry[] = [];
  let unreadable = false;
  const prefix = key(account, "").slice(0, -2);
  for (let index = 0; index < localStorage.length; index++) {
    const path = localStorage.key(index);
    if (!path?.startsWith(prefix)) continue;
    try {
      const entry = schema.parse(JSON.parse(localStorage.getItem(path) ?? "null"));
      if (key(account, entry.id) !== path) throw new Error("Entry mismatch");
      entries.push(entry);
    } catch {
      // Leave any unreadable entry for the person to recover.
      unreadable = true;
    }
  }
  return { entries, unreadable };
}
export function stillWaiting(account: Account, entry: PendingEntry) {
  return (
    active(account) &&
    localStorage.getItem(key(account, entry.id)) === JSON.stringify(schema.parse(entry))
  );
}

type Action =
  | { kind: "discard" }
  | { kind: "undo"; store: HealthStore; local: boolean }
  | { kind: "send"; store: HealthStore };

/** The snapshot from a tab's list is only a candidate. Take ownership before checking
 * it, and check again before every conditional write. Only settlement of a confirmed
 * write can outlive sign-out, and only for those exact bytes in the original account. */
function processEntry(account: Account, candidate: PendingEntry, action: Action) {
  const entry = schema.parse(candidate);
  const path = key(account, entry.id);
  let value = JSON.stringify(entry);
  const present = () => localStorage.getItem(path) === value;
  const stale = new Error("Entry no longer queued");
  const check = () => {
    if (!active(account) || !present()) throw stale;
  };
  return withQueueLock(async () => {
    // Another tab may have finished between the tap and our turn. This is now
    // an Undo of a saved answer. Never use the slot to guess which dose it was.
    if (action.kind === "undo" && entry.type === "dose" && !present()) {
      await removeDose(action.store, pendingDose(action.store, entry), {
        requireMatch: true,
        onAttempt: () => {
          if (!active(account) || localStorage.getItem(path) !== null)
            throw new HealthIoError(412, "undo dose");
        },
      });
      return true;
    }
    let accepted = false;
    const checks = {
      onAttempt: check,
      onAccepted: () => {
        accepted = true;
      },
    };
    let confirmed = false;
    let settled = false;
    try {
      check();
      if (
        entry.type === "dose" &&
        action.kind !== "discard" &&
        (entry.undo || (action.kind === "undo" && !action.local))
      ) {
        // Record the direction before touching the pod. Even if this tab closes
        // or cleanup fails, a retry must never put an undone answer back.
        if (!entry.undo) {
          value = JSON.stringify(schema.parse({ ...entry, undo: true }));
          localStorage.setItem(path, value);
          check();
        }
        await removeDose(action.store, pendingDose(action.store, entry), checks);
      } else if (action.kind === "send")
        await writeEntry(action.store, account.webId, entry, checks);
      confirmed = true;
    } catch (error) {
      // A sign-out can reject the PUT's reply or the following privacy check.
      // Preserve a copy if that check actually removed the newly created file.
      if (accepted && !active(account) && !(error instanceof HealthPrivacyError && error.removed))
        confirmed = true;
      if (error !== stale) throw error;
    } finally {
      if (confirmed && present()) {
        localStorage.removeItem(path);
        settled = !present();
      }
    }
    if (confirmed && !settled && present()) throw new Error("Storage unavailable");
    return settled && active(account);
  });
}

export const forgetEntry = (account: Account, entry: PendingEntry) =>
  processEntry(account, entry, { kind: "discard" });
/** Capture the exact queued value at the tap, before waiting for any send. */
export function prepareDoseUndo(
  store: HealthStore,
  account: Account,
  entry: PendingDose,
  local: boolean,
) {
  const queued = stillWaiting(account, entry);
  return async () => {
    if (!queued || !(await processEntry(account, entry, { kind: "undo", store, local })))
      throw new HealthIoError(412, "undo dose");
  };
}
export const sendEntry = (store: HealthStore, account: Account, entry: PendingEntry) =>
  processEntry(account, entry, { kind: "send", store });

export function manualReadings(
  store: Pick<HealthStore, "base">,
  entry: PendingReading,
): Measurement[] {
  const at = new Date(entry.at);
  const url = `${store.base}observations/${monthKey(at)}.ttl`;
  return entry.parts.map(({ kind, value }) => ({
    iri: `${url}#${entry.id}-${kind}`,
    at,
    kind,
    value,
    note: entry.note,
    source: MANUAL,
  }));
}
export function pendingDose(store: Pick<HealthStore, "base">, entry: PendingDose): DoseRecord {
  const input = {
    id: entry.id,
    statement: entry.statement,
    outcome: entry.outcome,
    at: new Date(entry.at),
    scheduledAt: entry.scheduledAt ? new Date(entry.scheduledAt) : null,
  };
  return { ...input, iri: doseIri(store, input) };
}

export class LogConflict extends Error {
  readonly status = 412;
}
const changed = () =>
  new LogConflict("This entry changed on your pod. Check it before discarding the copy here.");

/** One conditional change for the entire reading, including both halves of a pressure.
 * If the reply went missing, verify the existing entry. Never overwrite a correction. */
export async function writeManual(
  store: HealthStore,
  owner: string,
  readings: readonly Measurement[],
  checks?: WriteChecks,
) {
  const path = `observations/${monthKey((readings[0] as Measurement).at)}.ttl`;
  await changeShard(
    store,
    path,
    async (document) => {
      const present = readings.filter(({ iri }) => mentions(document, iri));
      if (present.length) {
        if (
          present.length !== readings.length ||
          !present.every((item) => {
            const previous = storedReading(document, item);
            return (
              previous &&
              sameReading(previous, item) &&
              document.observation(item.iri).patient === owner
            );
          })
        )
          throw changed();
        await store.confirm(store.base + path, undefined);
        return false;
      }
      if ([...document.observations].length + readings.length > MOST_IN_A_MONTH)
        throw new LogConflict("This month is full. It can hold 10,000 readings.");
      for (const reading of readings) {
        addMeasurement(document, reading);
        document.observation(reading.iri).patient = owner;
      }
      return true;
    },
    checks,
  );
}

/** Re-open the medicine and the month's doses on every tap or retry. A more recent decision
 * made elsewhere always wins. Deleted or changed medicines require the person to review. */
export async function writeEntry(
  store: HealthStore,
  owner: string,
  entry: PendingEntry,
  checks: WriteChecks,
) {
  if (entry.type === "reading")
    return writeManual(store, owner, manualReadings(store, entry), checks);
  const dose = pendingDose(store, entry);
  const url = dose.iri.split("#")[0] as string;
  let proposed = false;
  let accepted = false;
  try {
    await changeShard(
      store,
      url,
      async (document) => {
        // Use the address from the pod and read the version, patient and product together.
        // A retry after a concurrent change to the dose month must recheck the medicine too.
        const path = (await store.listing("medications/")).find(
          (item) => item === entry.statement.split("#")[0],
        );
        const source = path ? await readShard(store, path) : null;
        const statement =
          source &&
          [...source.document.medicationStatements].find((item) => item.value === entry.statement);
        if (!statement || statement.patient !== owner || !entry.etag || entry.etag !== source?.etag)
          throw new LogConflict(
            "The medicine changed. Check the medicine and its doses before discarding the copy here.",
          );
        dose.regimen = regimenOf(clinicalRecord(entry.statement, source.document, "medications"));
        const stored = doses(document);
        const known = stored.find(({ iri }) => iri === dose.iri);
        if (known && sameAnswer(known, dose)) {
          await store.confirm(url, undefined);
          return false;
        }
        if (mentions(document, dose.iri) || stored.some((previous) => sameDose(previous, dose)))
          throw changed();
        putDose(document, { ...dose, medication: statement.medication, patient: owner });
        proposed = true;
        return true;
      },
      {
        folder: "doses/",
        ...checks,
        onAccepted: () => {
          accepted = true;
          checks.onAccepted?.();
        },
      },
    );
  } catch (error) {
    // Only a lost PUT response can be settled by reading back the exact
    // operation. Never turn a failed permission or privacy check into success.
    if (!proposed || accepted || !(error instanceof TypeError)) throw error;
    const source = await readShard(store, url).catch(() => null);
    const found = source && doses(source.document).find((answer) => answer.iri === dose.iri);
    if (!found || !sameAnswer(found, dose)) throw error;
    checks.onAttempt?.();
    await store.confirm(url, undefined);
  }
}
