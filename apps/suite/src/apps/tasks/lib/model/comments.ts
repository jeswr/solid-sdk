// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { wacUserAllow } from "@jeswr/storage-client";
import { isDirectChild } from "../../../docs/lib/model/layout";
import { ModelError } from "./errors";
import { RdfIO, type Resource } from "./io";
import type { ResourceCopy } from "./move";
import { DataFactory, type Node, NS, node, requireHttp, Store } from "./rdf";
import type { StoredTask } from "./store";
import type { DeletedDocument } from "./trash";

const OA = "http://www.w3.org/ns/oa#";
const FORMAT = "http://purl.org/dc/elements/1.1/format";
export const DELETED_COMMENT = "[Comment deleted]";
/** Matches the Sheets comment cap. Longer bodies are refused on write and malformed on read. */
export const MAX_COMMENT_LENGTH = 10_000;
/**
 * A listing reads at most this many comment resources, so a hostile writer cannot make it
 * unbounded. When the container listing reports modification times, the newest are kept.
 */
export const MAX_LISTED_COMMENTS = 500;
export interface TaskComment {
  url: string;
  id: string;
  etag: string | null;
  text: string;
  creator: string;
  created: string;
  target: string;
  kind: "root" | "reply";
  deleted: boolean;
}
export interface TaskCommentThread {
  root: TaskComment;
  replies: TaskComment[];
  /**
   * The root resource is gone (removed elsewhere or not listed): `root` is a stand-in reading
   * {@link DELETED_COMMENT}, kept so its replies stay visible and their authors can delete them.
   */
  orphaned?: true;
}
function only(subject: Node, predicate: string): Node {
  const values = [...subject.nodes(predicate)];
  if (values.length !== 1) throw new TypeError("Malformed comment.");
  return values[0] as Node;
}
function iri(subject: Node, predicate: string): string {
  const value = only(subject, predicate);
  if (value.termType !== "NamedNode") throw new TypeError("Malformed comment.");
  return requireHttp(value.value);
}
function text(subject: Node, predicate: string, tagged = false): string {
  const value = only(subject, predicate);
  if (
    value.termType !== "Literal" ||
    (value.datatype.value !== `${NS.XSD}string` &&
      !(tagged && value.datatype.value === `${NS.RDF}langString`))
  )
    throw new TypeError("Malformed comment.");
  return value.value;
}
export function readComment(resource: Resource): TaskComment {
  const id = `${resource.url}#it`;
  const annotation = node(id, resource.dataset);
  const body = only(annotation, `${OA}hasBody`);
  const motivation = iri(annotation, `${OA}motivatedBy`);
  const created = only(annotation, `${NS.DCT}created`);
  if (
    !annotation.types.has(`${OA}Annotation`) ||
    !["BlankNode", "NamedNode"].includes(body.termType) ||
    (body.termType === "NamedNode" && body.value !== `${resource.url}#body`) ||
    !body.types.has(`${OA}TextualBody`) ||
    text(body, FORMAT) !== "text/plain" ||
    created.termType !== "Literal" ||
    created.datatype.value !== `${NS.XSD}dateTime` ||
    !Number.isFinite(Date.parse(created.value)) ||
    ![`${OA}commenting`, `${OA}replying`].includes(motivation)
  )
    throw new TypeError("Malformed comment.");
  // A language-tagged body from another Web Annotation client is valid text (int10 590-F13).
  const value = text(body, `${NS.RDF}value`, true);
  if (!value.trim() || value.length > MAX_COMMENT_LENGTH) throw new TypeError("Malformed comment.");
  return {
    url: resource.url,
    id,
    etag: resource.etag,
    text: value,
    creator: iri(annotation, `${NS.DCT}creator`),
    created: new Date(created.value).toISOString(),
    target: iri(annotation, `${OA}hasTarget`),
    kind: motivation === `${OA}commenting` ? "root" : "reply",
    deleted: annotation.nodes(`${NS.PROV}invalidatedAtTime`).size > 0,
  };
}
/** A document in comments/ can have been put there by any editor. Only keep and
 * restore an actual comment on this task or project, or a reply in this folder. */
export function isProjectComment(
  resource: Pick<Resource, "url" | "dataset">,
  folder: string,
  task?: string,
) {
  try {
    const { kind, target } = readComment({ ...resource, etag: null });
    if (!target.endsWith(".ttl#it")) return false;
    const url = target.slice(0, -3);
    if (kind === "reply") return isDirectChild(url, `${folder}comments/`);
    return task ? url === task : isDirectChild(url, folder);
  } catch {
    return false;
  }
}

