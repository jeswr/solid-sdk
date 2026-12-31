// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * Issues — local `wf:Task` files under `issues/` and issues in registered SolidOS boards.
 *
 * **Class choice.** We use the SolidOS workflow ontology term
 * `http://www.w3.org/2005/01/wf/flow#Task` (`wf:Task`) — the same family
 * SolidOS's own issue-tracker pane reads/writes, so issues created here are
 * re-readable there. Fields map to `dct:title`, `dct:description`,
 * `dct:created` (`xsd:dateTime`), state via `rdf:type wf:Open`/`wf:Closed`
 * (the canonical solid-issues model), optional `wf:assignee` and `dct:creator`
 * WebIDs, and a `schema:priority` string (high/medium/low).
 *
 * **State model (federation-compatible, pss-qec).**
 * State is expressed as `rdf:type wf:Open` or `rdf:type wf:Closed` — the
 * dereferenceable, solid-issues-compatible vocabulary. The old `wf:state`
 * literal (`"open"` / `"in-progress"` / `"closed"`) is banned from new
 * writes. A **one-time read-shim** maps any surviving legacy literal:
 *   - `"closed"`            → `wf:Closed`
 *   - `"open"`/`"in-progress"` → `wf:Open` (with `"in-progress"` preserved
 *     as a separate `#status-in-progress` per-tracker subclass marker)
 * On the next conditional write the canonical types are materialised and the
 * legacy `wf:state` triple is removed (rewrite-on-write, not a perpetual shim).
 * `prov:endedAtTime` is written when an issue is closed.
 *
 * **Type-Index (pss-77n).**
 * `ISSUES_CONFIG.forClass = wf:Task` so `ProductivityStore.ensureRegistered()`
 * — called on every `create()` — registers `solid:forClass wf:Task` with an
 * `instanceContainer` of `<podRoot>issues/` in the private type index. Other
 * apps (e.g. solid-issues) that enumerate `wf:Task` registrations will discover
 * PM's issues container, and PM will discover theirs.
 *
 * CRUD stays on the owner's pod. Explicit user saves can also notify people
 * through the validated cross-pod notification sender.
 *
 * Mirrors `tasks.ts`/`bookmarks.ts`: a typed `@rdfjs/wrapper` doc, a pure
 * parse/build pair, a `StoreConfig`, and a store factory. Pure sort/group
 * helpers are separated from I/O so the list UI logic is unit-testable without
 * a pod (house rule: never hand-build quads).
 */
import { issueAnnounce } from "@jeswr/pod-access/notify";
import {
  canTransition,
  DEFAULT_WORKFLOW,
  PRIORITIES,
  RDF_TYPE,
  Task,
  type TaskPriority,
  Tracker,
  trackerSubject,
  WF_STATE,
  type WorkflowDef,
} from "@jeswr/solid-task-model";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { sendNotification } from "./notify-send.js";
import { MissingEtagError, ResourceWriteError } from "./errors.js";
import { issueDocument, registeredTrackers, registerPrivateIssues, trackerFetch } from "./issue-trackers.js";
import { readResource, writeResource } from "./pod-data.js";
import {
  OutOfScopeError,
  ProductivityStore,
  type StoredItem,
  type StoreConfig,
} from "./productivity-store.js";

const WF = "http://www.w3.org/2005/01/wf/flow#";
const DCT = "http://purl.org/dc/terms/";
const SCHEMA = "http://schema.org/";
const PROV = "http://www.w3.org/ns/prov#";
const HTTPS_PRIORITY = "https://schema.org/priority";

/** The RDF class an issue is stamped + registered with. */
export const ISSUE_CLASS = `${WF}Task`;

/**
 * Canonical state type IRIs (federation D2 — dereferenceable, solid-issues
 * compatible). These are `rdf:type` values on the issue subject, NOT literals.
 */
export const WF_OPEN = `${WF}Open`;
export const WF_CLOSED = `${WF}Closed`;

