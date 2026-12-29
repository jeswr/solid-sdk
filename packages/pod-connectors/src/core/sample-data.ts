// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@rdfjs/types";
import { SampleRefusedError } from "./errors.js";
import { isStrongEtag } from "./pod-writer-policy.js";
import { solelySample, splitSample } from "./stored-records.js";
import type { PodWriter } from "./types.js";

/** One document a demo run wrote, and the version it left behind. */
export interface SampleDocument {
  readonly url: string;
  /** The ETag of that version. Without one the document counts as changed. */
  readonly etag?: string | undefined;
  /** In a `changed` result: the document holds real records too, and those will stay. */
  readonly mixed?: true;
}

export interface SampleRemoval {
  /**
   * Documents without sample data now: deleted, already missing, or, where they hold real records
   * too, written back without the sample items.
   */
  readonly removed: readonly string[];
  /** Documents left alone: they hold no sample data, or cannot be changed safely. */
  readonly kept: readonly string[];
  /**
   * Documents left alone because they are not the version the demo run wrote, although items in
   * them are still marked as sample data: a person may have edited one. Each carries its current version;
   * ask, then pass these back to remove the sample items in them.
   */
  readonly changed: readonly SampleDocument[];
}

/**
 * Remove what demo runs of one connector wrote. `documents` is the host's record of it and is not
 * trusted: a document changes only when it is inside this connector's container and still the
 * exact version on record (checked, then sent as If-Match). It is deleted when every item in it is
 * attributed to `DEMO_CONNECTOR` and to nobody else. When it holds anything more, only those items
 * go and the rest is written back, for a writer that can write. Anything else is left alone.
 */
export async function removeSampleData(
  writer: Pick<PodWriter, "read" | "remove" | "resolve"> & Partial<Pick<PodWriter, "write">>,
  documents: readonly SampleDocument[],
  signal?: AbortSignal,
): Promise<SampleRemoval> {
  const ledger = writer.resolve(LEDGER);
  const root = ledger.slice(0, -LEDGER.length);
  const removed: string[] = [];
  const kept: string[] = [];
  const changed: SampleDocument[] = [];
  for (const [url, version] of new Map(documents.map(({ url, etag }) => [url, etag]))) {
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
    const whole = solelySample(url, root, stored.dataset);
    const { items, rest } = splitSample(url, root, stored.dataset);
    if (!isStrongEtag(stored.etag) || (!whole && (!items.size || !writer.write))) {
      kept.push(url);
      continue;
    }
    if (stored.etag !== version) {
      changed.push({ url, etag: stored.etag, ...(!whole && { mixed: true as const }) });
      continue;
    }
    signal?.throwIfAborted();
    try {
      const conditions = { ifMatch: stored.etag };
      if (whole) await writer.remove(slug, conditions);
      // The same readers see less than before, so there is no destination to check again.
      else await writer.write?.({ ...REST, slug, dataset: rest }, conditions);
      removed.push(url);
    } catch (error) {
      // Changed since it was read: it is somebody's data now.
      if ((error as { status?: unknown } | undefined)?.status !== 412) throw error;
      kept.push(url);
    }
  }
  return { removed, kept, changed };
}

const LEDGER = "_provenance.ttl";
/** The document keeps its place in the Type Index, so its class is never looked at. */
const REST = { category: "", forClass: "", skipRegistration: true } as const;

/** Whether a document that a run wrote holds sample items, on their own or beside real ones. */
export function holdsSampleData(
  writer: Pick<PodWriter, "resolve">,
  url: string,
  dataset: DatasetCore,
): boolean {
  const root = writer.resolve(LEDGER).slice(0, -LEDGER.length);
  return splitSample(url, root, dataset).items.size > 0;
}

/**
 * Run a demo import against the pod without changing it, and refuse if any document it would
 * write or delete holds something that is not sample data. The demo run that follows checks each
 * document again, but only this finds the last one before the first is written.
 */
export function rehearsalWriter(
  adapterId: string,
  writer: PodWriter,
): { readonly writer: PodWriter; readonly refusal: () => SampleRefusedError | undefined } {
  const ledger = writer.resolve(LEDGER);
  const root = ledger.slice(0, -LEDGER.length);
  const overlay = new Map<string, Awaited<ReturnType<PodWriter["read"]>>>();
  let refused: SampleRefusedError | undefined;
  let version = 0;
  const check = async (slug: string) => {
    const url = writer.resolve(slug);
    if (overlay.has(url) || url === ledger) return url;
    const stored = await writer.read(slug);
    if (stored && !solelySample(url, root, stored.dataset)) {
      refused ??= new SampleRefusedError(adapterId);
      throw refused;
    }
    return url;
  };
  return {
    refusal: () => refused,
    writer: {
      webId: writer.webId,
      resolve: (slug) => writer.resolve(slug),
      verifyPrivateDestination: async () => true,
      confirmPrivateWrite: async () => true,
      async read(slug) {
        const url = writer.resolve(slug);
        return overlay.has(url) ? overlay.get(url) : writer.read(slug);
      },
      async write({ slug, dataset, category, forClass }) {
        const url = await check(slug);
        overlay.set(url, { dataset, etag: `"rehearsal-${++version}"` });
        return { url, category, forClass };
      },
      // Binary files are never sample items; the demo run itself only creates them.
      writeBinary: async ({ slug }) => ({ url: writer.resolve(slug), created: false }),
      async remove(slug) {
        overlay.set(await check(slug), undefined);
      },
      registerType: async () => ({ indexUrl: ledger }),
    },
  };
}
