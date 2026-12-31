// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  buildPhoto,
  buildTrash,
  documentUrl,
  identifier,
  parsePhoto,
  parseTrash,
  RestoreReceipt,
  TrashDoc,
  type TrashRecord,
} from "@jeswr/solid-photos";
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, OptionalAs, RequiredFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { mapConcurrent } from "@/lib/parallel";
import { isStrongEtag } from "@/lib/strong-etag";
import { PhotoIoError, type PhotoStorage } from "./io.js";
import { isOriginalExtension, thumbnailUrls } from "./upload.js";

export { buildTrash, parseTrash, TrashDoc, type TrashRecord };

function requireEtag(etag: string | null): string {
  if (!isStrongEtag(etag)) throw new TypeError("Trash operations require a strong ETag");
  return etag;
}

/** Copy metadata before replacing it with a durable ETag fence. Binaries remain until purge. */
export async function trashPhoto(
  io: PhotoStorage,
  originalUrl: string,
  id: string,
  actor: string,
  now: string,
): Promise<string> {
  const { photo, etag } = await io.loadPhoto(originalUrl);
  if (!photo) throw new TypeError("Not a photograph");
  const match = requireEtag(etag);
  const url = `${io.root}.trash/${identifier(id)}.ttl`;
  const activity = `${url}#restore-${crypto.randomUUID()}`;
  const dataset = buildTrash(url, photo, {
    originalUrl,
    actor,
    trashedAt: now,
    restoreActivity: activity,
  });
  await io.ensureContainers(["", ".trash/"]);
  await io.write(url, dataset, { create: true });
  // Keep the URL occupied across trash/purge cycles so a paused restore cannot
  // recreate metadata after its generation has been superseded.
  const tombstone = new Store();
  new RestoreReceipt(`${documentUrl(originalUrl)}#it`, tombstone, DataFactory).restoreActivity =
    activity;
  await io.write(originalUrl, tombstone, { etag: match });
  return url;
}
export async function restorePhoto(io: PhotoStorage, url: string): Promise<string> {
  const { dataset, etag } = await io.read(url);
  const { photo, record } = parseTrash(url, dataset);
  const match = requireEtag(etag);
  if (record.state === "purging") throw new TypeError("Cannot restore a purging photo");
  const activity = record.restoreActivity ?? `${documentUrl(url)}#restore-${crypto.randomUUID()}`;
  new TrashDoc(`${documentUrl(url)}#trash`, dataset, DataFactory).restoreActivity = activity;
  const claimed = await claim(io, url, dataset, match, "restoring");
  // Persist the same receipt atomically with creation, including when the response is lost.
  const live = buildPhoto(record.originalUrl, photo);
  new RestoreReceipt(`${record.originalUrl}#it`, live, DataFactory).restoreActivity = activity;
  try {
    await io.write(record.originalUrl, live, { create: true });
  } catch (error) {
    if (!(error instanceof PhotoIoError) || error.status !== 412) throw error;
    const existing = await io.read(record.originalUrl);
    const receipt = new RestoreReceipt(`${record.originalUrl}#it`, existing.dataset, DataFactory);
    if (receipt.restoreActivity !== activity) throw error;
    if (!parsePhoto(record.originalUrl, existing.dataset)) {
      // Only this generation's tombstone may become live, using its current ETag.
      await io.write(record.originalUrl, live, { etag: requireEtag(existing.etag) });
    }
  }
  await io.remove(url, claimed);
  return record.originalUrl;
}

/** A conditional state write fences stale readers before any side effects. */
async function claim(
  io: PhotoStorage,
  url: string,
  dataset: DatasetCore,
  etag: string,
  state: NonNullable<TrashRecord["state"]>,
): Promise<string> {
  new TrashDoc(`${documentUrl(url)}#trash`, dataset, DataFactory).state = state;
  const result = await io.write(url, dataset, { etag });
  if (result.etag) return requireEtag(result.etag);
  // CSS may omit PUT validators. Only use a read's validator for the same claim,
  // including its receipt and photo data, across blank-node relabeling.
  const current = await io.read(url);
  if (!isomorphic([...dataset], [...current.dataset])) throw new PhotoIoError(url, 412);
  return requireEtag(current.etag);
}

async function requireMissing(io: PhotoStorage, record: TrashRecord): Promise<void> {
  try {
    const { dataset } = await io.read(record.originalUrl);
    const receipt = new RestoreReceipt(`${record.originalUrl}#it`, dataset, DataFactory);
    if (
      record.restoreActivity !== undefined &&
      receipt.restoreActivity === record.restoreActivity &&
      !parsePhoto(record.originalUrl, dataset)
    )
      return;
  } catch (error) {
    if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410)) return;
    throw error;
  }
  throw new TypeError("Cannot purge binaries while the original description exists");
}

// HTTP versions are part of the purge claim. A later visit cannot tell a
// replacement from the original by taking a new HEAD as permission to delete.
const ETAG = "http://www.w3.org/2007/ont/httph#etag";

/** A reason we can show without exposing a document address or server response. */
export class PurgeBlockedError extends Error {}

