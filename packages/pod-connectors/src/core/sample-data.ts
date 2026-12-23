// AUTHORED-BY Claude Opus 5.6
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { isStrongEtag } from "./pod-writer-policy.js";
import { Provenance } from "./provenance.js";
import type { PodWriter } from "./types.js";

export interface SampleRemoval {
  /** Documents that are gone, including any that were already missing. */
  readonly removed: readonly string[];
  /** Documents left alone, because they hold anything that is not solely sample data. */
  readonly kept: readonly string[];
}

/**
 * Remove the documents that demo runs of one connector wrote. `urls` is the host's record of
 * them and is not trusted: a document goes only when it is inside this connector's container,
 * every item in it is attributed to {@link DEMO_CONNECTOR} and to nobody else, and it is still
 * the exact version that was checked (If-Match). Anything else is reported as kept.
 */
export async function removeSampleData(
  writer: Pick<PodWriter, "read" | "remove" | "resolve">,
  urls: readonly string[],
  signal?: AbortSignal,
): Promise<SampleRemoval> {
  const ledger = writer.resolve(LEDGER);
  const root = ledger.slice(0, -LEDGER.length);
  const removed: string[] = [];
  const kept: string[] = [];
  for (const url of new Set(urls)) {
    signal?.throwIfAborted();
    const slug = url.slice(root.length);
    if (!url.startsWith(root) || !slug || /[?#]/.test(slug) || url === ledger) {
      kept.push(url);
      continue;
    }
    // An address that normalises to another one could climb out of the container.
    if (new URL(url).href !== url || !writer.remove) {
      kept.push(url);
      continue;
    }
    const stored = await writer.read(slug);
    if (!stored) {
      removed.push(url);
      continue;
    }
    if (!isStrongEtag(stored.etag) || !solelySample(url, root, stored.dataset)) {
      kept.push(url);
      continue;
    }
    signal?.throwIfAborted();
    try {
      await writer.remove(slug, { ifMatch: stored.etag });
      removed.push(url);
    } catch (error) {
      // Changed since it was read: it is somebody's data now.
      if ((error as { status?: unknown } | undefined)?.status !== 412) throw error;
      kept.push(url);
    }
  }
  return { removed, kept };
}

const LEDGER = "_provenance.ttl";

type StoredDataset = NonNullable<Awaited<ReturnType<PodWriter["read"]>>>["dataset"];

function solelySample(url: string, root: string, dataset: StoredDataset): boolean {
  const subjects = new Set<string>();
  const linked = new Set<string>();
  for (const { subject, object } of dataset) {
    if (subject.termType === "NamedNode") subjects.add(subject.value);
    if (object.termType === "NamedNode") linked.add(object.value);
  }
  for (const subject of subjects) {
    if (subject === url || subject === DEMO_CONNECTOR.iri) continue;
    if (!subject.startsWith(root)) {
      // The runner marks only its own items; something they link to is part of the sample.
      if (linked.has(subject)) continue;
      return false;
    }
    const { attributedTo } = new Provenance(subject, dataset, DataFactory);
    if (attributedTo.size !== 1 || !attributedTo.has(DEMO_CONNECTOR.iri)) return false;
  }
  return true;
}
