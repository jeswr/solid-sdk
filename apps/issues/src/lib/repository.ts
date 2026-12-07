// AUTHORED-BY Claude Opus 5.5
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { canonicalizeTaskDataset } from "./canonical-vocab";
import { Store, DataFactory, Writer } from "n3";
import type { DatasetCore } from "@rdfjs/types";
import { ContainerDataset } from "@solid/object";
import {
  Issue,
  Tracker,
  Comment,
  Sprint,
  SprintsDataset,
  Activity,
  ActivityLog,
  DEFAULT_WORKFLOW,
  canTransition,
  statusState,
  type ActivityKind,
  type ComponentDef,
  type FieldDef,
  type FieldValue,
  type FieldType,
  type IssueState,
  type IssueType,
  type LabelDef,
  type Priority,
  type RuleDef,
  type SavedViewDef,
  type StatusSlug,
  type VersionDef,
  type WipLimit,
  type WipLimits,
  type WorkflowDef,
} from "./issue";
import { wf, rdf, prov } from "./vocab";
import { ConflictError, WriteError, TransitionError } from "./errors";
import type { OpenBlocker } from "./dependencies";

const TRACKER_FRAGMENT = "#this";
// The issue subject fragment. `#it` is the SHARED federated canonical subject
// (`@jeswr/solid-task-model`'s `taskSubject(url)` === `${url}#it`), so a task this
// app CREATES is found by the shared `parseTask(url, dataset)` (which looks at
// `${url}#it`) — i.e. it shows up as "assigned to me" in the Pod Manager. The READ
// path (`issueSubject`) still discovers the subject by `rdf:type wf:Task` first, so
// legacy issues authored at the old `#this` fragment continue to read correctly.
const ISSUE_FRAGMENT = "#it";
const DEFAULT_TITLE = "Issues";

export interface CommentRecord {
  author?: string;
  content: string;
  created?: Date;
  mentions: string[];
}

/** A render-friendly snapshot of one worklog entry (F4 time tracking). */
export interface WorklogRecord {
  /** The entry node IRI (stable identity for keys). */
  id: string;
  /** Who logged the work (`prov:wasAssociatedWith`). */
  actor?: string;
  /** When the work was logged (`prov:startedAtTime`). */
  at?: Date;
  /** Logged effort in seconds. */
  seconds: number;
  /** Optional free-text note (`dct:description`). */
  note?: string;
}

/** A render-friendly snapshot of one issue (decoupled from the RDF wrapper). */
export interface IssueRecord {
  url: string;
  title: string;
  description?: string;
  state: IssueState;
  status: StatusSlug;
  issueType: IssueType;
  priority?: Priority;
  labels: string[];
  /** Component slugs (a second categorization dimension — areas/modules). */
  components: string[];
  /** The version this issue was observed in (a tracker-version slug), if any. */
  affectsVersion?: string;
  /** The version this issue is targeted to be fixed in (a tracker-version slug), if any. */
  fixVersion?: string;
  assignee?: string;
  creator?: string;
  dateDue?: Date;
  /** Parent issue URL (this is a sub-task), if any. */
  parent?: string;
  /** Issue URLs that block this one. */
  blockedBy: string[];
  /** Issue URLs this one (non-blockingly) relates to (`dct:relation`). */
  relatesTo: string[];
  /** The issue this one is a duplicate of / superseded by (`dct:isReplacedBy`). */
  duplicateOf?: string;
  /** The issue this one was cloned from (`prov:wasDerivedFrom`). */
  clonedFrom?: string;
  /** Attached file URLs in the pod. */
  attachments: string[];
  /** Story-point estimate. */
  estimate?: number;
  /** Backlog rank (lower first). */
  rank?: number;
  created?: Date;
  modified?: Date;
  /** When the issue was completed (cleared on reopen). */
  endedAt?: Date;
  /** F4: worklog entries logged against this issue (newest first). */
  worklog: WorklogRecord[];
  /** F4: total logged effort on THIS issue (own worklog only), in seconds. */
  loggedSeconds: number;
  comments: CommentRecord[];
  /** Custom-field values keyed by field slug (selects hold the option IRI). */
  fields: Record<string, FieldValue>;
  /** Whether the signed-in user may write this issue (from WAC-Allow). */
  canWrite: boolean;
}

export interface SprintRecord {
  iri: string;
  title: string;
  startDate?: Date;
  endDate?: Date;
  state: "planned" | "active" | "done";
  taskUrls: string[];
  /** Points committed to the sprint, snapshotted when it completes. */
  committedPoints?: number;
}

/** A render-friendly snapshot of one provenance activity-log entry (F3). */
export interface ActivityRecord {
  /** The activity node IRI (stable identity for keys). */
  id: string;
  kind: ActivityKind;
  /** Actor WebID (`prov:wasAssociatedWith`), if recorded. */
  actor?: string;
  /** When the change happened (`prov:startedAtTime`). */
  at?: Date;
  /** Prior value (`prov:used`) — a status-class IRI / WebID / issue IRI. */
  used?: string;
  /** New value (`prov:generated`) — a status-class IRI / WebID / issue IRI. */
  generated?: string;
}

export interface NewIssueInput {
  title: string;
  description?: string;
  assignee?: string;
  dateDue?: Date;
  priority?: Priority;
  status?: StatusSlug;
  issueType?: IssueType;
  labels?: string[];
  /** Component display names (declared on the tracker on first use, like labels). */
  components?: string[];
  /** The version this issue was observed in — a display name (declared on use). */
  affectsVersion?: string;
  /** The version this issue is targeted to be fixed in — a display name (declared on use). */
  fixVersion?: string;
  parent?: string;
  blockedBy?: string[];
  /** Issue URLs this one relates to (non-blocking, `dct:relation`). */
  relatesTo?: string[];
  /** The issue this duplicates / is superseded by (`dct:isReplacedBy`). */
  duplicateOf?: string;
  /** The issue this was cloned from (`prov:wasDerivedFrom`). */
  clonedFrom?: string;
  estimate?: number;
  rank?: number;
  creator?: string;
  /** Custom-field values keyed by field slug (undefined clears a value). */
  fields?: Record<string, FieldValue | undefined>;
}
export type IssuePatch = Partial<Omit<NewIssueInput, "creator">>;

// Force revalidation on every pod read. CSS serves ETag/Last-Modified with no
// Cache-Control, so browsers heuristically cache GETs; with `Vary: Accept` the
// cache variant written by our GETs is not invalidated by PUTs (different vary
// key), so an immediate read-after-write can return the PRE-write body. The
// request directive makes the browser revalidate (304/200) against the server.
const NO_CACHE = { "cache-control": "no-cache" } as const;
const opts = (fetchImpl?: typeof fetch) => ({ headers: NO_CACHE, ...(fetchImpl ? { fetch: fetchImpl } : {}) });