/**
 * Per-tracker fragment class for "in-progress" (intended rdfs:subClassOf wf:Open).
 * Written as a second `rdf:type` alongside `wf:Open` to distinguish the
 * in-progress band without ambiguity (D4 — per-tracker fragment scheme).
 *
 * This is the fallback for tasks without a tracker. Tracked tasks use the
 * tracker's own status class instead.
 */
export const WF_IN_PROGRESS_CLASS =
  "https://pod-manager.solid-test.jeswr.org/ns/issues#status-in-progress";

/** Container slug under the pod root. */
export const ISSUES_SLUG = "issues/";

const PREFIXES = { wf: WF, dct: DCT, prov: PROV, schema: SCHEMA } as const;

/** Issue lifecycle states the UI offers. */
export type IssueState = "open" | "in-progress" | "closed";

export class WorkflowError extends Error {
  constructor(message = "Pod Manager couldn’t verify this task’s workflow. Use the Issues board to change its state.") {
    super(message);
    this.name = new.target.name;
  }
}

export class CustomWorkflowError extends WorkflowError {
  constructor() {
    super("Use the Issues board to change the state of a task with a custom workflow.");
  }
}

/** Shared task priority, carried by a `schema:priority` string literal. */
export type IssuePriority = TaskPriority;

const ISSUE_STATES: readonly IssueState[] = ["open", "in-progress", "closed"];

/** Normalise an arbitrary state string to a known band (default open). */
export function normalizeState(value: string | undefined): IssueState {
  const v = (value ?? "").toLowerCase().trim();
  return (ISSUE_STATES as readonly string[]).includes(v) ? (v as IssueState) : "open";
}

/** An issue as the UI works with it (plain, serialisable). */
export interface Issue {
  /** Title — `dct:title`. */
  title: string;
  /** Body — `dct:description`. */
  description?: string;
  /** Lifecycle state — expressed via `rdf:type wf:Open`/`wf:Closed`. */
  state: IssueState;
  /** A registered SolidOS board, selected explicitly when creating an issue. */
  tracker?: string;
  /** Moves this editor can make without guessing a custom column. */
  allowedStates?: IssueState[];
  /** Created timestamp — `dct:created`. */
  created?: Date;
  /**
   * Closed timestamp — `prov:endedAtTime`. Set automatically on close.
   * `undefined` for open/in-progress issues or legacy issues not yet rewritten.
   */
  endedAt?: Date;
  /** Optional assignee WebID — `wf:assignee`. */
  assignee?: string;
  /** Original reporter's WebID — `dct:creator`. Preserved on edit. */
  creator?: string;
  /** Optional shared priority — `schema:priority`. */
  priority?: IssuePriority;
  /**
   * Set by the read-shim when a legacy `wf:state` literal was found and mapped.
   * The next conditional edit automatically materialises canonical types
   * and clears the legacy literal.
   */
  _legacyStateLiteral?: string;
}

/** Shared Task accessors plus the two standalone apps' workflow conventions. */
export class IssueDoc extends Task {
  private get trackerDoc(): string | undefined {
    return this.project?.split("#")[0];
  }

  private get trackerStatuses(): string[] {
    const tracker = this.trackerDoc;
    if (!tracker) return [];
    const prefix = `${tracker}#status-`;
    return [...this.types].filter((type) => type.startsWith(prefix)).map((type) => type.slice(prefix.length));
  }

  get issueState(): IssueState | undefined {
    if (this.issueTracker) return this.status === "in-progress" && this.state === "open" ? "in-progress" : this.state;
    // Like Issues, consult the PM fallback only when no local column is present.
    const [status] = this.trackerStatuses;
    if (status === undefined) return typesToState(this.types);
    return status === "in-progress" && this.state !== "closed" ? "in-progress" : this.state;
  }

  get moves(): Map<IssueState, string> {
    const moves = new Map<IssueState, string>();
    const current = this.status;
    if (!this.issueTracker || !current) return moves;
    const workflow = this.issueTracker.workflow;
    for (const { slug, terminal } of workflow.statuses) {
      if (slug !== current && !canTransition(workflow, current, slug)) continue;
      const state = terminal ? "closed" : slug === "in-progress" ? slug : "open";
      if (!moves.has(state) || slug === current) moves.set(state, slug);
    }
    return moves;
  }