/** A comment edit may change its body but cannot move it to another
 * conversation, change its author or replace it with a new annotation. */
export function sameComment(saved: DeletedDocument, current: Resource) {
  const before = readComment({ ...saved, dataset: new Store([...saved.dataset]), etag: null });
  const after = readComment(current);
  return (
    before.kind === after.kind &&
    before.target === after.target &&
    before.creator === after.creator &&
    before.created === after.created
  );
}

/** Only the threads of tasks in the project snapshot belong in its backup.
 * An offline deletion can have left the sole copy of another task's thread here. */
export function commentsOfTasks(items: Resource[], tasks: readonly StoredTask[]) {
  const live = new Set(tasks.map(({ task }) => task.id));
  const entries = items.map(readComment);
  const roots = new Map(
    entries.filter((entry) => entry.kind === "root").map((entry) => [entry.id, entry.target]),
  );
  return items.filter((_, index) => {
    const entry = entries[index] as TaskComment;
    const target = entry.kind === "root" ? entry.target : roots.get(entry.target);
    // A reply can still be readable after its root has gone or become private.
    return target ? live.has(target) : tasks.some((task) => forTask(entry.url, taskName(task.url)));
  });
}

function checkLength(value: string) {
  if (value.trim().length > MAX_COMMENT_LENGTH)
    throw new TypeError(
      `Comments are limited to ${MAX_COMMENT_LENGTH.toLocaleString("en")} characters.`,
    );
}
/**
 * The task document's name without `.ttl`, the prefix of its comments' file names. A name this
 * app would not mint (another client's document) has none: its comments are un-prefixed.
 */