function dirOf(url: string): string {
  return url.slice(0, url.lastIndexOf("/") + 1);
}

/**
 * Whether WAC-Allow lets the caller change the issue; true when it doesn't say. `user` describes
 * whoever sent the request, and the auth-patched fetch sends credentials only after a 401, so a
 * public issue is answered to an anonymous request (CSS: user="read",public="read", even to the
 * owner). A missing write/append is a denial only when `user` grants a mode beyond `public`,
 * which proves an identified requester; otherwise the server decides when we save.
 */
function wacAllowsWrite(response: Response): boolean {
  const header = response.headers.get("wac-allow");
  if (!header) return true;
  const group = (name: string) =>
    new RegExp(`(?:^|,)\\s*${name}\\s*=\\s*"([^"]*)"`, "i")
      .exec(header)?.[1]
      .toLowerCase()
      .split(/\s+/)
      .filter((mode) => ["read", "write", "append", "control"].includes(mode));
  const modes = group("user");
  if (!modes) return true;
  if (modes.includes("write") || modes.includes("append")) return true;
  const open = group("public") ?? [];
  return !modes.some((mode) => !open.includes(mode));
}

function serialize(dataset: DatasetCore): Promise<string> {
  const writer = new Writer({ format: "text/turtle" });
  for (const q of canonicalizeTaskDataset(dataset, DataFactory)) writer.addQuad(q);
  return new Promise((resolve, reject) =>
    writer.end((err, result) => (err ? reject(err) : resolve(result))),
  );
}

/** The issue's subject: the first IRI typed `wf:Task`. Pod data is untrusted, so a blank-node task is skipped (its label is not an IRI). */
export function issueSubject(dataset: DatasetCore, docUrl: string): string {
  for (const q of dataset.match(null, DataFactory.namedNode(rdf("type")), DataFactory.namedNode(wf("Task")))) {
    if (q.subject.termType === "NamedNode") return q.subject.value;
  }
  return `${docUrl}${ISSUE_FRAGMENT}`;
}

function toRecord(issue: Issue, url: string, canWrite: boolean, fieldDefs: FieldDef[] = []): IssueRecord {
  const fields: Record<string, FieldValue> = {};
  for (const def of fieldDefs) {
    const value = issue.getField(def);
    if (value !== undefined) fields[def.slug] = value;
  }
  return {
    fields,
    url,
    title: issue.title ?? "(untitled)",
    description: issue.description,
    state: issue.state,
    status: issue.status,
    issueType: issue.issueType,
    priority: issue.priority,
    labels: issue.labels,
    components: issue.components,
    affectsVersion: issue.affectsVersion,
    fixVersion: issue.fixVersion,
    assignee: issue.assignee,
    creator: issue.creator,
    dateDue: issue.dateDue,
    parent: issue.parent,
    blockedBy: [...issue.blockedBy],
    relatesTo: [...issue.relatesTo],
    duplicateOf: issue.duplicateOf,
    clonedFrom: issue.clonedFrom,
    attachments: [...issue.attachments],
    estimate: issue.estimate,
    rank: issue.rank,
    created: issue.created,
    modified: issue.modified,
    endedAt: issue.endedAt,
    worklog: issue.worklog.map((w) => ({ id: w.id, actor: w.actor, at: w.at, seconds: w.seconds, note: w.note })),
    loggedSeconds: issue.loggedSeconds,
    comments: issue.comments.map((c) => ({
      author: c.author,
      content: c.content ?? "",
      created: c.created,
      mentions: [...c.mentions],
    })),
    canWrite,
  };
}

/** One loaded issue document, for conditional read-modify-write. */
interface LoadedIssue {
  dataset: DatasetCore;
  etag: string | null;
  issue: Issue;
  canWrite: boolean;
}

/**
 * The tracker: a config document (`tracker.ttl#this`) plus an `issues/` container
 * holding one document per issue. Per-issue documents make per-issue access
 * control possible (each can carry its own ACL). Writes are conditional PUTs on
 * the individual issue's ETag.
 */
export class Repository {
  constructor(
    readonly trackerUrl: string,
    private readonly fetchImpl?: typeof fetch,
    /** The signed-in user's WebID — stamped as the actor of activity-log entries. */
    private readonly actor?: string,
  ) {}

  /**
   * The last activity timestamp this instance stamped (epoch ms). Two appends
   * triggered by back-to-back mutations can land in the same millisecond; the
   * timeline orders by `prov:startedAtTime`, so a collision makes their order
   * non-deterministic. Clamping each append to be strictly after the previous
   * one keeps the recorded order faithful to the append order.
   */
  private lastActivityAt = 0;

  get trackerIri(): string {
    return `${this.trackerUrl}${TRACKER_FRAGMENT}`;
  }
  get containerUrl(): string {
    return new URL("issues/", dirOf(this.trackerUrl)).toString();
  }
  /** The sibling `activity/` container holding one paginated log per issue. */
  get activityContainerUrl(): string {
    return new URL("activity/", dirOf(this.trackerUrl)).toString();
  }

  /** Load the tracker config; a 404 yields an empty, unconfigured tracker. */
  async loadTracker(): Promise<{ dataset: DatasetCore; etag: string | null; tracker: Tracker; exists: boolean }> {
    try {
      const { dataset, etag } = await fetchRdf(this.trackerUrl, opts(this.fetchImpl));
      return { dataset, etag, tracker: new Tracker(this.trackerIri, dataset, DataFactory), exists: true };
    } catch (e) {
      if (e instanceof RdfFetchError && e.status === 404) {
        const dataset: DatasetCore = new Store();
        return { dataset, etag: null, tracker: new Tracker(this.trackerIri, dataset, DataFactory), exists: false };
      }
      throw e;
    }
  }

