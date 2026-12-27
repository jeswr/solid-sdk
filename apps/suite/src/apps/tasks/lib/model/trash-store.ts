// AUTHORED-BY GPT-6.3 Astra
import { isomorphic } from "rdf-isomorphic";
import { ModelError } from "./errors";
import { type RdfIO, type Resource, readEach, requireEtag } from "./io";
import { NS, node, projectFolder, Store } from "./rdf";
import {
  type DeletedDocument,
  type DeletedItem,
  destinationKey,
  documentIn,
  isExpired,
  originalProject,
  phaseKey,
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

/** Convert a definite refusal into a useful reason for keeping the original. */
export function noCopy(error: unknown) {
  if (error instanceof TooLargeForTrash) return 413;
  if (error instanceof ModelError && (refusal(error) || [501, 507].includes(error.status)))
    return error.status;
  throw error;
}

export type TrashContents = NonNullable<Awaited<ReturnType<typeof readTrashCopy>>>;

/** Restoring or purging a copy needs a conditional DELETE. If even the GET had no
 * usable validator, wait for the pod before giving up the original. */
export function confirmedCopy(copy: Resource): Resource {
  try {
    requireEtag(copy.etag);
  } catch {
    throw new Error("Couldn't confirm the copy in Trash. Try again.");
  }
  return copy;
}

/** Each step takes the exact revision of the preceding step. Keep the embedded
 * documents untouched and date the deletion only once the original has gone. */
export async function changeTrashState(
  io: RdfIO,
  copy: Resource,
  step:
    | { phase: "deleting" | "interrupted" | "purging" }
    | { phase: "restoring"; destination: string }
    | { phase: undefined; deletedAt?: Date },
) {
  const dataset = new Store([...copy.dataset]);
  const record = node(copy.url, dataset);
  record.setText(phaseKey, step.phase);
  record.setText(destinationKey, step.phase === "restoring" ? step.destination : undefined);
  if (!step.phase && step.deletedAt) record.setDate(`${NS.PROV}invalidatedAtTime`, step.deletedAt);
  try {
    return confirmedCopy(await io.write(copy.url, dataset, { etag: copy.etag }));
  } catch (error) {
    if (!(error instanceof ModelError && error.status === 0)) throw error;
    // A lost reply is success only if the pod now holds the exact intended state.
    const current = await io.read(copy.url);
    if (!sameDocument(current, { url: copy.url, dataset })) throw error;
    return confirmedCopy(current);
  }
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
  /** The original and its clean-up have finished. The ETag now names the copy. */
  removed?: boolean;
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
    const members = await this.addresses();
    const names = new Set(trashedProjectNames(members));
    // A task can outlive its project copy. Its own address contains no project name.
    for (const { project } of await this.sources(
      members.filter((url) => !trashedProjectNames([url]).length),
    ))
      if (project) names.add(project.slice(this.projects.length, -4));
    return [...names];
  }

  private async addresses() {
    return (await this.io.list(this.folder)).filter(
      (url) => documentIn(url, this.folder) && !url.startsWith(`${this.folder}.clock-`),
    );
  }

  /** Only inspect the source link. Never follow it or parse the embedded documents here. */
  private async sources(urls: string[]) {
    const sources = [];
    for (const result of await readEach(urls, async (url) => {
      const resource = await this.io.read(url);
      const original = node(url, resource.dataset).iri(`${NS.PROV}wasDerivedFrom`);
      const project = original && originalProject(original, this.projects);
      return { original, project };
    })) {
      if (result.status === "fulfilled") sources.push(result.value);
      else if (!gone(result.reason)) throw result.reason;
    }
    return sources;
  }

  async needsComments(item: DeletedItem) {
    const others = await this.sources((await this.addresses()).filter((url) => url !== item.url));
    return others.some(
      ({ original, project }) =>
        project === item.projectUrl &&
        (item.kind === "project" || original === item.original || original === project),
    );
  }

  async save(
    main: Resource,
    rest: Resource[],
    title: string,
    projectTitle?: string,
    io = this.io,
    queued = false,
  ): Promise<Resource> {
    const etag = requireEtag(main.etag);
    const project = originalProject(main.url, this.projects);
    if (!project) throw new ModelError(400, main.url);
    // Other clients can choose names the reader cannot safely follow. Never delete an
    // original for a copy we would reject when opening Trash.
    const folder = projectFolder(project);
    for (const part of rest)
      if (!documentIn(part.url, folder) && !documentIn(part.url, `${folder}comments/`))
        throw new ModelError(400, part.url);
    const last = queued
      ? undefined
      : (this.attempts.get(main.url) ?? this.recovery?.read(main.url));
    const retry = last?.etag === etag && !last.removed;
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
      if (error instanceof TooLargeForTrash) throw new ModelError(413, url);
      throw error;
    }
    // The durable outbox already carries its own copy URL. A late offline
    // snapshot must not recreate a signed-out account's tab storage.
    if (!queued) {
      this.attempts.set(main.url, attempt);
      this.recovery?.write(main.url, attempt);
    }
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
            // Only the matching attempt can recover a lost create response.
            return saved.item.phase === "deleting"
              ? confirmedCopy(saved.resource)
              : this.resume(saved);
        }
        this.finish(main.url);
        throw error;
      }
      throw error;
    }
  }

  async resume(copy: TrashContents & { resource: Resource }) {
    // A tracker marked pending by another tab is not proof it has stopped.
    if (copy.item.phase !== "interrupted") throw new ModelError(409, copy.item.url);
    return changeTrashState(this.io, copy.resource, { phase: "deleting" });
  }

  async complete(copy: Resource, original: string, deletedAt = this.now()) {
    // Only the client that finished the original and its clean-up can vouch for
    // this step. A different tab must never infer it from an absent task alone.
    try {
      const saved = await changeTrashState(this.io, copy, { phase: undefined, deletedAt });
      this.finish(original);
      return saved;
    } catch (error) {
      const id = copy.url.slice(this.folder.length, -4).split(".").pop() as string;
      const attempt = { id, etag: requireEtag(copy.etag), deletedAt, removed: true };
      this.attempts.set(original, attempt);
      this.recovery?.write(original, attempt);
      throw error;
    }
  }

  private async listedItem(url: string) {
    const { item, resource } = await this.read(url);
    if (item.phase !== "deleting") return item;
    const attempt = this.attempts.get(item.original) ?? this.recovery?.read(item.original);
    if (
      !attempt?.removed ||
      attempt.etag !== resource.etag ||
      this.folder + trashName(item.original, this.projects, attempt.id) !== url ||
      (await this.io.optional(item.original))
    )
      return item;
    // Retry only the final status update. If storage is still unavailable,
    // keep showing the protected copy, without ever repeating the deletion.
    try {
      await this.complete(resource, item.original, attempt.deletedAt);
      return (await this.read(url)).item;
    } catch {
      return item;
    }
  }

  /** A lost reply and a failed follow-up read can leave Retry with only the attempt. */
  async confirmMissing(original: string) {
    const hint = this.attempts.get(original) ?? this.recovery?.read(original);
    if (!hint) return;
    const url = this.folder + trashName(original, this.projects, hint.id);
    const copy = await this.read(url);
    if (
      copy.item.original === original &&
      copy.item.phase === "deleting" &&
      (hint.removed ? copy.resource.etag === hint.etag : +copy.item.deletedAt === +hint.deletedAt)
    )
      await this.complete(copy.resource, original, hint.removed ? hint.deletedAt : undefined);
    else this.finish(original);
  }

  finish(original: string) {
    this.attempts.delete(original);
    this.recovery?.write(original, undefined);
  }

  /** A refused delete may be tidied up only after seeing the original still in place. */
  async unused(original: Resource, copy: Resource, error: unknown, observed?: Resource) {
    if (
      refusal(error) &&
      (observed ?? (await this.io.optional(original.url)))?.etag === original.etag
    ) {
      await this.drop(copy);
      this.finish(original.url);
    } else await this.interrupt(copy);
  }

  async interrupt(copy: Resource) {
    await changeTrashState(this.io, copy, { phase: "interrupted" });
  }

  /** Reserve a restore only after checking its destination, before the first
   * task or comment write. A reload sees the same choice and can finish it. */
  async restoring(resource: Resource, expected: DeletedItem, destination: string) {
    const record = node(resource.url, resource.dataset);
    if (record.text(phaseKey) === "restoring") return resource;
    const claimed = await changeTrashState(this.io, resource, { phase: "restoring", destination });
    // Callers can retry the same in-memory item, as well as re-listing it.
    Object.assign(expected, { etag: claimed.etag, phase: "restoring", destination });
    return claimed;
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
    const { phase } = copy.item;
    if (
      phase === "deleting" ||
      phase === "restoring" ||
      (phase === "interrupted" && copy.item.kind === "project")
    )
      throw new ModelError(409, item.url);
    // Reserve the copy before touching any residual comments. Restore and purge
    // cannot both claim the same revision.
    const reserved =
      phase === "purging"
        ? copy.resource
        : await changeTrashState(this.io, copy.resource, { phase: "purging" });
    try {
      await clean(copy);
      await this.drop(reserved);
    } catch (error) {
      const reset = await changeTrashState(this.io, reserved, { phase }).catch(() => undefined);
      if (reset) item.etag = reset.etag;
      throw error;
    }
  }

  async load(clean: (copy: TrashContents) => Promise<void>) {
    const listed = await this.addresses();
    const items: DeletedItem[] = [];
    let incomplete = false;
    let forbidden = false;
    for (const read of await readEach(listed, (url) => this.listedItem(url))) {
      if (read.status === "fulfilled") items.push(read.value);
      else if (!gone(read.reason)) {
        incomplete = true;
        if (read.reason instanceof ModelError && read.reason.status === 403) forbidden = true;
      }
    }
    const old = items.filter(({ deletedAt, phase }) => !phase && isExpired(deletedAt, +this.now()));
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