/** Purge only app-owned binaries matching the metadata resource's identifier. */
async function preparePurge(
  io: PhotoStorage,
  url: string,
  shown?: ReadonlyMap<string, string | null>,
) {
  const { dataset, etag } = await io.read(url);
  if (shown && shown.get(url) !== etag) throw new PhotoIoError(url, 412);
  const { photo, record } = parseTrash(url, dataset);
  const match = requireEtag(etag);
  const prefix = `${io.root}items/`;
  if (!record.originalUrl.startsWith(prefix)) throw new TypeError("Cannot purge imported binaries");
  const id = identifier(record.originalUrl.slice(prefix.length).replace(/\.ttl$/, ""));
  const originalPrefix = `${io.root}originals/${id}.`;
  const extension = photo.contentUrl.slice(originalPrefix.length);
  if (
    !photo.contentUrl.startsWith(originalPrefix) ||
    !isOriginalExtension(extension) ||
    (photo.thumbnailUrl !== undefined && !thumbnailUrls(io.root, id).includes(photo.thumbnailUrl))
  ) {
    throw new TypeError("Cannot purge binaries outside the photo's managed paths");
  }
  if (record.state === "restoring") throw new TypeError("Cannot purge a restoring photo");
  await requireMissing(io, record);
  // The original item is already a tombstone. Album membership can still name
  // that item for a restore. Protect other references to the actual files.
  const files = [photo.contentUrl];
  if (photo.thumbnailUrl) files.push(photo.thumbnailUrl);
  const pinned = await Promise.all(
    files.map(async (file) => {
      const version = await io.currentVersion(file);
      if (version && record.state === "purging") {
        const node = new TermWrapper(file, dataset, DataFactory);
        let previous: string;
        try {
          previous = RequiredFrom.subjectPredicate(node, ETAG, LiteralAs.string);
        } catch {
          throw new PurgeBlockedError(
            "Photos couldn't check the file version from the interrupted deletion. The remaining files were kept.",
          );
        }
        if (previous !== version) throw new PhotoIoError(file, 412);
      }
      return { file, version };
    }),
  );
  return { url, match, pinned };
}

type Prepared = Awaited<ReturnType<typeof preparePurge>>;

/** One reference scan for a selection at each destructive step. A failed
 * photo stays in Trash and never advances to the next step. */
export async function purgeSelection(
  io: PhotoStorage,
  urls: readonly string[],
  limit: number,
  progress: () => void,
  shown?: ReadonlyMap<string, string | null>,
) {
  const failures: { url: string; error: unknown }[] = [];
  const fail = (url: string, error: unknown) => {
    failures.push({ url, error });
    progress();
  };
  async function step<T extends { url: string }, U>(
    jobs: readonly T[],
    work: (job: T) => Promise<U>,
  ) {
    const next = await mapConcurrent(
      jobs,
      async (job) => {
        try {
          return [await work(job)];
        } catch (error) {
          fail(job.url, error);
          return [];
        }
      },
      limit,
    );
    return next.flat();
  }
  async function unused<T extends Prepared>(jobs: T[], index?: number) {
    const candidates = (job: T) =>
      index === undefined
        ? job.pinned
        : job.pinned.slice(index, index + 1).filter(({ version }) => version);
    const owners = new Map<string, string>();
    for (const job of jobs)
      for (const { file } of candidates(job)) owners.set(file, owners.has(file) ? "" : job.url);
    if (!owners.size) return jobs;
    try {
      const used = await io.references([...owners.keys()], owners);
      return jobs.filter((job) => {
        if (!candidates(job).some(({ file }) => !owners.get(file) || used.has(file))) return true;
        fail(
          job.url,
          new PurgeBlockedError(
            "Another photo, album or Trash record still uses this file. Photos kept it in your pod.",
          ),
        );
        return false;
      });
    } catch (error) {
      for (const job of jobs) fail(job.url, error);
      return [];
    }
  }
  const plans = await step(
    urls.map((url) => ({ url })),
    ({ url }) => preparePurge(io, url, shown),
  );
  let jobs = await step(await unused(plans), async (job) => {
    // Keep only file names and validators while scanning a large selection.
    const { dataset, etag } = await io.read(job.url);
    if (etag !== job.match) throw new PhotoIoError(job.url, 412);
    for (const { file, version } of job.pinned)
      OptionalAs.object(
        new TermWrapper(file, dataset, DataFactory),
        ETAG,
        version,
        LiteralFrom.string,
      );
    return { ...job, claimed: await claim(io, job.url, dataset, job.match, "purging") };
  });
  for (const index of [0, 1]) {
    jobs = await step(await unused(jobs, index), async (job) => {
      const target = job.pinned[index];
      if (target?.version) {
        // The reference scan can take long enough for this record to have
        // changed. Never take files from a replacement or a pending restore.
        const current = await io.read(job.url);
        if (
          current.etag !== job.claimed ||
          parseTrash(job.url, current.dataset).record.state !== "purging"
        )
          throw new PhotoIoError(job.url, 412);
        await io.remove(target.file, target.version);
      }
      return job;
    });
  }
  const purged = await step(jobs, async ({ url, claimed }) => {
    await io.remove(url, claimed);
    progress();
    return url;
  });
  return { purged, failures };
}

export async function purgePhoto(io: PhotoStorage, url: string): Promise<void> {
  const { failures } = await purgeSelection(io, [url], 1, () => {});
  if (failures[0]) throw failures[0].error;
}
