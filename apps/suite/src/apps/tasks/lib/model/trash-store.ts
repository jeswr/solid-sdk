// AUTHORED-BY GPT-6.3 Astra
import { isomorphic } from "rdf-isomorphic";
import { ModelError } from "./errors";
import { type RdfIO, type Resource, readEach, requireEtag } from "./io";
import { projectFolder, Store } from "./rdf";
import {
  type DeletedDocument,
  type DeletedItem,
  documentIn,
  isExpired,
  originalProject,
  readTrashCopy,
  TooLargeForTrash,
  trashCopy,
  trashedProjectNames,
  trashFolder,
  trashName,
} from "./trash";

export const passing = (status: number) => [408, 425, 429, 500, 502, 503, 504].includes(status);
const gone = (error: unknown) => error instanceof ModelError && [404, 410].includes(error.status);
const refusal = (error: unknown) =>
  error instanceof ModelError &&
  error.status >= 400 &&
  error.status < 500 &&
  !passing(error.status);

/** Only a definite refusal can allow a deletion to go ahead without a copy. */
export function noCopy(error: unknown) {
  if (error instanceof TooLargeForTrash) return 413;
  if (error instanceof ModelError && (refusal(error) || [501, 507].includes(error.status)))
    return error.status;
  throw error;
}

export type Kept = { copy: Resource; skipped?: never } | { skipped: number; copy?: never };
export type TrashContents = NonNullable<Awaited<ReturnType<typeof readTrashCopy>>>;

/** Restoring or purging a copy needs a conditional DELETE. If even the GET had no
 * usable validator, wait for the pod before giving up the original. */
export function confirmedCopy(copy: Resource): Kept {
  try {
    requireEtag(copy.etag);
  } catch {
    throw new Error("Couldn't confirm the copy in Trash. Try again.");
  }
  return { copy };
}

export const sameDocument = (a: DeletedDocument, b: DeletedDocument) =>
  a.url === b.url && isomorphic([...a.dataset], [...b.dataset]);

/** A reply can be lost after creation. Only the exact intended document counts as success. */
export async function createOnce(io: RdfIO, document: DeletedDocument): Promise<Resource> {
  try {
    return await io.write(document.url, document.dataset, { create: true });
  } catch (error) {
    if (!(error instanceof ModelError && [409, 412].includes(error.status))) throw error;
    const found = await io.optional(document.url);
    if (!found || !sameDocument(found, document)) throw new ModelError(409, document.url);
    return found;
  }
}

export async function privateTrash(
  io: RdfIO,
  folder: string,
  url: string,
  protect: (target: string) => Promise<void>,
) {
  await protect(folder);
  if (await io.folder(folder)) await protect(folder);
  // An old resource ACL can outlive a document, even in a private folder.
  await protect(url);
}

interface Attempt {
  etag: string;
  id: string;
  deletedAt: Date;
}

/** Only a retry hint. A fresh read still has to confirm every document in the copy. */
export interface TrashAttempts {
  read(original: string): Attempt | undefined;
  write(original: string, attempt: Attempt | undefined): void;
}

/** One copy per deletion, even when the pod never answers a successful PUT or DELETE. */
export class TrashStore {
  readonly folder: string;
  private readonly attempts = new Map<string, Attempt>();
  constructor(
    private readonly io: RdfIO,
    private readonly projects: string,
    private readonly webId: string,
    private readonly now: () => Date,
    private readonly uuid: () => string,
    private readonly protect: (target: string) => Promise<void>,
    private readonly recovery?: TrashAttempts,
  ) {
    this.folder = trashFolder(projects);
  }

  async projectNames(): Promise<string[]> {
    const members = await this.io.list(this.folder);
    return trashedProjectNames(members.filter((url) => documentIn(url, this.folder)));
  }