  setIssueState(state: IssueState): void {
    if (this.issueTracker) {
      const next = this.moves.get(state);
      if (!next) throw new CustomWorkflowError();
      this.status = next;
      return;
    }
    const tracker = this.trackerDoc;
    const statuses = this.trackerStatuses;
    // Even a default tracker can have a task left in a retired custom column.
    if (statuses.some((slug) => !DEFAULT_WORKFLOW.statuses.some((s) => s.slug === slug))) {
      throw new CustomWorkflowError();
    }
    this.state = state === "closed" ? "closed" : "open";
    this.clearLegacyStateLiteral();
    this.types.delete(WF_IN_PROGRESS_CLASS);
    if (!tracker) {
      if (state === "in-progress") this.types.add(WF_IN_PROGRESS_CLASS);
      return;
    }
    const prefix = `${tracker}#status-`;
    for (const slug of statuses) this.types.delete(prefix + slug);
    const slug = state === "closed" ? "done" : state === "open" ? "todo" : "in-progress";
    this.types.add(prefix + slug);
  }

  override get priority(): IssuePriority | undefined {
    const tracker = this.trackerDoc;
    if (tracker) {
      const local = PRIORITIES.find((level) => this.types.has(`${tracker}#priority-${level}`));
      if (local) return local;
    }
    const canonical = super.priority;
    if (canonical) return canonical;
    try {
      const value = OptionalFrom.subjectPredicate(this, HTTPS_PRIORITY, LiteralAs.string);
      return PRIORITIES.find((level) => level === value?.trim().toLowerCase());
    } catch {
      return undefined;
    }
  }
  override set priority(value: IssuePriority | undefined) {
    super.priority = value;
    OptionalAs.object(this, HTTPS_PRIORITY, undefined, LiteralFrom.string);
    if (this.issueTracker) return;
    const tracker = this.trackerDoc;
    if (!tracker) return;
    for (const level of PRIORITIES) this.types.delete(`${tracker}#priority-${level}`);
    if (value) this.types.add(`${tracker}#priority-${value}`);
  }

