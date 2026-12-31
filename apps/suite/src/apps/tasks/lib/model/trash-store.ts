// AUTHORED-BY GPT-6.3 Astra
import { isomorphic } from "rdf-isomorphic";
import { ModelError } from "./errors";
import { type RdfIO, type Resource, readEach, requireEtag } from "./io";
import { NS, node, projectFolder, Store } from "./rdf";
import {
  cleanupEtag,
  type DeletedDocument,
  type DeletedItem,
  destinationKey,
  documentIn,
  isExpired,
  originalProject,
  phaseKey,
  readTrashCopy,
  settledPhase,
  TooLargeForTrash,
  trashCopy,
  trashedProjectNames,
  trashFolder,
  trashName,
} from "./trash";

export const passing = (status: number) => [408, 425, 429, 500, 502, 503, 504].includes(status);
const gone = (error: unknown) => error instanceof ModelError && [404, 410].includes(error.status);
export const refusal = (error: unknown) =>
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

/** A deletion still unfinished after this long has lost the tab it ran in. */
const ABANDONED_MS = 15 * 60 * 1000;

export type TrashContents = NonNullable<Awaited<ReturnType<typeof readTrashCopy>>>;
export type SavedCopy = Resource & { fresh?: boolean; recovered?: boolean };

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
    | { phase: "deleting"; target?: Resource; claim?: string }
    | { phase: "interrupted" | "purging"; settled?: boolean | undefined }
    | { phase: "restoring"; destination: string }
    | { phase: undefined; deletedAt?: Date; settled?: boolean | undefined },
) {
  const dataset = new Store([...copy.dataset]);
  const record = node(copy.url, dataset);
  record.setText(phaseKey, step.phase ?? (step.settled ? settledPhase : undefined));
  record.setText(
    destinationKey,
    step.phase === "restoring"
      ? step.destination
      : step.phase === "deleting"
        ? step.claim
        : undefined,
  );
  if (!step.phase && step.deletedAt) record.setDate(`${NS.PROV}invalidatedAtTime`, step.deletedAt);
  // A conflict before sending any DELETE for these versions.
  if (step.phase === "interrupted" && step.settled)
    for (const part of record.nodes(`${NS.DCT}hasPart`)) part.clear(cleanupEtag);
  if (step.phase === "deleting" && step.target)
    for (const part of record.nodes(`${NS.DCT}hasPart`))
      if (part.iri(`${NS.DCT}source`) === step.target.url)
        part.setText(cleanupEtag, requireEtag(step.target.etag));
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

/** Give a restored document a representation of its own. Even when this deletion got its
 * answer, another tab's DELETE of the same version may still reach the pod. Only the
 * file's modification time changes. Its task, comments and other data stay intact.
 * The same copy must produce the same revision on a retry after a lost reply. */
export function restoreRevision(document: DeletedDocument, at: Date) {
  const dataset = new Store([...document.dataset]);
  const file = node(document.url, dataset);
  const modified = `${NS.DCT}modified`;
  const previous = file.date(modified);
  file.setDate(modified, previous && previous >= at ? new Date(+previous + 1) : at);
  return { url: document.url, dataset, etag: document.etag ?? null };
}

export const matchesRestore = (current: Resource, document: DeletedDocument, revision?: Resource) =>
  sameDocument(current, document) || (!!revision && sameDocument(current, revision));

/** A reply can be lost after creation. Only the exact intended document counts as success. */
export async function createOnce(
  io: RdfIO,
  document: DeletedDocument,
  revision?: Resource,
): Promise<Resource> {
  let saved: Resource;
  try {
    // Never recreate the old bytes even briefly on a content-addressed pod.
    saved = await io.write(document.url, (revision ?? document).dataset, { create: true });
  } catch (error) {
    if (!(error instanceof ModelError && [409, 412].includes(error.status))) throw error;
    const found = await io.optional(document.url);
    if (!found || !matchesRestore(found, document, revision))
      throw new ModelError(409, document.url);
    saved = found;
  }
  // A surviving original or a pod which resets its version counter on creation.
  if (
    revision &&
    (requireEtag(saved.etag) === revision.etag ||
      (!revision.etag && sameDocument(saved, document) && !sameDocument(saved, revision)))
  ) {
    saved = await io.write(document.url, revision.dataset, { etag: saved.etag });
    if (requireEtag(saved.etag) === revision.etag) throw new ModelError(409, document.url);
  }
  return saved;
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
  /** Only a completed removal may cross tabs. This never authorises a DELETE. */
  completed?(id: string): Attempt | undefined;
  forgetCompleted?(id: string): void;
}

const copyId = (url: string) => url.slice(0, -4).split(/[./]/).pop() as string;

/** Two tabs can lose the same create reply before the tracker names its copy.
 * Changes to a task or comment need not change the tracker's own ETag. */
async function projectCopyId(webId: string, documents: Resource[]) {
  const versions = documents
    .sort((a, b) => (a.url < b.url ? -1 : 1))
    .map(({ url, etag }) => [url, etag]);
  const input = new TextEncoder().encode(JSON.stringify([webId, versions]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `p-${hash}`;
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
  ): Promise<SavedCopy> {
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
    const isProject = project === main.url;
    const snapshot = isProject ? await projectCopyId(this.webId, [main, ...rest]) : undefined;
    // Honour an older tab's random identifier. With a snapshot identifier
    // even a change confined to a task must start a new attempt.
    const retry =
      last?.etag === etag &&
      !last.removed &&
      (!isProject || !last.id.startsWith("p-") || last.id === snapshot);
    const attempt = retry ? last : { etag, id: snapshot ?? this.uuid(), deletedAt: this.now() };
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
      const created = confirmedCopy(await io.write(url, dataset, { create: true }, phase));
      return { ...created, fresh: !retry };
    } catch (error) {
      // A failed read-back is no refusal. Nor is a collision proof of a successful save.
      if (phase.committed) throw error;
      if (error instanceof ModelError && [409, 412].includes(error.status)) {
        if (retry || isProject) {
          const saved = await this.read(url);
          const parts = new Map(saved.rest.map((doc) => [doc.url, doc]));
          // A name is only a hint. Check all the original graphs and their
          // revisions, even on pods that reuse ETags after restoring a file.
          const matches = (document: Resource, stored?: DeletedDocument) =>
            !!stored && document.etag === stored.etag && sameDocument(document, stored);
          if (
            (id === snapshot || +saved.item.deletedAt === +deletedAt) &&
            node(url, saved.resource.dataset).iri(`${NS.PROV}wasAttributedTo`) === this.webId &&
            matches(main, saved.main) &&
            rest.length === saved.rest.length &&
            rest.every((doc) => matches(doc, parts.get(doc.url)))
          ) {
            if (isProject) {
              // Only the tab which wins the tracker claim can renew the
              // copy. Leave a restore or a completed deletion alone.
              if (saved.item.phase !== "deleting" && saved.item.phase !== "interrupted")
                throw new ModelError(409, url);
              return { ...confirmedCopy(saved.resource), recovered: true };
            }
            return saved.item.phase === "deleting"
              ? confirmedCopy(saved.resource)
              : this.resume(saved);
          }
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

  async complete(copy: SavedCopy, original: string, deletedAt = this.now()) {
    // Record proof *before* awaiting the last PUT. A closed tab may never see
    // its response. Absence alone says nothing about outstanding comment deletes.
    const id = copyId(copy.url);
    const attempt = { id, etag: requireEtag(copy.etag), deletedAt, removed: true };
    this.attempts.set(original, attempt);
    this.recovery?.write(original, attempt);
    const saved = await changeTrashState(this.io, copy, {
      phase: undefined,
      deletedAt,
      settled: !!copy.fresh,
    });
    this.recovery?.forgetCompleted?.(id);
    this.finish(original);
    return saved;
  }

  private async listedItem(url: string) {
    const { item, resource, main, rest } = await this.read(url);
    const id = copyId(url);
    if (item.phase !== "deleting") {
      if (!item.phase) this.recovery?.forgetCompleted?.(id);
      return item;
    }
    const attempt =
      this.recovery?.completed?.(id) ??
      this.attempts.get(item.original) ??
      this.recovery?.read(item.original);
    if (
      attempt?.removed &&
      (attempt.etag !== resource.etag ||
        this.folder + trashName(item.original, this.projects, attempt.id) !== url)
    )
      return item;
    if (await this.io.optional(item.original)) return item;
    // Without this tab's receipt, wait for all the copied documents to be gone.
    // In particular, an absent task alone cannot vouch for its comment clean-up.
    if (!attempt?.removed) {
      if (!main.etag) return item;
      const remaining = await readEach(rest, (part) => this.io.optional(part.url));
      if (remaining.some((read) => read.status === "rejected" || read.value)) return item;
    }
    // Retry only the final status update. If storage is still unavailable,
    // keep showing the protected copy, without ever repeating the deletion.
    try {
      await this.complete(
        resource,
        item.original,
        attempt?.removed ? attempt.deletedAt : undefined,
      );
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
  async unused(original: Resource, copy: SavedCopy, error: unknown, observed: Resource) {
    if (refusal(error) && copy.fresh && observed.etag === original.etag) {
      this.finish(original.url);
      await this.drop(copy);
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
      const reset = await changeTrashState(this.io, reserved, {
        phase,
        settled: copy.item.settled,
      }).catch(() => undefined);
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
    await this.releaseAbandoned(items);
    const old = items.filter(({ deletedAt, phase }) => !phase && isExpired(deletedAt, +this.now()));
    const removed = new Set<string>();
    if (old.length) {
      const expired = await this.longThere(old, isExpired).catch(() => []);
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

  /** A tab closed between its deletes leaves a copy nobody can finish, restore or
   * purge. Reopen it. It is not settled: a delete may still be on its way, so a
   * restore gives every document a new version. */
  private async releaseAbandoned(items: DeletedItem[]) {
    const abandoned = (at: Date, now: number) => now - +at >= ABANDONED_MS;
    const stuck = items.filter(
      ({ deletedAt, phase }) => phase === "deleting" && abandoned(deletedAt, +this.now()),
    );
    if (!stuck.length) return;
    for (const item of await this.longThere(stuck, abandoned).catch(() => [])) {
      try {
        const { resource } = await this.read(item.url, item);
        const saved = await changeTrashState(this.io, resource, { phase: "interrupted" });
        Object.assign(item, { etag: saved.etag, phase: "interrupted" });
      } catch {
        // Its own tab finished after all, or the pod is away. Look again next time.
      }
    }
  }

  /** Compare two times from the same pod listing. Neither a fast device nor a clock
   * correction on its own can erase a recently deleted task. */
  private async longThere(old: DeletedItem[], passed: (at: Date, now: number) => boolean) {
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
        return at !== undefined && now !== undefined && passed(new Date(at), now);
      });
    } finally {
      await this.drop(marker).catch(() => {});
    }
  }
}