  /** Create the tracker config (with priority/label classes) if it doesn't exist. */
  async ensureTracker(title: string = DEFAULT_TITLE): Promise<Tracker> {
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) {
      tracker.configure(title);
      await this.put(this.trackerUrl, dataset, etag);
    }
    return tracker;
  }

  /**
   * Ensure the tracker declares each given label (by display name) as a category
   * class, returning their slugs. No-op for an empty list.
   */
  async declareLabels(displayLabels: string[]): Promise<string[]> {
    if (displayLabels.length === 0) return [];
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) tracker.configure(DEFAULT_TITLE);
    const known = new Map(tracker.labelDefs.map((d) => [d.label.toLowerCase(), d.slug]));
    const slugs = displayLabels.map((l) => known.get(l.toLowerCase()) ?? tracker.defineLabel(l));
    await this.put(this.trackerUrl, dataset, etag);
    return slugs;
  }

  /** All label definitions declared on the tracker. */
  async labels(): Promise<LabelDef[]> {
    const { tracker } = await this.loadTracker();
    return tracker.labelDefs;
  }

  /**
   * Ensure the tracker declares each given component (by display name) as a
   * category class, returning their slugs. No-op for an empty list — mirrors
   * {@link declareLabels}.
   */
  async declareComponents(displayLabels: string[]): Promise<string[]> {
    if (displayLabels.length === 0) return [];
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) tracker.configure(DEFAULT_TITLE);
    // Match an existing component by EITHER its label or its slug, so a caller
    // that round-trips the stored slug (e.g. the edit form before the tracker
    // defs have loaded) reuses the definition rather than re-minting it under
    // the slug as a new display label.
    const byLabel = new Map(tracker.componentDefs.map((d) => [d.label.toLowerCase(), d.slug]));
    const bySlug = new Map(tracker.componentDefs.map((d) => [d.slug, d.slug]));
    const slugs = displayLabels.map((l) => {
      const key = l.toLowerCase();
      return byLabel.get(key) ?? bySlug.get(key) ?? tracker.defineComponent(l);
    });
    await this.put(this.trackerUrl, dataset, etag);
    return slugs;
  }

  /**
   * Ensure the tracker declares the given version (by display name), returning its
   * slug, or undefined for an empty/absent name. A version absent from the tracker
   * is appended (unreleased, no date); an existing one keeps its metadata.
   */
  async declareVersion(displayName: string | undefined): Promise<string | undefined> {
    const name = displayName?.trim();
    if (!name) return undefined;
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) tracker.configure(DEFAULT_TITLE);
    // Match an existing version by EITHER its label or its slug, so re-submitting
    // an unchanged issue that carries the stored slug (e.g. the edit form before
    // the tracker defs loaded) does NOT redefine the version — which would
    // overwrite its label with the slug and CLEAR its release date / released
    // flag. Only a genuinely new name mints a definition.
    const defs = tracker.versionDefs;
    const existing = defs.find((d) => d.label.toLowerCase() === name.toLowerCase() || d.slug === name.toLowerCase());
    if (existing) return existing.slug;
    const slug = tracker.defineVersion(name).slug;
    await this.put(this.trackerUrl, dataset, etag);
    return slug;
  }

  /** All component definitions declared on the tracker. */
  async components(): Promise<ComponentDef[]> {
    const { tracker } = await this.loadTracker();
    return tracker.componentDefs;
  }

  /** Define (or relabel) a component on the tracker, returning its slug. */
  async defineComponent(label: string): Promise<string> {
    let slug = "";
    await this.mutateTracker((dataset) => {
      slug = new Tracker(this.trackerIri, dataset, DataFactory).defineComponent(label);
    });
    return slug;
  }

  /** Remove a component definition (issue type-quads referencing it are untouched). */
  async removeComponent(slug: string): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).removeComponent(slug);
    });
  }

  /** All version (release) definitions declared on the tracker, in declared order. */
  async versions(): Promise<VersionDef[]> {
    const { tracker } = await this.loadTracker();
    return tracker.versionDefs;
  }

  /** Define (or redefine) a version on the tracker. */
  async defineVersion(
    label: string,
    opts: { position?: number; releaseDate?: Date; released?: boolean } = {},
  ): Promise<VersionDef> {
    let def: VersionDef | undefined;
    await this.mutateTracker((dataset) => {
      def = new Tracker(this.trackerIri, dataset, DataFactory).defineVersion(label, opts);
    });
    return def!;
  }

  /** Remove a version definition (issue affects/fix links are left in place). */
  async removeVersion(slug: string): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).removeVersion(slug);
    });
  }

  /** A snapshot of tracker-level config for the UI. */
  async info(): Promise<{
    title?: string;
    labels: LabelDef[];
    components: ComponentDef[];
    versions: VersionDef[];
    fields: FieldDef[];
    groupMembers: string[];
    assigneeGroup?: string;
    workflow: WorkflowDef;
    /** Per-column WIP limits (#111), keyed by status slug. */
    wipLimits: WipLimits;
    /** Automation rules declared on the tracker (#112). */
    rules: RuleDef[];
  }> {
    const { tracker } = await this.loadTracker();
    return {
      title: tracker.title,
      labels: tracker.labelDefs,
      components: tracker.componentDefs,
      versions: tracker.versionDefs,
      fields: tracker.fieldDefs,
      groupMembers: tracker.groupMembers,
      assigneeGroup: tracker.assigneeGroup,
      workflow: tracker.workflow,
      wipLimits: tracker.wipLimits,
      rules: tracker.rules,
    };
  }

  /** The tracker's custom-field definitions. */
  async fieldDefs(): Promise<FieldDef[]> {
    const { tracker } = await this.loadTracker();
    return tracker.fieldDefs;
  }

  /** Define (or redefine) a custom field on the tracker. */
  async defineField(label: string, type: FieldType, optionLabels: string[] = []): Promise<FieldDef> {
    let def: FieldDef | undefined;
    await this.mutateTracker((dataset) => {
      def = new Tracker(this.trackerIri, dataset, DataFactory).defineField(label, type, optionLabels);
    });
    return def!;
  }

  /** Remove a custom field's definition (values on issues are left in place). */
  async removeField(slug: string): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).removeField(slug);
    });
  }

  /**
   * The tracker's saved views (shareable, pod-persisted). A collaborator without
   * tracker-config access — or a not-yet-configured tracker — gets [], so the UI
   * degrades to its local views rather than erroring.
   */
  async savedViews(): Promise<SavedViewDef[]> {
    try {
      const { tracker } = await this.loadTracker();
      return tracker.savedViews;
    } catch (e) {
      if (e instanceof RdfFetchError && (e.status === 401 || e.status === 403)) return [];
      throw e;
    }
  }

  /**
   * Define (or overwrite by IRI) a saved view on the tracker. With no `iri` a
   * fresh one is minted from the name; passing an existing IRI overwrites that
   * view (rename / re-query). Returns the stored definition.
   */
  async defineSavedView(name: string, payload: string, iri?: string): Promise<SavedViewDef> {
    let def: SavedViewDef | undefined;
    await this.mutateTracker((dataset) => {
      const tracker = new Tracker(this.trackerIri, dataset, DataFactory);
      def = iri ? tracker.defineSavedView(name, payload, iri) : tracker.defineSavedView(name, payload);
    });
    return def!;
  }

  /** Remove a saved view from the tracker. */
  async removeSavedView(iri: string): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).removeSavedView(iri);
    });
  }

  /** Set the assignee group's members (WebIDs) on the tracker. */
  async setAssigneeGroup(webIds: string[]): Promise<void> {
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) tracker.configure(DEFAULT_TITLE);
    tracker.setGroupMembers(webIds);
    await this.put(this.trackerUrl, dataset, etag);
  }

  /**
   * Conditional PUT. With a known `etag`, sends `If-Match` (lost-update guard).
   * With `etag === null` and `createOnly`, sends `If-None-Match: *` so the write
   * only succeeds if the resource does NOT yet exist — two concurrent creators of
   * the same URL then both can't win, and the loser gets a 412 to retry against.
   */
  private async put(url: string, dataset: DatasetCore, etag: string | null, createOnly = false): Promise<void> {
    const doFetch = this.fetchImpl ?? fetch;
    const headers: Record<string, string> = { "content-type": "text/turtle" };
    if (etag) headers["if-match"] = etag;
    else if (createOnly) headers["if-none-match"] = "*";
    const res = await doFetch(url, { method: "PUT", headers, body: await serialize(dataset) });
    if (res.status === 412) throw new ConflictError(url);
    if (!res.ok && res.status !== 205) throw new WriteError(url, res.status);
  }

  /** List every issue in the container (newest first), plus whether new issues can be created. */
  async list(): Promise<{ issues: IssueRecord[]; canCreate: boolean }> {
    let memberUrls: string[];
    let canCreate = true;
    try {
      const { dataset, response } = await fetchRdf(this.containerUrl, opts(this.fetchImpl));
      canCreate = wacAllowsWrite(response);
      const container = new ContainerDataset(dataset, DataFactory).container;
      memberUrls = [...(container?.contains ?? [])]
        .filter((r) => !r.isContainer)
        .map((r) => r.id)
        .filter((id) => id !== this.containerUrl && id.endsWith(".ttl"));
    } catch (e) {
      if (e instanceof RdfFetchError && e.status === 404) return { issues: [], canCreate: true }; // not created yet
      throw e;
    }

    // Custom-field definitions live in the tracker config; a collaborator
    // without config access still sees the issues, just without field values.
    const fieldDefs = await this.fieldDefs().catch(() => [] as FieldDef[]);

    const records = await Promise.all(
      memberUrls.map(async (url) => {
        try {
          const { dataset, response } = await fetchRdf(url, opts(this.fetchImpl));
          const subject = issueSubject(dataset, url);
          const issue = new Issue(subject, dataset, DataFactory);
          if (!issue.title && issue.state === "open" && issue.comments.length === 0 && !issue.tracker) return null;
          return toRecord(issue, url, wacAllowsWrite(response), fieldDefs);
        } catch {
          return null; // a member we can't read is simply omitted
        }
      }),
    );
    const issues = records
      .filter((r): r is IssueRecord => r !== null)
      .sort((a, b) => (b.created?.getTime() ?? 0) - (a.created?.getTime() ?? 0));
    return { issues, canCreate };
  }

  private async openIssue(url: string): Promise<LoadedIssue> {
    const { dataset, etag, response } = await fetchRdf(url, opts(this.fetchImpl));
    return { dataset, etag, issue: new Issue(issueSubject(dataset, url), dataset, DataFactory), canWrite: wacAllowsWrite(response) };
  }

  /** Resolve field slugs to definitions and apply the values to an issue. */
  private applyFields(issue: Issue, defs: FieldDef[], values: Record<string, FieldValue | undefined>): void {
    for (const [slug, value] of Object.entries(values)) {
      const def = defs.find((d) => d.slug === slug);
      if (def) issue.setField(def, value);
    }
  }

  /** Create a new issue document and return its URL. `input.labels` are display names. */
  async create(input: NewIssueInput): Promise<string> {
    const tracker = await this.ensureTracker();
    const fieldDefs = tracker.fieldDefs;
    const workflow = tracker.workflow;
    const labelSlugs = await this.declareLabels(input.labels ?? []);
    const componentSlugs = await this.declareComponents(input.components ?? []);
    const affectsVersionSlug = await this.declareVersion(input.affectsVersion);
    const fixVersionSlug = await this.declareVersion(input.fixVersion);
    const url = `${this.containerUrl}${crypto.randomUUID()}.ttl`;
    const dataset: DatasetCore = new Store();
    const issue = new Issue(`${url}${ISSUE_FRAGMENT}`, dataset, DataFactory);
    issue.tracker = this.trackerIri; // set first so status/priority/label IRIs resolve
    const now = new Date();
    // Default to the workflow's declared initial state (statuses[0]) — NOT the
    // built-in "todo", which need not exist in a custom workflow. A supplied
    // status is validated against the workflow, and its open/closed resolution
    // is applied so a terminal initial status (e.g. "shipped") records as closed.
    const initial = workflow.statuses[0].slug;
    const status = input.status ?? initial;
    if (!workflow.statuses.some((s) => s.slug === status)) {
      throw new TransitionError(initial, status, `"${status}" is not a status in this tracker's workflow.`);
    }
    issue.setStatus(status, statusState(workflow, status) === "closed"); // status (+ wf:Open/Closed) + wf:Task
    issue.issueType = input.issueType ?? "task";
    issue.title = input.title;
    issue.description = input.description;
    issue.assignee = input.assignee;
    issue.dateDue = input.dateDue;
    issue.creator = input.creator;
    issue.priority = input.priority;
    issue.labels = labelSlugs;
    issue.components = componentSlugs;
    issue.affectsVersion = affectsVersionSlug;
    issue.fixVersion = fixVersionSlug;
    issue.parent = input.parent;
    issue.duplicateOf = input.duplicateOf;
    issue.clonedFrom = input.clonedFrom;
    issue.estimate = input.estimate;
    issue.rank = input.rank;
    for (const b of input.blockedBy ?? []) issue.blockedBy.add(b);
    for (const r of input.relatesTo ?? []) issue.relatesTo.add(r);
    if (input.fields) this.applyFields(issue, fieldDefs, input.fields);
    issue.created = now;
    issue.modified = now;
    await this.put(url, dataset, null);
    return url;
  }

  /**
   * The tracker's configured workflow (F1). A collaborator without tracker-config
   * access — or a not-yet-configured tracker — falls back to {@link DEFAULT_WORKFLOW},
   * so status changes and the open/closed resolution always work.
   */
  async workflow(): Promise<WorkflowDef> {
    try {
      const { tracker } = await this.loadTracker();
      return tracker.workflow;
    } catch {
      return DEFAULT_WORKFLOW;
    }
  }

  /**
   * STRICT workflow re-read for the workflow editor's partial-save recovery (#75
   * P2-5). Unlike {@link workflow}, this NEVER substitutes {@link DEFAULT_WORKFLOW}:
   * it propagates a read error (network / 401 / 403 / 500) AND throws if the tracker
   * is missing/unconfigured. The recovery path must not mistake a failed re-read for
   * a confirmed-fresh workflow — a fallback DEFAULT could clear the editor's dirty
   * state and unlock it with bogus data (roborev job). The caller falls back to its
   * own last-known baseline when this throws.
   */
  async workflowStrict(): Promise<WorkflowDef> {
    const { dataset, tracker, exists } = await this.loadTracker(); // throws on a non-404 read error
    if (!exists || !tracker.title) {
      throw new WriteError(this.trackerUrl, 404, "Tracker is missing or unconfigured on re-read.");
    }
    // `tracker.workflow` falls back to DEFAULT_WORKFLOW when the doc declares NO
    // `#status-` `wf:State` classes — that fallback would violate the strict contract
    // (a configured-but-stateless tracker must not read back as the default workflow
    // and unlock recovery with bogus data: roborev job). Detect that case and throw.
    const statusPrefix = `${this.trackerIri.replace(/#.*$/, "")}#status-`;
    const nn = DataFactory.namedNode.bind(DataFactory);
    let hasState = false;
    for (const q of dataset.match(null, nn(rdf("type")), nn(wf("State")))) {
      if (q.subject.value.startsWith(statusPrefix)) {
        hasState = true;
        break;
      }
    }
    if (!hasState) {
      throw new WriteError(this.trackerUrl, 422, "Tracker declares no workflow statuses on re-read.");
    }
    return tracker.workflow;
  }

  /** Declare (replacing any existing) a custom workflow on the tracker (F1). */
  async defineWorkflow(workflow: WorkflowDef): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).defineWorkflow(workflow);
    });
  }

  // ---- WIP limits (#111 P1-1) ----

  /** Per-column WIP limits declared on the tracker, keyed by status slug. */
  async wipLimits(): Promise<WipLimits> {
    const { tracker } = await this.loadTracker();
    return tracker.wipLimits;
  }

  /** Set (or clear) the WIP min/max on one status column. */
  async setWipLimit(slug: StatusSlug, limit: WipLimit): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).setWipLimit(slug, limit);
    });
  }

  // ---- Automation rules (#112 P1-3) ----

  /** The automation rules declared on the tracker. */
  async rules(): Promise<RuleDef[]> {
    const { tracker } = await this.loadTracker();
    return tracker.rules;
  }

  /** Define (or overwrite by IRI) an automation rule on the tracker. */
  async defineRule(def: Omit<RuleDef, "iri"> & { iri?: string }): Promise<RuleDef> {
    let stored: RuleDef | undefined;
    await this.mutateTracker((dataset) => {
      stored = new Tracker(this.trackerIri, dataset, DataFactory).defineRule(def);
    });
    return stored!;
  }

  /** Remove an automation rule from the tracker (by its IRI). */
  async removeRule(iri: string): Promise<void> {
    await this.mutateTracker((dataset) => {
      new Tracker(this.trackerIri, dataset, DataFactory).removeRule(iri);
    });
  }

  async update(url: string, patch: IssuePatch): Promise<void> {
    const labelSlugs = "labels" in patch && patch.labels ? await this.declareLabels(patch.labels) : undefined;
    const componentSlugs = "components" in patch && patch.components ? await this.declareComponents(patch.components) : undefined;
    // Versions are single-valued: an explicit `undefined` clears, so resolve the
    // slug only when a (non-empty) name is supplied; the `"x" in patch` check
    // below still drives whether the predicate is written/cleared.
    const affectsVersionSlug = "affectsVersion" in patch ? await this.declareVersion(patch.affectsVersion) : undefined;
    const fixVersionSlug = "fixVersion" in patch ? await this.declareVersion(patch.fixVersion) : undefined;
    const workflow = "status" in patch && patch.status ? await this.workflow() : undefined;
    const { dataset, etag, issue } = await this.openIssue(url);
    // Snapshot the change-tracked fields BEFORE mutating, so the activity log
    // records the true before→after (F3).
    const before = { status: issue.status, assignee: issue.assignee, duplicateOf: issue.duplicateOf };
    if ("title" in patch) issue.title = patch.title;
    if ("description" in patch) issue.description = patch.description;
    if ("assignee" in patch) issue.assignee = patch.assignee;
    if ("dateDue" in patch) issue.dateDue = patch.dateDue;
    if ("priority" in patch) issue.priority = patch.priority;
    if ("status" in patch && patch.status && workflow) this.applyStatus(issue, patch.status, workflow);
    if ("issueType" in patch && patch.issueType) issue.issueType = patch.issueType;
    if (labelSlugs) issue.labels = labelSlugs;
    if (componentSlugs) issue.components = componentSlugs;
    // Single-valued versions: present-in-patch ⇒ set (or clear when the resolved
    // slug is undefined, i.e. the supplied name was empty).
    if ("affectsVersion" in patch) issue.affectsVersion = affectsVersionSlug;
    if ("fixVersion" in patch) issue.fixVersion = fixVersionSlug;
    if ("parent" in patch) issue.parent = patch.parent;
    if ("duplicateOf" in patch) issue.duplicateOf = patch.duplicateOf;
    if ("clonedFrom" in patch) issue.clonedFrom = patch.clonedFrom;
    if ("estimate" in patch) issue.estimate = patch.estimate;
    if ("rank" in patch) issue.rank = patch.rank;
    if ("blockedBy" in patch && patch.blockedBy) {
      // `clear()` removes every stored object of the predicate, including members
      // the guarded live set does not surface (urn: IRIs, literals); deleting the
      // iterated members would leave those behind (int6 pr502 F7).
      const set = issue.blockedBy;
      set.clear();
      for (const b of patch.blockedBy) set.add(b);
    }
    if ("relatesTo" in patch && patch.relatesTo) {
      const set = issue.relatesTo;
      set.clear();
      for (const r of patch.relatesTo) set.add(r);
    }
    if (patch.fields) {
      const defs = await this.fieldDefs().catch(() => [] as FieldDef[]);
      this.applyFields(issue, defs, patch.fields);
    }
    issue.modified = new Date();
    await this.put(url, dataset, etag);

    // Append provenance for the change-tracked fields (after the issue write
    // succeeds, so the log never gets ahead of the issue). Best-effort.
    const now = new Date();
    if (workflow && "status" in patch && patch.status && before.status !== patch.status) {
      await this.appendActivity(url, { kind: "status", at: now, used: this.statusClassOf(url, before.status), generated: this.statusClassOf(url, patch.status) });
    }
    if ("assignee" in patch && before.assignee !== patch.assignee) {
      await this.appendActivity(url, { kind: "assignment", at: now, used: before.assignee, generated: patch.assignee });
    }
    if ("duplicateOf" in patch && before.duplicateOf !== patch.duplicateOf) {
      await this.appendActivity(url, { kind: "link", at: now, used: before.duplicateOf, generated: patch.duplicateOf });
    }
  }

  async setState(url: string, state: IssueState): Promise<void> {
    // Closing/reopening maps onto the workflow: the first terminal status closes,
    // the first non-terminal status (the initial state) reopens.
    const workflow = await this.workflow();
    const target = state === "closed"
      ? workflow.statuses.find((s) => s.terminal)?.slug
      : workflow.statuses.find((s) => !s.terminal)?.slug;
    await this.setStatus(url, target ?? (state === "closed" ? "done" : "todo"));
  }

  async setStatus(url: string, status: StatusSlug): Promise<void> {
    const workflow = await this.workflow();
    const { dataset, etag, issue } = await this.openIssue(url);
    const from = issue.status;
    this.applyStatus(issue, status, workflow);
    issue.modified = new Date();
    await this.put(url, dataset, etag);
    if (from !== status) {
      await this.appendActivity(url, {
        kind: "status",
        at: new Date(),
        used: this.statusClassOf(url, from),
        generated: this.statusClassOf(url, status),
      });
    }
  }

  /**
   * Administrative status migration (#75 P2-5): move an issue to `status`
   * **bypassing the workflow transition rules**. This is NOT a user workflow move —
   * it is the workflow editor relocating an issue OUT OF a state that is being
   * deleted, so the issue is never orphaned onto a `#status-` class that is about
   * to disappear. The transition `from → status` may legitimately not be a declared
   * edge (e.g. moving a "won't fix" issue to "todo"), so {@link canTransition} is
   * deliberately not consulted; the target's open/closed resolution and the
   * append-only activity log are still applied exactly as {@link setStatus} does.
   *
   * The target MUST be a status declared in the tracker's workflow — migrating onto
   * an undeclared slug would itself orphan the issue — so an unknown target throws.
   */
  async migrateStatus(url: string, status: StatusSlug): Promise<void> {
    const workflow = await this.workflow();
    if (!workflow.statuses.some((s) => s.slug === status)) {
      throw new TransitionError("(migration)", status, `"${status}" is not a status in this tracker's workflow.`);
    }
    const { dataset, etag, issue } = await this.openIssue(url);
    const from = issue.status;
    // Set the status + its open/closed resolution, but skip the transition guard.
    issue.setStatus(status, statusState(workflow, status) === "closed");
    issue.modified = new Date();
    await this.put(url, dataset, etag);
    if (from !== status) {
      await this.appendActivity(url, {
        kind: "status",
        at: new Date(),
        used: this.statusClassOf(url, from),
        generated: this.statusClassOf(url, status),
      });
    }
  }

  /**
   * Dependency enforcement (#75 P1-4): the AUTHORITATIVE open-blocker check for a
   * transition. Reads `issueUrl`'s `dct:requires` blockers and resolves EACH
   * blocker's *current* state from the pod (a fresh read, not stale in-memory
   * data), returning the ones that are not yet closed. This is a **warning**
   * source — it never blocks or mutates anything; the transition still proceeds.
   *
   * Used by the UI to confirm before starting/completing a blocked issue. The
   * synchronous {@link openBlockersOf} (in `dependencies.ts`) is the instant
   * in-memory equivalent the board uses; this is the slower, server-fresh check.
   *
   * Fail-open: a blocker that cannot be read (deleted, cross-pod, no access) is
   * NOT reported as blocking — we never obstruct on data we can't resolve.
   */
  async openBlockers(issueUrl: string): Promise<OpenBlocker[]> {
    const { issue } = await this.openIssue(issueUrl);
    const blockerUrls = [...issue.blockedBy];
    const results = await Promise.all(
      blockerUrls.map(async (url): Promise<OpenBlocker | null> => {
        try {
          const { issue: blocker } = await this.openIssue(url);
          // A closed blocker no longer obstructs; an open one is surfaced.
          if (blocker.state === "closed") return null;
          return { url, title: blocker.title, status: blocker.status };
        } catch {
          return null; // unreadable blocker → fail-open (not reported)
        }
      }),
    );
    return results.filter((b): b is OpenBlocker => b !== null);
  }

  /** The `#status-<slug>` class IRI of a status, derived from the tracker doc. */
  private statusClassOf(_issueUrl: string, slug: StatusSlug): string {
    return `${this.trackerUrl}#status-${slug}`;
  }

  /**
   * Apply a status to an issue, enforcing the workflow's transition rules and its
   * open/closed resolution (terminal ⇒ wf:Closed). A disallowed move throws
   * {@link TransitionError}; same-status re-asserts are always allowed.
   */
  private applyStatus(issue: Issue, status: StatusSlug, workflow: WorkflowDef): void {
    const from = issue.status;
    if (from !== status && !canTransition(workflow, from, status)) {
      throw new TransitionError(from, status);
    }
    issue.setStatus(status, statusState(workflow, status) === "closed");
  }

  async addComment(url: string, content: string, author?: string, mentions: string[] = []): Promise<void> {
    const { dataset, etag, issue } = await this.openIssue(url);
    const comment = new Comment(`${url}#msg-${crypto.randomUUID()}`, dataset, DataFactory);
    comment.markMessage();
    comment.content = content;
    comment.author = author;
    comment.created = new Date();
    for (const m of mentions) comment.mentions.add(m);
    issue.messages.add(comment);
    issue.modified = new Date();
    await this.put(url, dataset, etag);
  }

  /**
   * Log work against an issue (F4 time tracking). Appends a NEW worklog entry
   * (`prov:Activity` of `dct:type "worklog"`) to the issue's document — existing
   * entries are never touched (append-only). The actor defaults to the repository's
   * signed-in WebID. `seconds` must be a positive, finite number.
   */
  async logWork(url: string, seconds: number, note?: string, at: Date = new Date()): Promise<void> {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new RangeError("Logged work must be a positive number of seconds.");
    }
    const { dataset, etag, issue } = await this.openIssue(url);
    issue.logWork(`${url}#work-${crypto.randomUUID()}`, { actor: this.actor, at, seconds, note: note?.trim() || undefined });
    issue.modified = new Date();
    await this.put(url, dataset, etag);
  }

  // ---- Provenance activity log (F3): append-only, paginated, one log per issue ----

  /** Max entries per log page before rolling over to a fresh page (caps doc growth). */
  private static readonly ACTIVITY_PAGE_SIZE = 200;

  /** The stem (`<activity/>/<issue-uuid>`) of an issue's paginated log pages. */
  private activityStem(issueUrl: string): string {
    const last = issueUrl.slice(issueUrl.lastIndexOf("/") + 1);
    const slug = (last.endsWith(".ttl") ? last.slice(0, -4) : last).split("#")[0];
    return `${this.activityContainerUrl}${slug}`;
  }

  /** Page document URL: `<stem>.ttl` for page 0, `<stem>.<n>.ttl` thereafter. */
  private activityPageUrl(stem: string, page: number): string {
    return page === 0 ? `${stem}.ttl` : `${stem}.${page}.ttl`;
  }

  /** How many times to retry an append that loses a conditional-write race. */
  private static readonly ACTIVITY_APPEND_RETRIES = 4;

  /**
   * Append one provenance entry for `issueUrl` (F3). Strictly append-only: it
   * reads the current page, adds a NEW `prov:Activity` node (never touching the
   * existing ones), and conditionally PUTs. When the page is full it rolls over
   * to a fresh page so no single document grows without bound. Best-effort — a
   * failure to log never fails the user's primary mutation.
   *
   * Concurrency-safe: a write to an EXISTING page is guarded by `If-Match`, and a
   * write that CREATES a page (page 0 of a fresh log, or a rolled-over page) is
   * guarded by `If-None-Match: *`. Either guard surfaces a concurrent writer as a
   * 412 ({@link ConflictError}); on conflict we re-read, re-roll, and re-append so
   * neither writer can silently overwrite the other's entry.
   */
  async appendActivity(
    issueUrl: string,
    entry: { kind: ActivityKind; at: Date; used?: string; generated?: string },
  ): Promise<void> {
    const stem = this.activityStem(issueUrl);
    // Keep timestamps strictly increasing across this instance's appends so the
    // recorded order matches the append order even at millisecond collisions.
    const at = new Date(Math.max(entry.at.getTime(), this.lastActivityAt + 1));
    this.lastActivityAt = at.getTime();
    const stamped = { ...entry, at };
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await this.appendActivityOnce(stem, stamped);
          return;
        } catch (e) {
          // A conflict means another writer created/extended the same page first.
          // Re-read from scratch (a fresh walk picks up the new page/entries) and
          // retry, so a concurrent create can never replace an existing entry.
          if (e instanceof ConflictError && attempt < Repository.ACTIVITY_APPEND_RETRIES) continue;
          throw e;
        }
      }
    } catch {
      // Logging is non-critical; swallow so a primary mutation still succeeds.
    }
  }

  /** One append attempt (walk → roll → conditional PUT). Throws {@link ConflictError} on a race. */
  private async appendActivityOnce(
    stem: string,
    entry: { kind: ActivityKind; at: Date; used?: string; generated?: string },
  ): Promise<void> {
    // Walk to the highest existing page (cheap: stops at the first 404).
    let page = 0;
    let current: { dataset: DatasetCore; etag: string | null } | undefined;
    for (;;) {
      const pageUrl = this.activityPageUrl(stem, page);
      try {
        const { dataset, etag } = await fetchRdf(pageUrl, opts(this.fetchImpl));
        current = { dataset, etag };
        page += 1;
      } catch (e) {
        if (e instanceof RdfFetchError && e.status === 404) break;
        throw e;
      }
    }
    page = Math.max(0, page - 1); // the last page that exists (or 0 if none)

    const count = current ? [...current.dataset.match(null, DataFactory.namedNode(rdf("type")), DataFactory.namedNode(prov("Activity")))].length : 0;
    // Roll over to a new page when the current one is full.
    const full = current !== undefined && count >= Repository.ACTIVITY_PAGE_SIZE;
    const creating = full || current === undefined; // a brand-new page document
    const targetPage = current === undefined ? 0 : full ? page + 1 : page;
    const targetUrl = this.activityPageUrl(stem, targetPage);
    const dataset: DatasetCore = creating ? new Store() : current!.dataset;
    const etag = creating ? null : current!.etag;

    const activity = new Activity(`${targetUrl}#act-${crypto.randomUUID()}`, dataset, DataFactory);
    activity.record({ kind: entry.kind, actor: this.actor, at: entry.at, used: entry.used, generated: entry.generated });
    // A new page is created with If-None-Match: * so a concurrent creator can't be
    // clobbered; an existing page is extended under its If-Match etag.
    await this.put(targetUrl, dataset, etag, creating);
  }

  /**
   * Read an issue's full activity log (F3), newest first. Reads every page until
   * a 404. Returns [] for an issue with no log (or an inaccessible one).
   */
  async activityLog(issueUrl: string): Promise<ActivityRecord[]> {
    const stem = this.activityStem(issueUrl);
    const out: ActivityRecord[] = [];
    for (let page = 0; ; page++) {
      const pageUrl = this.activityPageUrl(stem, page);
      try {
        const { dataset } = await fetchRdf(pageUrl, opts(this.fetchImpl));
        for (const entry of new ActivityLog(dataset, DataFactory).entries) {
          out.push({
            id: entry.id,
            kind: entry.kind ?? "status",
            actor: entry.actor,
            at: entry.at,
            used: entry.used,
            generated: entry.generated,
          });
        }
      } catch (e) {
        if (e instanceof RdfFetchError && e.status === 404) break;
        // An access error (401/403) or any other failure: stop, return what we have.
        break;
      }
    }
    // Newest first; ties broken by entry IRI so the order is STABLE when entries
    // from different writers share a timestamp.
    return out.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0) || a.id.localeCompare(b.id));
  }

  /** Default cap on log pages read per issue when reconstructing the CFD. */
  private static readonly STATUS_HISTORY_MAX_PAGES = 4;
  /** Default cap on concurrent per-issue log reads during a CFD fan-out. */
  private static readonly STATUS_HISTORY_CONCURRENCY = 6;

  /**
   * One issue's recorded status transitions for CFD replay (F3): the `{ to, at }`
   * of every `status`-kind `prov:Activity`, ascending by time. `to` is the slug
   * the issue moved into (`prov:generated`, the part after `#status-`). Reads at
   * most `maxPages` log pages so the fan-out stays bounded. Pages are numbered
   * oldest-first (page 0 = oldest; highest page = current), so reading up to
   * `maxPages` pages from the front captures the oldest transitions. For issues
   * with more pages than the cap, the most recent transitions are on the pages
   * not read — callers should reconcile with the issue's current record to keep
   * the present-day CFD band correct (see {@link computeCumulativeFlowBands}).
   * Returns [] for an issue with no log (or an inaccessible one).
   */
  async statusHistory(
    issueUrl: string,
    maxPages = Repository.STATUS_HISTORY_MAX_PAGES,
  ): Promise<{ to: StatusSlug; at: Date }[]> {
    const stem = this.activityStem(issueUrl);
    const out: { to: StatusSlug; at: Date }[] = [];
    for (let page = 0; page < maxPages; page++) {
      const pageUrl = this.activityPageUrl(stem, page);
      try {
        const { dataset } = await fetchRdf(pageUrl, opts(this.fetchImpl));
        for (const entry of new ActivityLog(dataset, DataFactory).entries) {
          if (entry.kind !== "status" || entry.at === undefined) continue;
          const to = this.slugOfStatusClass(entry.generated);
          if (to !== undefined) out.push({ to, at: entry.at });
        }
      } catch (e) {
        if (e instanceof RdfFetchError && e.status === 404) break;
        // An access error (401/403) or any other failure: stop, return what we have.
        break;
      }
    }
    return out.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  /**
   * Fan out {@link statusHistory} over `issueUrls` to feed the three-band CFD
   * ({@link computeCumulativeFlowBands}). Reads are bounded: at most `maxPages`
   * pages per issue and at most `concurrency` issues in flight at once, so a large
   * tracker does not open an unbounded number of simultaneous requests.
   */
  async dashboardStatusHistory(
    issueUrls: string[],
    maxPages = Repository.STATUS_HISTORY_MAX_PAGES,
    concurrency = Repository.STATUS_HISTORY_CONCURRENCY,
  ): Promise<Map<string, { to: StatusSlug; at: Date }[]>> {
    const result = new Map<string, { to: StatusSlug; at: Date }[]>();
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const i = next++;
        if (i >= issueUrls.length) return;
        const url = issueUrls[i];
        result.set(url, await this.statusHistory(url, maxPages));
      }
    };
    const workers = Array.from({ length: Math.max(1, Math.min(concurrency, issueUrls.length)) }, worker);
    await Promise.all(workers);
    return result;
  }

  /** Slug of a `#status-<slug>` class IRI (the part after `#status-`); undefined otherwise. */
  private slugOfStatusClass(iri: string | undefined): StatusSlug | undefined {
    if (!iri) return undefined;
    const marker = "#status-";
    const at = iri.lastIndexOf(marker);
    return at === -1 ? undefined : iri.slice(at + marker.length);
  }

  // ---- Sprints (schema:Event fragments in tracker.ttl; membership via wf:task) ----

  async listSprints(now = new Date()): Promise<SprintRecord[]> {
    let dataset: DatasetCore;
    try {
      ({ dataset } = await this.loadTracker());
    } catch (e) {
      // A collaborator may have container access but no tracker-config access —
      // sprint metadata is then simply unavailable. Anything else is a real error.
      if (e instanceof RdfFetchError && (e.status === 401 || e.status === 403)) return [];
      throw e;
    }
    const out: SprintRecord[] = [];
    for (const sp of new SprintsDataset(dataset, DataFactory).sprints) {
      out.push({
        iri: sp.iri,
        title: sp.title ?? "(unnamed sprint)",
        startDate: sp.startDate,
        endDate: sp.endDate,
        state: sp.state(now),
        taskUrls: [...sp.tasks],
        committedPoints: sp.committedPoints,
      });
    }
    // planned → active → done, then by title for stability.
    const order = { active: 0, planned: 1, done: 2 } as const;
    return out.sort((a, b) => order[a.state] - order[b.state] || a.title.localeCompare(b.title));
  }

  private async mutateTracker(applyFn: (dataset: DatasetCore) => void): Promise<void> {
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) tracker.configure(DEFAULT_TITLE);
    applyFn(dataset);
    await this.put(this.trackerUrl, dataset, etag);
  }

  async createSprint(title: string): Promise<string> {
    const iri = `${this.trackerUrl}#sprint-${crypto.randomUUID()}`;
    await this.mutateTracker((dataset) => {
      const sp = new Sprint(iri, dataset, DataFactory);
      sp.markSprint();
      sp.title = title;
    });
    return iri;
  }

  async setSprintMembership(sprintIri: string, issueUrl: string, member: boolean): Promise<void> {
    await this.mutateTracker((dataset) => {
      const sp = new Sprint(sprintIri, dataset, DataFactory);
      if (member) {
        // an issue lives in at most one sprint — drop it from the others
        for (const other of new SprintsDataset(dataset, DataFactory).sprints) {
          if (other.iri !== sprintIri) other.tasks.delete(issueUrl);
        }
        sp.tasks.add(issueUrl);
      } else {
        sp.tasks.delete(issueUrl);
      }
    });
  }

  /** Start the sprint now, ending at `endDate` (default: two weeks out). */
  async startSprint(sprintIri: string, endDate?: Date): Promise<void> {
    await this.mutateTracker((dataset) => {
      const sp = new Sprint(sprintIri, dataset, DataFactory);
      sp.startDate = new Date();
      sp.endDate = endDate ?? new Date(Date.now() + 14 * 24 * 3600 * 1000);
    });
  }

  /**
   * Complete the sprint now. Unfinished issues (`releaseUrls`) are released back
   * to the backlog (Jira behaviour) so open work never hides inside a completed
   * sprint. The committed points are snapshotted onto the sprint first — after
   * the release the task set no longer reflects what the team committed to.
   */
  async completeSprint(sprintIri: string, releaseUrls: string[] = []): Promise<void> {
    // Snapshot and write against the SAME dataset/ETag: a concurrent membership
    // change between load and PUT then surfaces as a 412 instead of silently
    // pairing a stale commitment with newer tasks.
    const { dataset, etag, tracker, exists } = await this.loadTracker();
    if (!exists || !tracker.title) tracker.configure(DEFAULT_TITLE);
    const sp = new Sprint(sprintIri, dataset, DataFactory);
    // Sum the members' estimates before anything is released. Unreadable or
    // deleted members count 0 — the snapshot is reporting data, not a ledger.
    const estimates = await Promise.all(
      [...sp.tasks].map((url) => this.openIssue(url).then((o) => o.issue.estimate ?? 0).catch(() => 0)),
    );
    sp.committedPoints = estimates.reduce((sum, e) => sum + e, 0);
    sp.endDate = new Date();
    for (const url of releaseUrls) sp.tasks.delete(url);
    await this.put(this.trackerUrl, dataset, etag);
  }

  get attachmentsContainerUrl(): string {
    return new URL("attachments/", dirOf(this.trackerUrl)).toString();
  }

  /** Upload a file into the pod and link it from the issue (`wf:attachment`). */
  async uploadAttachment(
    issueUrl: string,
    file: { name: string; type: string; data: ArrayBuffer | Uint8Array },
  ): Promise<string> {
    const doFetch = this.fetchImpl ?? fetch;
    const safe = encodeURIComponent(file.name).replace(/[()'!*]/g, "_");
    const fileUrl = `${this.attachmentsContainerUrl}${crypto.randomUUID()}-${safe}`;
    const put = await doFetch(fileUrl, {
      method: "PUT",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file.data as BodyInit,
    });
    if (!put.ok && put.status !== 205) throw new WriteError(fileUrl, put.status);

    const { dataset, etag, issue } = await this.openIssue(issueUrl);
    issue.attachments.add(fileUrl);
    issue.modified = new Date();
    await this.put(issueUrl, dataset, etag);
    return fileUrl;
  }

  /** Unlink an attachment from the issue and delete the file (best-effort). */
  async removeAttachment(issueUrl: string, fileUrl: string): Promise<void> {
    const { dataset, etag, issue } = await this.openIssue(issueUrl);
    issue.attachments.delete(fileUrl);
    issue.modified = new Date();
    await this.put(issueUrl, dataset, etag);
    await (this.fetchImpl ?? fetch)(fileUrl, { method: "DELETE" }).catch(() => undefined);
  }

  async remove(url: string): Promise<void> {
    const doFetch = this.fetchImpl ?? fetch;
    const res = await doFetch(url, { method: "DELETE" });
    if (!res.ok && res.status !== 205 && res.status !== 404) throw new WriteError(url, res.status);
  }
}