  /**
   * Legacy `wf:state` literal accessor — used by the read-shim only.
   * New writes MUST NOT use this; it is kept here so the shim can read it via
   * the same typed-accessor path (house rule: never hand-inspect quads).
   */
  get legacyStateLiteral(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${WF}state`, LiteralAs.string);
  }
  /**
   * Clear the legacy `wf:state` literal — called during rewrite-on-write to
   * remove the banned literal while leaving all other triples intact.
   */
  clearLegacyStateLiteral(): void {
    OptionalAs.object(this, `${WF}state`, undefined, LiteralFrom.string);
  }
}

/**
 * Map a state value to the canonical `rdf:type` IRIs.
 *
 * Returns an array of IRI strings to add as `rdf:type` on the issue subject:
 *   - open         → [`wf:Open`]
 *   - in-progress  → [`wf:Open`, `WF_IN_PROGRESS_CLASS`]
 *   - closed       → [`wf:Closed`]
 */
export function stateToTypes(state: IssueState): string[] {
  if (state === "closed") return [WF_CLOSED];
  if (state === "in-progress") return [WF_OPEN, WF_IN_PROGRESS_CLASS];
  return [WF_OPEN];
}

/**
 * Infer the PM {@link IssueState} from the `rdf:type` set on an issue subject.
 * Returns `undefined` when no canonical state type is present (caller falls
 * through to the legacy-shim path).
 */
export function typesToState(types: ReadonlySet<string>): IssueState | undefined {
  if (types.has(WF_CLOSED)) return "closed";
  if (types.has(WF_IN_PROGRESS_CLASS)) return "in-progress";
  if (types.has(WF_OPEN)) return "open";
  return undefined;
}

/**
 * Parse an issue document into an {@link Issue}, or `undefined` if not one.
 *
 * **Read-shim (pss-qec):** if the issue carries a legacy `wf:state` literal
 * but no canonical `wf:Open`/`wf:Closed` type, the shim maps:
 *   - `"closed"` → state `"closed"`
 *   - anything else (including `"in-progress"`) → state `"open"` / `"in-progress"`
 * The mapped state is returned normally. The raw literal is surfaced as
 * `_legacyStateLiteral` so the next conditional write can trigger a
 * rewrite-on-write (one-time migration, not perpetual).
 */
export function parseIssue(
  itemUrl: string,
  dataset: import("@rdfjs/types").DatasetCore,
  tracker?: Tracker,
): Issue | undefined {
  const doc = new IssueDoc(itemUrl.includes("#") ? itemUrl : `${itemUrl}#it`, dataset, DataFactory);
  if (!doc.isTask) return undefined;
  if (tracker) {
    if (doc.project !== tracker.id || !doc.title?.trim()) return undefined;
    doc.withTracker(tracker);
  }

  // Primary: canonical typed state.
  let state = doc.issueState;
  let legacyStateLiteral: string | undefined;

  if (state === undefined) {
    // Shim: fall back to legacy wf:state literal.
    const lit = doc.legacyStateLiteral;
    if (lit !== undefined) {
      state = normalizeState(lit);
      legacyStateLiteral = lit;
    } else {
      // No state at all — default to open.
      state = "open";
    }
  }

  const issue: Issue = {
    title: doc.title ?? "",
    description: doc.description,
    state,
    created: doc.created,
    endedAt: doc.endedAt,
    assignee: doc.assignee,
    creator: doc.creator,
    priority: doc.priority,
  };
  if (tracker) {
    issue.tracker = tracker.id;
    issue.allowedStates = [...new Set([...doc.moves.keys(), state])];
  }
  if (legacyStateLiteral !== undefined) {
    issue._legacyStateLiteral = legacyStateLiteral;
  }
  return issue;
}

/** Preserve the original RDF terms for fields the editor didn't change. */
function applyIssue(doc: IssueDoc, issue: Issue, current?: Issue): void {
  if (issue.title !== current?.title) doc.title = issue.title || undefined;
  if ("description" in issue && issue.description !== current?.description) {
    doc.description = issue.description || undefined;
  }
  if ("assignee" in issue && issue.assignee !== current?.assignee) {
    doc.assignee = isWebId(issue.assignee) ? issue.assignee : undefined;
  }
  if ("priority" in issue && issue.priority !== current?.priority) doc.priority = issue.priority;
  if (issue.state !== current?.state) {
    doc.setIssueState(issue.state);
  } else if (!doc.issueTracker && doc.legacyStateLiteral !== undefined) {
    // Migrate a literal-only state without inventing a column on a tracked task.
    if (current._legacyStateLiteral !== undefined) {
      doc.state = issue.state === "closed" ? "closed" : "open";
      if (issue.state === "in-progress") doc.types.add(WF_IN_PROGRESS_CLASS);
    }
    doc.clearLegacyStateLiteral();
  }
}

/** Build a fresh issue. Legacy literals are always cleared by the state setter. */
export function buildIssue(itemUrl: string, issue: Issue): Store {
  const store = new Store();
  const doc = new IssueDoc(`${itemUrl}#it`, store, DataFactory);
  doc.created = issue.created ?? new Date();
  doc.creator = isWebId(issue.creator) ? issue.creator : undefined;
  if (issue.state === "closed" && issue.endedAt) doc.endedAt = issue.endedAt;
  applyIssue(doc, issue);
  return store;
}

/** True for an absolute http(s) URL usable as a WebID object. */
export function isWebId(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Open issues first (open, then in-progress, then closed); newest first within. */
export function sortIssues(items: readonly StoredItem<Issue>[]): StoredItem<Issue>[] {
  const rank: Record<IssueState, number> = { open: 0, "in-progress": 1, closed: 2 };
  return [...items].sort((a, b) => {
    const r = rank[a.data.state] - rank[b.data.state];
    if (r !== 0) return r;
    const ta = a.data.created?.getTime() ?? 0;
    const tb = b.data.created?.getTime() ?? 0;
    return tb - ta;
  });
}

/** Count of issues not yet closed. */
export function openCount(items: readonly StoredItem<Issue>[]): number {
  return items.filter((i) => i.data.state !== "closed").length;
}

/** Labels can be translated and RDF transition order is immaterial. */
function isDefaultWorkflow(workflow: WorkflowDef): boolean {
  if (workflow.statuses.length !== DEFAULT_WORKFLOW.statuses.length) return false;
  return DEFAULT_WORKFLOW.statuses.every(({ slug, terminal }, index) => {
    const column = workflow.statuses[index];
    return column.slug === slug && column.terminal === terminal &&
      DEFAULT_WORKFLOW.transitions[slug].every((to) => canTransition(workflow, slug, to));
  });
}

/** A tracked task can move here only when its board declares the standard workflow. */
async function checkWorkflowForMove(doc: IssueDoc, podRoot: string, fetchImpl = globalThis.fetch): Promise<void> {
  // The generated scalar can also be absent for ambiguous or unreadable values.
  const references = SetFrom.subjectPredicate(doc, `${WF}tracker`, TermAs.term, TermFrom.itself);
  if (references.size === 0) return;
  // The pod root determines the only eligible tracker. Never dereference an
  // arbitrary IRI from imported task data with the session's credentials.
  const url = new URL("tracker.ttl", podRoot).href;
  const project = trackerSubject(url);
  if (references.size !== 1 || doc.project !== project) throw new WorkflowError();
  try {
    const { dataset } = await readResource(url, (input, init) => fetchImpl(input, { ...init, redirect: "error" }));
    const tracker = new Tracker(project, dataset, DataFactory);
    if (!tracker.isTracker) throw new WorkflowError();
    if (!isDefaultWorkflow(tracker.workflow)) throw new CustomWorkflowError();
    // Tracker.workflow supplies defaults when no statuses were declared.
    const todo = new TermWrapper(`${url}#status-todo`, dataset, DataFactory);
    const types = SetFrom.subjectPredicate(todo, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
    if (!types.has(WF_STATE)) throw new WorkflowError();
  } catch (error) {
    if (error instanceof WorkflowError) throw error;
    throw new WorkflowError();
  }
}

/** The store config — wires the typed parse/build into the shared CRUD. */
export const ISSUES_CONFIG: StoreConfig<Issue> = {
  containerSlug: ISSUES_SLUG,
  /**
   * forClass = wf:Task (federation pss-77n): ProductivityStore.ensureRegistered()
   * calls ensureTypeRegistrations({ forClass: wf:Task, container: issues/ }) so
   * other apps enumerating wf:Task instance-containers discover this pod's issues.
   */
  forClass: ISSUE_CLASS,
  prefixes: PREFIXES,
  parse: parseIssue,
  build: buildIssue,
  async edit(url, data, dataset, current, { podRoot, fetchImpl }) {
    // Creator and creation date belong to the original reporter.
    const doc = new IssueDoc(`${url}#it`, dataset, DataFactory);
    if (data.state !== current.state) await checkWorkflowForMove(doc, podRoot, fetchImpl);
    applyIssue(doc, data, current);
    doc.modified = new Date();
  },
};

interface IssuesStoreOptions {
  podRoot: string;
  webId: string;
  /** Final document URL from the session profile load. */
  profileDocumentUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface IssueTrackerChoice {
  id: string;
  title: string;
  initial: IssueState;
}

/** Issue-specific authorship rules over the shared conditional CRUD. */
class IssuesStore extends ProductivityStore<Issue> {
  constructor(private readonly opts: IssuesStoreOptions) {
    super(ISSUES_CONFIG, opts.podRoot, opts.webId, opts.fetchImpl, opts.profileDocumentUrl);
  }

  override async ensureRegistered(): Promise<void> {
    await registerPrivateIssues(this.opts, { forClass: ISSUE_CLASS, container: this.container });
  }

  async trackerChoices(): Promise<IssueTrackerChoice[]> {
    return (await registeredTrackers(this.opts)).map((tracker) => {
      const first = tracker.workflow.statuses.find(status => status.iri === tracker.initialState);
      return {
        id: tracker.id,
        title: tracker.title || new URL(".", tracker.id).pathname.split("/").at(-2) || tracker.id,
        initial: first?.terminal ? "closed" : first?.slug === "in-progress" ? "in-progress" : "open",
      };
    });
  }

  override async list(): Promise<StoredItem<Issue>[]> {
    const items = await super.list();
    for (const tracker of await registeredTrackers(this.opts)) {
      const state = tracker.stateDocument as string;
      try {
        const { dataset, etag } = await readResource(state, trackerFetch(this.opts));
        for (const url of Task.issueSubjects(dataset, tracker.id)) {
          if (issueDocument(url, this.opts.podRoot) !== state) continue;
          const data = parseIssue(url, dataset, tracker);
          if (data) items.push({ url, data, etag });
        }
      } catch {
        // The board and its state file can have different access rules.
      }
    }
    return items;
  }

  private async sharedIssue(url: string, state: string) {
    const trackers = await registeredTrackers(this.opts, state);
    if (!trackers.length) throw new OutOfScopeError(url, this.container);
    const { dataset, etag } = await readResource(state, trackerFetch(this.opts));
    for (const tracker of trackers) {
      const data = parseIssue(url, dataset, tracker);
      if (data) return { dataset, etag, data, tracker };
    }
    throw new OutOfScopeError(url, this.container);
  }

  override async read(url: string): Promise<StoredItem<Issue> | undefined> {
    const state = issueDocument(url, this.opts.podRoot);
    if (!state) return super.read(url);
    const { data, etag } = await this.sharedIssue(url, state);
    return { url, data, etag };
  }

  override async update(url: string, data: Issue, etag?: string | null): Promise<{ etag: string | null }> {
    const state = issueDocument(url, this.opts.podRoot);
    if (!state) return super.update(url, data, etag);
    const current = await this.sharedIssue(url, state);
    if (etag === undefined) etag = current.etag;
    if (!etag || !/^"[^"]*"$/.test(etag)) throw new MissingEtagError();
    const doc = new IssueDoc(url, current.dataset, DataFactory).withTracker(current.tracker);
    applyIssue(doc, data, current.data);
    doc.modified = new Date();
    return writeResource(state, current.dataset, { etag, fetchImpl: trackerFetch(this.opts), prefixes: PREFIXES });
  }

  private async createInTracker(data: Issue, id: string) {
    const tracker = (await registeredTrackers(this.opts)).find(board => board.id === id);
    const state = tracker?.stateDocument;
    if (!tracker || !state) throw new OutOfScopeError(id, this.container);
    const fetchImpl = trackerFetch(this.opts);
    const { dataset, etag } = await readResource(state, fetchImpl);
    if (!etag || !/^"[^"]*"$/.test(etag)) throw new MissingEtagError();
    const url = `${state}#Iss${crypto.randomUUID()}`;
    const subject = DataFactory.namedNode(url);
    if (dataset.match(subject).size || dataset.match(null, null, subject).size)
      throw new ResourceWriteError(state, 412);
    const added = Task.buildIssue(url, tracker, {
      title: data.title,
      description: data.description,
      state: data.state === "closed" ? "closed" : "open",
      creator: this.opts.webId,
      assignee: isWebId(data.assignee) ? data.assignee : undefined,
      priority: data.priority,
    });
    const doc = new IssueDoc(url, added, DataFactory).withTracker(tracker);
    if (data.state !== doc.issueState) doc.setIssueState(data.state);
    const saved = await writeResource(state, new Store([...dataset, ...added]), { etag, fetchImpl, prefixes: PREFIXES });
    return { url, etag: saved.etag };
  }

  override create(data: Issue, slugHint?: string): Promise<{ url: string; etag: string | null }> {
    if (data.tracker) return this.createInTracker(data, data.tracker);
    return super.create(
      { ...data, creator: isWebId(this.opts.webId) ? this.opts.webId : data.creator },
      slugHint,
    );
  }
}

/** Build an Issues store bound to the active pod + WebID. */
export function issuesStore(opts: IssuesStoreOptions): IssuesStore {
  return new IssuesStore(opts);
}

/** Session-scoped options for best-effort issue assignment announcements. */
export interface IssueAssignmentOptions {
  actorWebId: string;
  /** The session user's storages; no notice is posted into them for anyone else. */
  ownStorageRoots: readonly string[];
  /** Session transport for guarded profile discovery and inbox delivery. */
  fetchImpl?: typeof fetch;
  /** The edit already succeeded; this hook only reports notification failures. */
  onError?: (message: string, detail: unknown) => void;
}

/**
 * One announcer per signed-in session, shared across editor visits. Only the
 * explicit user-edit entry point sends; ordinary store CRUD remains silent.
 */
export class IssueAssignmentAnnouncer {
  private readonly announced = new Set<string>();

  constructor(private readonly opts: IssueAssignmentOptions) {}

  /** Notify only after the server accepts the new resource and its final URL is known. */
  async createFromUser(
    store: ProductivityStore<Issue>,
    issue: Issue,
    mentions: readonly string[] = [],
  ): Promise<{ url: string; etag: string | null }> {
    const result = await store.create(issue, issue.title);
    this.notify(result.url, issue, undefined, mentions);
    return result;
  }

  /** Save an existing issue, then start delivery without waiting for the inbox. */
  async updateFromUser(
    store: ProductivityStore<Issue>,
    previous: StoredItem<Issue>,
    issue: Issue,
    mentions: readonly string[] = [],
  ): Promise<{ etag: string | null }> {
    const result = await store.update(previous.url, issue, previous.etag);
    this.notify(previous.url, issue, previous.data.assignee, mentions);
    return result;
  }

  private notify(url: string, issue: Issue, previous: string | undefined, mentions: readonly string[]) {
    const actor = recipient(this.opts.actorWebId);
    const assignee = recipient(issue.assignee);
    const before = recipient(previous);
    const title = issue.title.trim();
    // Mentions are explicit selections for THIS save only. Text and imported
    // RDF can never add recipients. Assignment wins when both select one person.
    const selected = new Set(mentions.map(recipient));
    selected.delete(actor);
    if (assignee && assignee !== actor && assignee !== before) {
      const key = JSON.stringify([url, before, assignee]);
      if (!this.announced.has(key)) {
        selected.delete(assignee);
        this.announced.add(key);
        this.deliver(url, assignee, title ? `You were assigned to "${title}"` : "You were assigned to an issue", key);
      }
    }
    for (const target of selected) {
      if (target) this.deliver(url, target, title ? `You were mentioned in "${title}"` : "You were mentioned in an issue");
    }
  }

  private deliver(url: string, target: string, summary: string, assignmentKey?: string): void {
    void sendNotification(
      {
        recipientWebId: target,
        actorWebId: this.opts.actorWebId,
        ownStorageRoots: this.opts.ownStorageRoots,
        ...issueAnnounce(url.includes("#") ? url : `${url}#it`, target, summary),
      },
      this.opts.fetchImpl,
    ).catch((error: unknown) => {
      if (assignmentKey) this.announced.delete(assignmentKey);
      try {
        this.opts.onError?.(
          assignmentKey ? "Couldn't notify the assignee." : "Couldn't notify a mentioned collaborator.",
          error,
        );
      } catch {
        // A reporting hook must not turn background delivery into a rejection.
      }
    });
  }
}

/** Match the Task setter's normalized spelling when de-duplicating WebIDs. */
function recipient(value: string | undefined): string | undefined {
  return value && isWebId(value) ? new URL(value).href : undefined;
}
