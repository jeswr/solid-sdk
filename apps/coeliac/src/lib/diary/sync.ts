// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * Flush the optimistic outbox to the pod (UX invariant #2 — writes persist
 * asynchronously; the cache is the source of truth for the UI). Each pending
 * record is serialised via `@jeswr/solid-health-diary` and PUT under the
 * ACL-protected diary root; success flips it to `synced`, a failure to `error`
 * (retried next flush). All writes go through the injected StorageClient; the diary
 * root's owner-only ACL is ensured (written first) before any resource write.
 */
import {
  serializeMeal,
  serializeProtocol,
  serializeSymptom,
  serializeToleranceConclusion,
} from "@jeswr/solid-health-diary";
import type {
  DiaryStore,
  StoredConclusion,
  StoredGeneticSummary,
  StoredMeal,
  StoredProtocol,
  StoredSymptom,
} from "../cache/diary-store";
import { serializeWrite } from "../serialize-write";
import type { PodStorage } from "../pod/client";
import { writeGeneticSummary } from "../genetics/summary";
import { podErrorMessage } from "../pod/errors";
import { ensureDiaryReady, putResource } from "../pod/pod-fs";
import { storedConclusionToData, storedProtocolToData } from "../protocol/persist";

/** The authed context a flush needs. */
export interface SyncContext {
  storage: PodStorage;
  webId: string;
  storageRoot: string;
}

/** Serialise + PUT one meal to the pod (ACL ensured first). */
export async function syncMeal(ctx: SyncContext, meal: StoredMeal): Promise<void> {
  await ensureDiaryReady(ctx.storage, ctx.storageRoot, ctx.webId);
  const body = await serializeMeal(meal.url, {
    startTime: new Date(meal.startTime),
    created: new Date(meal.createdAt),
    context: meal.context,
    portion: meal.portion,
    venue: meal.venue,
    note: meal.note,
    patient: ctx.webId,
    items: meal.items,
    exposures: meal.exposures,
  });
  await putResource(ctx.storage, meal.url, body);
}

/** Serialise + PUT one symptom to the pod (ACL ensured first). */
export async function syncSymptom(ctx: SyncContext, symptom: StoredSymptom): Promise<void> {
  await ensureDiaryReady(ctx.storage, ctx.storageRoot, ctx.webId);
  const body = await serializeSymptom(symptom.url, {
    symptomType: symptom.symptomType,
    onset: new Date(symptom.onset),
    created: new Date(symptom.createdAt),
    severity: symptom.severity,
    note: symptom.note,
    patient: ctx.webId,
  });
  await putResource(ctx.storage, symptom.url, body);
}

/** Serialise + PUT one elimination protocol to the pod (ACL ensured first). */
export async function syncProtocol(ctx: SyncContext, protocol: StoredProtocol): Promise<void> {
  await ensureDiaryReady(ctx.storage, ctx.storageRoot, ctx.webId);
  const data = storedProtocolToData(protocol);
  const body = await serializeProtocol(protocol.url, { ...data, patient: data.patient ?? ctx.webId });
  await putResource(ctx.storage, protocol.url, body);
}

/** Immediate edits and the outbox share one queue per resource in this page. */
export function flushProtocol(ctx: SyncContext, store: DiaryStore, protocol: StoredProtocol) {
  return serializeWrite(protocol.url, async () => {
    // An outbox pass may have paused on an earlier record. Re-read at the
    // head of the queue instead of sending its potentially obsolete phase.
    const current = await store.getProtocol(protocol.ulid);
    if (!current || store.isPurged()) return "superseded";
    if (current.sync === "synced") return "already-synced";
    try {
      await syncProtocol(ctx, current);
      return (await store.markProtocolSync(current, "synced")) ? "synced" : "superseded";
    } catch (err) {
      await store.markProtocolSync(current, "error", podErrorMessage(err));
      throw err;
    }
  });
}