  async save(
    main: Resource,
    rest: Resource[],
    title: string,
    projectTitle?: string,
    io = this.io,
    queued = false,
  ): Promise<Kept> {
    const etag = requireEtag(main.etag);
    const project = originalProject(main.url, this.projects);
    if (!project) {
      if (main.url.startsWith(this.projects)) throw new ModelError(400, main.url);
      return { skipped: 403 };
    }
    // Other clients can choose names the reader cannot safely follow. Never delete an
    // original for a copy we would reject when opening Trash.
    const folder = projectFolder(project);
    for (const part of rest)
      if (!documentIn(part.url, folder) && !documentIn(part.url, `${folder}comments/`))
        throw new ModelError(400, part.url);
    const last = this.attempts.get(main.url) ?? this.recovery?.read(main.url);
    const retry = last?.etag === etag;
    const attempt = retry ? last : { etag, id: this.uuid(), deletedAt: this.now() };
    const { id, deletedAt } = attempt;
    const url = this.folder + trashName(main.url, this.projects, id);
    if (!documentIn(url, this.folder)) throw new ModelError(400, url);
    let dataset: Store;
    try {
      dataset = await trashCopy(url, [main, ...rest], {
        title,
        deletedAt,
        deletedBy: this.webId,
        ...(project === main.url ? {} : { project, projectTitle }),
      });
      // Offline, this check and creation belong to the delivery, before its dependent DELETE.
      if (!queued) await privateTrash(io, this.folder, url, this.protect);
    } catch (error) {
      return { skipped: noCopy(error) };
    }
    this.attempts.set(main.url, attempt);
    this.recovery?.write(main.url, attempt);
    const phase = { committed: false };
    try {
      return confirmedCopy(await io.write(url, dataset, { create: true }, phase));
    } catch (error) {
      // A failed read-back is no refusal. Nor is a collision proof of a successful save.
      if (phase.committed) throw error;
      if (error instanceof ModelError && [409, 412].includes(error.status)) {
        if (retry) {
          const saved = await this.read(url);
          if (
            +saved.item.deletedAt === +deletedAt &&
            sameDocument(saved.main, main) &&
            rest.length === saved.rest.length &&
            rest.every((doc) => saved.rest.some((part) => sameDocument(doc, part)))
          )
            return confirmedCopy(saved.resource);
        }
        this.finish(main.url);
        throw error;
      }
      return { skipped: noCopy(error) };
    }
  }

  finish(original: string) {
    this.attempts.delete(original);
    this.recovery?.write(original, undefined);
  }

  /** A refused delete may be tidied up only after seeing the original still in place. */
  async unused(original: Resource, kept: Kept, error: unknown, observed?: Resource) {
    if (
      kept.copy &&
      refusal(error) &&
      (observed ?? (await this.io.optional(original.url)))?.etag === original.etag
    ) {
      await this.drop(kept.copy);
      this.finish(original.url);
    }
  }

  async read(url: string, expected?: DeletedItem) {
    if (!documentIn(url, this.folder)) throw new ModelError(400, url);
    const resource = await this.io.read(url);
    const contents = await readTrashCopy(url, resource.dataset, this.projects);
    if (!contents) throw new TypeError("Couldn't read the copy in Trash.");
    const { item } = contents;
    if (
      expected &&
      (expected.etag !== resource.etag ||
        expected.original !== item.original ||
        +expected.deletedAt !== +item.deletedAt)
    )
      throw new ModelError(412, url);
    item.etag = resource.etag;
    return { ...contents, resource };
  }

  async drop(resource: Resource) {
    try {
      await this.io.remove(resource.url, resource.etag);
    } catch (error) {
      if (!gone(error) && (await this.io.optional(resource.url))) throw error;
    }
  }

  async purge(item: DeletedItem, clean: (copy: TrashContents) => Promise<void>) {
    const copy = await this.read(item.url, item).catch((error: unknown) => {
      if (!gone(error)) throw error;
    });
    if (!copy) return;
    requireEtag(copy.resource.etag);
    // Check the original and finish any outstanding work before losing the recovery copy.
    await clean(copy);
    await this.drop(copy.resource);
  }

  async load(clean: (copy: TrashContents) => Promise<void>) {
    const listed = (await this.io.list(this.folder)).filter(
      (url) => documentIn(url, this.folder) && !url.startsWith(`${this.folder}.clock-`),
    );
    const items: DeletedItem[] = [];
    let incomplete = false;
    let forbidden = false;
    for (const read of await readEach(listed, async (url) => (await this.read(url)).item)) {
      if (read.status === "fulfilled") items.push(read.value);
      else if (!gone(read.reason)) {
        incomplete = true;
        if (read.reason instanceof ModelError && read.reason.status === 403) forbidden = true;
      }
    }
    const old = items.filter(({ deletedAt }) => isExpired(deletedAt, +this.now()));
    const removed = new Set<string>();
    if (old.length) {
      const expired = await this.longThere(old).catch(() => []);
      for (const item of expired) {
        try {
          await this.purge(item, clean);
          removed.add(item.url);
        } catch {
          // Keep it visible and try again next time.
        }
      }
    }
    return {
      items: items
        .filter(({ url }) => !removed.has(url))
        .sort((a, b) => +b.deletedAt - +a.deletedAt || a.url.localeCompare(b.url)),
      incomplete,
      ...(forbidden ? { forbidden } : {}),
    };
  }

  /** Compare two times from the same pod listing. Neither a fast device nor a clock
   * correction on its own can erase a recently deleted task. */
  private async longThere(old: DeletedItem[]) {
    const clock = `${this.folder}.clock-${crypto.randomUUID()}.ttl`;
    await this.protect(this.folder);
    const marker = await this.io.write(clock, new Store(), { create: true });
    try {
      const times = new Map(
        (await this.io.members(this.folder)).map(({ url, modified }) => [url, modified]),
      );
      const now = times.get(clock);
      return old.filter(({ url }) => {
        const at = times.get(url);
        return at !== undefined && now !== undefined && isExpired(new Date(at), now);
      });
    } finally {
      await this.drop(marker).catch(() => {});
    }
  }
}
