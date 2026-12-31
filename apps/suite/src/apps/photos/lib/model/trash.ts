// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  buildPhoto,
  buildTrash,
  documentUrl,
  identifier,
  type Photo,
  parsePhoto,
  parseTrash,
  RestoreReceipt,
  TrashDoc,
  type TrashRecord,
} from "@jeswr/solid-photos";
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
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

/** Keep versions with the move, including across visits before the first purge. */
const ETAG = "http://www.w3.org/2007/ont/httph#etag";

function pin(dataset: DatasetCore, file: string, version: string | undefined) {
  OptionalAs.object(new TermWrapper(file, dataset, DataFactory), ETAG, version, LiteralFrom.string);
}

function pinnedVersion(dataset: DatasetCore, file: string) {
  return OptionalFrom.subjectPredicate(new TermWrapper(file, dataset, DataFactory), ETAG, LiteralAs.string);
}

async function confirmCopy(io: PhotoStorage, url: string, dataset: DatasetCore) {
  const stored = await io.read(url);
  if (!isomorphic([...dataset], [...stored.dataset])) throw new PhotoIoError(url, 412);
  return stored.etag;
}

/** Copy metadata before replacing it with a durable ETag fence. Binaries remain until purge. */
export async function trashPhoto(
  io: PhotoStorage,
  originalUrl: string,
  id: string,
  actor: string,
  now: string,
  selected?: string | null,
): Promise<string> {
  const { photo, etag } = await io.loadPhoto(originalUrl);
  if (!photo) throw new TypeError("Not a photograph");
  const match = requireEtag(etag);
  if (selected !== undefined && match !== selected) throw new PhotoIoError(originalUrl, 412);
  const url = `${io.root}.trash/${identifier(id)}.ttl`;
  const activity = `${url}#restore-${crypto.randomUUID()}`;
  const dataset = buildTrash(url, photo, {
    originalUrl,
    actor,
    trashedAt: now,
    restoreActivity: activity,
  });
  for (const file of [photo.contentUrl, photo.thumbnailUrl]) {
    if (file?.startsWith(`${io.root}originals/`) || file?.startsWith(`${io.root}thumbs/`))
      // A move doesn't delete the binary. Older pods may provide a
      // validator only later, when the person actually asks for deletion.
      pin(dataset, file, await io.currentVersion(file).catch(() => undefined));
  }
  await io.ensureContainers(["", ".trash/"]);
  await io.write(url, dataset, { create: true });
  await confirmCopy(io, url, dataset);
  // Keep the URL occupied across trash/purge cycles so a paused restore cannot
  // recreate metadata after its generation has been superseded.
  const tombstone = new Store();
  new RestoreReceipt(`${documentUrl(originalUrl)}#it`, tombstone, DataFactory).restoreActivity =
    activity;
  await io.write(originalUrl, tombstone, { etag: match });
  await confirmCopy(io, originalUrl, tombstone);
  return url;
}
export async function restorePhoto(io: PhotoStorage, url: string): Promise<string> {
  const { dataset, etag } = await io.read(url);
  const { photo, record } = parseTrash(url, dataset);
  const match = requireEtag(etag);
  if (record.state === "purging") throw new TypeError("Cannot restore a purging photo");
  // Restoring can reopen access to album members. Never reopen a replacement.
  if (!record.state) {
    for (const file of [photo.contentUrl, photo.thumbnailUrl]) {
      if (!file) continue;
      const version = pinnedVersion(dataset, file);
      if (version && (await io.currentVersion(file)) !== version) throw new PhotoIoError(file, 412);
    }
  }
  const activity = record.restoreActivity ?? `${documentUrl(url)}#restore-${crypto.randomUUID()}`;
  new TrashDoc(`${documentUrl(url)}#trash`, dataset, DataFactory).restoreActivity = activity;
  const claimed = await claim(io, url, dataset, match, "restoring");
  // Persist the same receipt atomically with creation, including when the response is lost.
  const live = buildPhoto(record.originalUrl, photo);
  new RestoreReceipt(`${record.originalUrl}#it`, live, DataFactory).restoreActivity = activity;
  let alreadyRestored = false;
  try {
    await io.write(record.originalUrl, live, { create: true });
  } catch (error) {
    if (!(error instanceof PhotoIoError) || error.status !== 412) throw error;
    const existing = await io.read(record.originalUrl);
    const receipt = new RestoreReceipt(`${record.originalUrl}#it`, existing.dataset, DataFactory);
    if (receipt.restoreActivity !== activity) throw error;
    alreadyRestored = Boolean(parsePhoto(record.originalUrl, existing.dataset));
    if (!alreadyRestored) {
      // Only this generation's tombstone may become live, using its current ETag.
      await io.write(record.originalUrl, live, { etag: requireEtag(existing.etag) });
    }
  }
  // A previous attempt may already have succeeded and been edited. Its
  // receipt proves that restore. A new write must be readable in full.
  if (!alreadyRestored) await confirmCopy(io, record.originalUrl, live);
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
  return requireEtag(await confirmCopy(io, url, dataset));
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

/** A reason we can show without exposing a document address or server response. */
export class PurgeBlockedError extends Error {}

/** Purge only app-owned binaries matching the metadata resource's identifier. */
function managedFiles(io: PhotoStorage, { photo, record }: { photo: Photo; record: TrashRecord }) {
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
  return photo.thumbnailUrl ? [photo.contentUrl, photo.thumbnailUrl] : [photo.contentUrl];
}

/** An interrupted deletion from before versions were saved needs a fresh
 * choice about the files that are there now. Never include it in Empty trash. */
export async function remainingFiles(
  io: PhotoStorage,
  copy: ReturnType<typeof parseTrash>,
  dataset: DatasetCore,
) {
  const versions = new Map<string, string>();
  for (const file of managedFiles(io, copy)) {
    if (pinnedVersion(dataset, file)) continue;
    const version = await io.currentVersion(file);
    if (version) versions.set(file, version);
  }
  return versions;
}

async function preparePurge(
  io: PhotoStorage,
  url: string,
  shown?: ReadonlyMap<string, string | null>,
  reviewed?: ReadonlyMap<string, string>,
) {
  const { dataset, etag } = await io.read(url);
  if (shown && shown.get(url) !== etag) throw new PhotoIoError(url, 412);
  const copy = parseTrash(url, dataset);
  const { record } = copy;
  const match = requireEtag(etag);
  const files = managedFiles(io, copy);
  if (record.state === "restoring") throw new TypeError("Cannot purge a restoring photo");
  await requireMissing(io, record);
  // The original item is already a tombstone. Album membership can still name
  // that item for a restore. Protect other references to the actual files.
  const pinned = await Promise.all(
    files.map(async (file) => {
      const version = await io.currentVersion(file);
      if (version) {
        const previous = pinnedVersion(dataset, file) ?? (shown && reviewed?.get(file));
        if (previous === undefined && record.state === "purging") {
          throw new PurgeBlockedError(
            "Photos couldn't check the file version from the interrupted deletion. The remaining files were kept.",
          );
        }
        if (previous !== undefined && previous !== version) throw new PhotoIoError(file, 412);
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
  reviewed?: ReadonlyMap<string, string>,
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
        ? job.pinned.filter(({ version }) => version)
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
    ({ url }) => preparePurge(io, url, shown, reviewed),
  );
  let jobs = await step(await unused(plans), async (job) => {
    // Keep only file names and validators while scanning a large selection.
    const { dataset, etag } = await io.read(job.url);
    if (etag !== job.match) throw new PhotoIoError(job.url, 412);
    for (const { file, version } of job.pinned) pin(dataset, file, version);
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