/** Serialise + PUT one tolerance conclusion to the pod (ACL ensured first). */
export async function syncConclusion(ctx: SyncContext, conclusion: StoredConclusion): Promise<void> {
  await ensureDiaryReady(ctx.storage, ctx.storageRoot, ctx.webId);
  const data = storedConclusionToData(conclusion);
  const body = await serializeToleranceConclusion(conclusion.url, {
    ...data,
    patient: data.patient ?? ctx.webId,
  });
  await putResource(ctx.storage, conclusion.url, body);
}

/**
 * Serialise + PUT the genetic summary to the pod (owner-only ACL ensured first).
 * The write goes through the model's consent/coverage guardrails
 * ({@link writeGeneticSummary}) — the cached record is always consented (`true` by
 * construction), so this re-affirms consent at the write boundary.
 */
export async function syncGeneticSummary(
  ctx: SyncContext,
  summary: StoredGeneticSummary,
): Promise<void> {
  await writeGeneticSummary(
    { storage: ctx.storage, webId: ctx.webId, storageRoot: ctx.storageRoot },
    {
      markers: summary.markers,
      interpretation: summary.interpretation,
      sourceType: summary.sourceType,
      enteredManually: summary.sourceType === "manual",
      coeliacGeneticRisk: summary.coeliacGeneticRisk,
      coverageComplete: summary.coverageComplete,
      consentGiven: true,
      patient: ctx.webId,
      created: new Date(summary.createdAt),
    },
  );
}

/** The outcome of a flush pass. */
export interface FlushResult {
  synced: number;
  failed: number;
}

/**
 * Flush every pending/errored record to the pod, updating each record's sync
 * state in the store. Never throws — a per-record failure marks that record
 * `error` and the flush continues (offline-tolerant; retried next pass).
 */
export async function flushOutbox(ctx: SyncContext, store: DiaryStore): Promise<FlushResult> {
  const { meals, symptoms, protocols, conclusions, genetics } = await store.pending();
  let synced = 0;
  let failed = 0;
  for (const meal of meals) {
    try {
      await syncMeal(ctx, meal);
      await store.markMealSync(meal.ulid, "synced");
      synced += 1;
    } catch (err) {
      await store.markMealSync(meal.ulid, "error", podErrorMessage(err));
      failed += 1;
    }
  }
  for (const symptom of symptoms) {
    try {
      await syncSymptom(ctx, symptom);
      await store.markSymptomSync(symptom.ulid, "synced");
      synced += 1;
    } catch (err) {
      await store.markSymptomSync(symptom.ulid, "error", podErrorMessage(err));
      failed += 1;
    }
  }
  // Protocols first. Track those still NOT on the pod after this pass so a confirmed
  // conclusion is never persisted without its completed-protocol evidence resource.
  const unsyncedProtocolUlids = new Set(protocols.map((p) => p.ulid));
  for (const protocol of protocols) {
    try {
      const result = await flushProtocol(ctx, store, protocol);
      if (result === "superseded") continue;
      unsyncedProtocolUlids.delete(protocol.ulid);
      if (result === "synced") synced += 1;
    } catch {
      failed += 1;
    }
  }
  for (const conclusion of conclusions) {
    // Defer a conclusion whose source protocol has not yet landed on the pod — it is
    // left pending and retried on the next flush (dependency-ordered write).
    if (conclusion.protocolUlid && unsyncedProtocolUlids.has(conclusion.protocolUlid)) continue;
    try {
      await syncConclusion(ctx, conclusion);
      await store.markConclusionSync(conclusion.ulid, "synced");
      synced += 1;
    } catch (err) {
      await store.markConclusionSync(conclusion.ulid, "error", podErrorMessage(err));
      failed += 1;
    }
  }
  if (genetics.length > 0) {
    // Re-read the CURRENT genetic record right before writing so reconcile never
    // flushes a stale snapshot on top of a newer save that landed after `pending()`.
    const current = await store.getGeneticSummary();
    if (current && current.sync !== "synced") {
      try {
        await syncGeneticSummary(ctx, current);
        // Discriminate by rev so a stale completion never marks a NEWER summary
        // synced (see markGeneticSync).
        await store.markGeneticSync(current.rev, "synced");
        synced += 1;
      } catch (err) {
        await store.markGeneticSync(current.rev, "error", podErrorMessage(err));
        failed += 1;
      }
    }
  }
  return { synced, failed };
}