function taskName(taskUrl: string): string | undefined {
  const name = taskUrl.slice(taskUrl.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
  return /^[A-Za-z0-9_-]+$/.test(name) ? name : undefined;
}
const commentFile = (name: string | undefined) =>
  `${name ? `${name}.` : ""}${crypto.randomUUID()}.ttl`;
/**
 * Comments stay in one flat `comments/` container per project, so every client still finds
 * them, but a comment is named `<task name>.<uuid>.ttl`. A task then reads only its own
 * comments plus older un-prefixed ones, not every comment in the project (sst-hin2, int10
 * 590-F3). The name is only a hint: each read still checks the annotation's target.
 */
function forTask(url: string, name: string | undefined): boolean {
  const stem = url.slice(url.lastIndexOf("/") + 1, -".ttl".length);
  return !name || !stem.includes(".") || stem.startsWith(`${name}.`);
}
const oldest = (a: TaskComment, b: TaskComment) =>
  a.created.localeCompare(b.created) || a.url.localeCompare(b.url);

/** Task-targeted annotations; authenticated transport and actor belong to this session. */
export class TaskCommentStore {
  readonly container: string;
  private readonly target: string;
  private readonly folder: string;
  private readonly name: string | undefined;
  private readonly io: RdfIO;
  constructor(
    project: { tracker: { stateStore?: string | undefined } },
    task: Pick<StoredTask, "url" | "task">,
    private readonly webId: string,
    private readonly http: typeof fetch,
  ) {
    const folder = project.tracker.stateStore;
    if (!folder) throw new TypeError("Expected a stateStore container.");
    const location = new URL(requireHttp(folder));
    if (
      location.href !== folder ||
      location.search ||
      location.hash ||
      !folder.endsWith("/") ||
      !isDirectChild(task.url, folder) ||
      task.task.id !== `${task.url}#it`
    )
      throw new TypeError("Invalid comment task.");
    this.folder = folder;
    this.container = `${folder}comments/`;
    this.target = task.task.id;
    this.name = taskName(task.url);
    this.io = new RdfIO(http);
    requireHttp(webId);
  }
  private location(url: string) {
    if (!isDirectChild(url, this.container) || !url.endsWith(".ttl"))
      throw new TypeError("Invalid comment location.");
  }
  private async read(url: string) {
    this.location(url);
    return this.parse(await this.io.read(url));
  }
  private parse(resource: Resource) {
    const comment = readComment(resource);
    if (
      comment.kind === "root" ? comment.target !== this.target : !this.replyTarget(comment.target)
    )
      throw new TypeError("Invalid comment target.");
    return { ...resource, comment };
  }
  private replyTarget(target: string) {
    return (
      target.endsWith("#it") &&
      isDirectChild(target.slice(0, -3), this.container) &&
      target.endsWith(".ttl#it")
    );
  }
  /** Missing permission hints remain unknown; the pod still enforces every write. */
  async canWrite(): Promise<boolean | undefined> {
    try {
      const response = await this.http(this.folder, {
        method: "HEAD",
        redirect: "error",
        headers: { "Cache-Control": "no-cache" },
      });
      if (response.status === 401 || response.status === 403) return false;
      if (!response.ok) return undefined;
      // The anonymous-looking view (`user="read",public="read"`) is unknown, not a denial.
      const allow = wacUserAllow(response.headers);
      return allow.state === "known" ? allow.write : undefined;
    } catch {
      return undefined;
    }
  }
  /** Resources that failed transiently in the last listing (not malformed, absent or forbidden). */
  failed = new Set<string>();
  /** Every member URL of the comments folder in the last listing, before any filter or cap. */
  private listed = new Set<string>();
  /**
   * Replies whose first comment no longer exists, told to be this task's by their file name. Older
   * replies have no task in their name, so nothing says which task such a one belongs to.
   */
  private orphans(entries: readonly { comment: TaskComment }[], listed: ReadonlySet<string>) {
    return new Set(
      entries
        .filter(
          ({ comment }) =>
            comment.kind === "reply" &&
            !listed.has(comment.target.slice(0, -3)) &&
            this.name !== undefined &&
            comment.url.slice(this.container.length).startsWith(`${this.name}.`),
        )
        .map(({ comment }) => comment.id),
    );
  }
  private async resources(
    mode: "display" | "strict" | "trash" = "display",
    listed = new Set<string>(),
  ) {
    const strict = mode !== "display";
    const entries: (Resource & { comment: TaskComment })[] = [];
    const failed = new Set<string>();
    if (!strict) this.failed = failed;
    const members = await this.io.members(this.container);
    for (const { url } of members) listed.add(url);
    if (!strict) this.listed = listed;
    let candidates = members.filter(
      ({ url }) =>
        isDirectChild(url, this.container) && url.endsWith(".ttl") && forTask(url, this.name),
    );
    if (!strict && candidates.length > MAX_LISTED_COMMENTS)
      // Keep the newest the listing reports, not the first it happens to list (sst-fz69).
      candidates = candidates
        .map((entry, index) => ({ ...entry, index }))
        .sort(
          (a, b) =>
            (b.modified ?? Number.NEGATIVE_INFINITY) - (a.modified ?? Number.NEGATIVE_INFINITY) ||
            a.index - b.index,
        )
        .slice(0, MAX_LISTED_COMMENTS);
    for (const { url } of candidates) {
      // Transport/redirect failures must abort a move, even when they are TypeErrors. A comment
      // deleted after the listing has nothing to move and must not block it (int10 590-F8).
      let resource: Resource | undefined;
      try {
        resource = strict ? await this.io.read(url) : undefined;
      } catch (error) {
        // A partial snapshot can move other threads safely. The unreadable root stays
        // listed, so none of its replies are mistaken for orphans.
        if (mode === "trash") continue;
        if (error instanceof ModelError && (error.status === 404 || error.status === 410)) continue;
        throw error;
      }
      try {
        entries.push(resource ? this.parse(resource) : await this.read(url));
      } catch (error) {
        // Moves must abort on unreadable comments; UI listings tolerate them.
        if (strict && !(error instanceof TypeError)) throw error;
        if (
          error instanceof ModelError &&
          (error.status === 0 || error.status >= 500 || error.status === 429)
        )
          failed.add(url);
      }
    }
    return entries;
  }
  async list(): Promise<TaskCommentThread[]> {
    const entries = (await this.resources()).map(({ comment }) => comment);
    const roots = entries.filter((entry) => entry.kind === "root").sort(oldest);
    const threads: TaskCommentThread[] = roots.map((root) => ({
      root,
      replies: entries
        .filter((entry) => entry.kind === "reply" && entry.target === root.id)
        .sort(oldest),
    }));
    // Replies whose root is missing are still this task's comments (sst-sqg8). A root that is
    // still listed but was not shown (it failed to load, was cut by the listing cap, is
    // malformed or belongs to another task) is not deleted: its replies stay hidden.
    const ids = new Set(roots.map((root) => root.id));
    const orphans = new Map<string, TaskComment[]>();
    for (const reply of entries.sort(oldest))
      if (
        reply.kind === "reply" &&
        !ids.has(reply.target) &&
        !this.listed.has(reply.target.slice(0, -3))
      )
        orphans.set(reply.target, [...(orphans.get(reply.target) ?? []), reply]);
    for (const [target, replies] of orphans) {
      const first = replies[0] as TaskComment;
      threads.push({
        root: {
          url: target.slice(0, -3),
          id: target,
          etag: null,
          text: DELETED_COMMENT,
          creator: "",
          created: first.created,
          target: this.target,
          kind: "root",
          deleted: true,
        },
        replies,
        orphaned: true,
      });
    }
    return threads.sort((a, b) => oldest(a.root, b.root));
  }
  /**
   * Remove this task's comments and replies, also replies whose first comment is gone, each with If-Match. Used after the task
   * itself is deleted. Throws on the first failure; removing an already-absent resource is fine.
   */
  async removeAll(): Promise<void> {
    for (const entry of await this.snapshot()) {
      try {
        await this.io.remove(entry.url, entry.etag);
      } catch (error) {
        if (!(error instanceof ModelError && error.status === 404)) throw error;
      }
    }
  }
  /** Full revisions of this task's threads, including tombstones and orphan replies. */
  async snapshot(previous: ResourceCopy[] = [], mode: "strict" | "trash" = "strict") {
    const listed = new Set<string>();
    const entries = await this.resources(mode, listed);
    const orphans = this.orphans(entries, listed);
    const roots = new Set(
      entries.filter(({ comment }) => comment.kind === "root").map(({ comment }) => comment.id),
    );
    for (const { original } of previous) {
      const comment = readComment(original);
      if (comment.kind === "root") roots.add(comment.id);
    }
    return entries.filter(
      ({ comment }) =>
        comment.kind === "root" || roots.has(comment.target) || orphans.has(comment.id),
    );
  }
  /** Capture full RDF revisions, including tombstones, before a recoverable task move. */
  async prepareMove(
    container: string,
    taskId: string,
    previous: ResourceCopy[] = [],
  ): Promise<ResourceCopy[]> {
    const selected = await this.snapshot(previous);
    const name = taskName(taskId.replace(/#it$/, ""));
    return this.relocate(selected, taskId, () => container + commentFile(name), previous);
  }
  /** The same copy always restores the same threads, even after a lost answer or a reload. */
  restored(documents: DeletedDocument[], taskUrl: string) {
    const selected = documents.map(({ url, dataset }) =>
      this.parse({ url, dataset: new Store([...dataset]), etag: null }),
    );
    const folder = new URL("comments/", taskUrl).href;
    const name = taskName(taskUrl);
    let index = 0;
    return this.relocate(
      selected,
      `${taskUrl}#it`,
      () => `${folder}${name}.${index++}.ttl`,
      [],
    ).map(({ destination }) => destination);
  }
  private relocate(
    selected: (Resource & { comment: TaskComment })[],
    taskId: string,
    address: () => string,
    previous: ResourceCopy[],
  ) {
    const targets = new Map(
      previous.map(({ original, destination }) => [`${original.url}#it`, `${destination.url}#it`]),
    );
    for (const { original, destination } of previous) {
      const { kind, target } = readComment(original);
      if (kind === "reply")
        targets.set(
          target,
          iri(node(`${destination.url}#it`, destination.dataset), `${OA}hasTarget`),
        );
    }
    // Replies to one missing comment stay one conversation: they share an address that, like the
    // comment they answered, holds nothing.
    for (const { comment } of selected)
      for (const id of comment.kind === "root" ? [comment.id] : [comment.target, comment.id])
        if (!targets.has(id)) targets.set(id, `${address()}#it`);
    return selected.map((original) => {
      const id = targets.get(original.comment.id) as string;
      const url = id.slice(0, -3);
      const dataset = new Store([...original.dataset]);
      // Relocate our named subjects with accessors, retaining blank bodies and foreign metadata.
      for (const suffix of ["#it", "#body"]) {
        const before = node(original.url + suffix, dataset);
        const after = node(url + suffix, dataset);
        const predicates = new Set(
          [...dataset.match(DataFactory.namedNode(before.value))].map(
            (quad) => quad.predicate.value,
          ),
        );
        for (const predicate of predicates) {
          for (const value of before.nodes(predicate)) after.nodes(predicate).add(value);
          before.clear(predicate);
        }
      }
      const annotation = node(id, dataset);
      if (only(annotation, `${OA}hasBody`).termType === "NamedNode")
        annotation.setIri(`${OA}hasBody`, `${url}#body`);
      annotation.setIri(
        `${OA}hasTarget`,
        original.comment.kind === "root" ? taskId : targets.get(original.comment.target),
      );
      return { original, destination: { url, dataset } };
    });
  }
  async create(value: string, creator = this.webId, now = new Date()): Promise<TaskComment> {
    return this.publish(value, creator, this.target, "root", now);
  }
  async reply(root: TaskComment, value: string, creator = this.webId, now = new Date()) {
    const current = (await this.read(root.url)).comment;
    if (current.kind !== "root") throw new TypeError("Invalid reply target.");
    return this.publish(value, creator, current.id, "reply", now);
  }
  private async publish(
    value: string,
    creator: string,
    target: string,
    kind: "root" | "reply",
    now: Date,
  ) {
    if (creator !== this.webId)
      throw new TypeError("The comment creator must be the signed-in account.");
    if (!value.trim()) throw new TypeError("Enter a comment.");
    checkLength(value);
    const url = `${this.container}${commentFile(this.name)}`;
    const dataset = new Store();
    const annotation = node(`${url}#it`, dataset);
    annotation.types.add(`${OA}Annotation`);
    annotation.setIri(`${OA}motivatedBy`, `${OA}${kind === "root" ? "commenting" : "replying"}`);
    annotation.setIri(`${OA}hasTarget`, target);
    annotation.setIri(`${NS.DCT}creator`, creator);
    annotation.setDate(`${NS.DCT}created`, now);
    const body = annotation.child();
    annotation.nodes(`${OA}hasBody`).add(body);
    body.types.add(`${OA}TextualBody`);
    body.setText(`${NS.RDF}value`, value.trim());
    body.setText(FORMAT, "text/plain");
    await this.io.container(this.container);
    return readComment(await this.io.write(url, dataset, { create: true }));
  }
  private async own(entry: TaskComment, orphanedReply = false) {
    const current = await this.read(entry.url);
    if (current.comment.kind === "reply") {
      try {
        const parent = (await this.read(current.comment.target.slice(0, -3))).comment;
        if (parent.kind !== "root") throw new TypeError("Invalid reply target.");
      } catch (error) {
        // A reply whose root resource is gone can still be deleted by its author (int10 590-F11).
        const gone = error instanceof ModelError && (error.status === 404 || error.status === 410);
        if (!(orphanedReply && gone)) throw error;
      }
    }
    if (current.comment.creator !== this.webId)
      throw new TypeError("You can only edit or delete your own comments.");
    if (current.etag !== entry.etag) throw new ModelError(412, entry.url, current.etag);
    return current;
  }
  async edit(entry: TaskComment, value: string, now = new Date()) {
    const current = await this.own(entry);
    if (!value.trim() || current.comment.deleted) throw new TypeError("Enter a comment.");
    checkLength(value.trim());
    await this.replaceBody(current, value.trim(), now);
  }
  private async replaceBody(
    current: Awaited<ReturnType<TaskCommentStore["own"]>>,
    value: string,
    now: Date,
    deleted = false,
  ) {
    const annotation = node(current.comment.id, current.dataset);
    only(annotation, `${OA}hasBody`).setText(`${NS.RDF}value`, value);
    annotation.setDate(`${NS.DCT}modified`, now);
    if (deleted) annotation.setDate(`${NS.PROV}invalidatedAtTime`, now);
    return this.io.write(current.url, current.dataset, { etag: current.etag });
  }
  /**
   * Resolves with the way back: it puts the comment where it was, as it was, and fails when
   * somebody has written there since.
   */
  async delete(entry: TaskComment, now = new Date()): Promise<() => Promise<void>> {
    const current = await this.own(entry, true);
    const before = new Store([...current.dataset]);
    if (current.comment.kind === "root") {
      const { etag } = await this.replaceBody(current, DELETED_COMMENT, now, true);
      return async () => {
        await this.io.write(entry.url, before, { etag });
      };
    }
    await this.io.remove(entry.url, current.etag);
    return async () => {
      await this.io.write(entry.url, before, { create: true });
    };
  }
}
