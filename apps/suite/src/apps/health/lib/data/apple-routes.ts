// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// A route address comes only from Health's own workout ID, never a ZIP name or a value in RDF.
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import type { AppleRoutes } from "../browser/apple-export";
import { fingerprint } from "../browser/chunks";
import { type HealthDocument, HealthIoError, WorkoutFile } from "../model";
import { previewGpx } from "./gpx";
import type { HealthStore } from "./metrics";

const TYPE = "application/gpx+xml";
export const AT_ONCE = 3;
export const routeFields = (document: HealthDocument, iri: string) =>
  new WorkoutFile(iri, document, DataFactory);

export function ownRoute(store: Pick<HealthStore, "base">, iri: string) {
  const key = iri.slice(iri.lastIndexOf("#") + 1);
  const path = `workouts/${key}/route.gpx`;
  return { key, path, gpx: `${store.base}${path}` };
}
export interface RouteReceipt {
  iri: string;
  gpx: string;
  /** Only a file we created (or whose PUT reply was lost) can be removed by Undo. */
  routeDigest?: string;
}
export interface RouteCounts {
  linked: number;
  known: number;
  leftOut: number;
}
export interface RouteChoice {
  files: AppleRoutes;
  signal?: AbortSignal | undefined;
  onRoutes?: ((done: number) => void) | undefined;
}
export interface RouteCandidate {
  iri: string;
  references: readonly string[];
  /** Only a new workout or an earlier one without a file can receive a route. */
  link?: (receipt: RouteReceipt) => void;
}

export async function removeRoute(store: HealthStore, iri: string, etag: string | null) {
  if (!etag || !/^"[^"\r\n]*"$/.test(etag)) throw new HealthIoError(412, "check route version");
  await store.remove(ownRoute(store, iri).path, etag);
}

/** False for a file somebody replaced. A missing one is already undone. */
export async function removeMatchingRoute(
  store: HealthStore,
  receipt: { iri: string; routeDigest: string },
): Promise<boolean> {
  const route = ownRoute(store, receipt.iri);
  const file = await store.readRoute(route.key);
  if (!file) return true;
  if ((await fingerprint(file.xml)) !== receipt.routeDigest) return false;
  await removeRoute(store, receipt.iri, file.etag);
  return true;
}

/**
 * Decode and validate one GPX at a time. Only this small batch of uploads is in memory.
 * A failure is reported after every started write settles. Keep a receipt even for a lost
 * reply so an interrupted import can remove the file without having to download the ZIP again.
 */
export async function attachRoutes(
  store: HealthStore,
  document: HealthDocument,
  choice: RouteChoice,
  group: readonly RouteCandidate[],
  counts: RouteCounts,
  uploaded: Map<string, RouteReceipt>,
  initialize: () => Promise<void>,
) {
  const pending: { receipt: RouteReceipt; key: string; xml: string }[] = [];
  const links: {
    file: WorkoutFile;
    receipt: RouteReceipt;
    apply: (receipt: RouteReceipt) => void;
  }[] = [];
  for (const { iri, references, link } of group) {
    const { key, gpx } = ownRoute(store, iri);
    const file = routeFields(document, iri);
    counts.leftOut += references.length - 1;
    if (!link || file.specified) {
      if (link && file.gpx === gpx) counts.known++;
      else counts.leftOut++;
      // A yearly write raced a deletion or an edit. Don't leave our new file unattached.
      const prior = uploaded.get(iri);
      if (prior?.routeDigest && file.gpx !== gpx)
        await removeMatchingRoute(store, { iri, routeDigest: prior.routeDigest });
      uploaded.delete(iri);
      continue;
    }
    let receipt = uploaded.get(iri);
    if (!receipt) {
      // A later item in this batch may still have a receipt from a previous attempt.
      if (choice.signal?.aborted) continue;
      const entry = choice.files.get(references[0] as string);
      let xml: string;
      try {
        if (!entry) throw new TypeError("Missing GPX");
        xml = await entry.read();
        previewGpx(xml);
      } catch {
        counts.leftOut++;
        continue;
      }
      receipt = { iri, gpx, routeDigest: await fingerprint(xml) };
      pending.push({ receipt, key, xml });
    }
    links.push({ file, receipt, apply: link });
  }
  if (pending.length) {
    await initialize();
    await mapConcurrent(
      pending,
      async ({ receipt, key, xml }) => {
        if (choice.signal?.aborted) return;
        const result = await store.saveRoute(key, xml, () => uploaded.set(receipt.iri, receipt));
        if (result === "reused") delete receipt.routeDigest;
        uploaded.set(receipt.iri, receipt);
      },
      AT_ONCE,
    );
  }
  for (const { file, receipt, apply } of links) {
    if (!uploaded.has(receipt.iri)) continue;
    file.gpx = receipt.gpx;
    file.format = TYPE;
    apply(receipt);
    counts.linked++;
  }
}
