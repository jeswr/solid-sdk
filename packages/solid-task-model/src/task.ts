// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
/** Public Task API over the SHACL-generated core; only cross-field policy lives here. */
import { isSafeAbsoluteIri, tryRead } from "@jeswr/model-runtime";
import { serialize } from "@jeswr/rdf-serialize";
import type { DatasetCore } from "@rdfjs/types";
import {
  LiteralFrom,
  OptionalAs,
  SetFrom,
  TermAs,
  TermFrom,
  type TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { entities, type TaskWrapper } from "./generated/model.js";
import { httpIriOrUndefined, isHttpIri } from "./iri.js";
import {
  dependentParent,
  dependents,
  editIssueText,
  issueDueDate,
  issueDueDay,
  issueText,
} from "./issue-policy.js";
import { priorityChoices } from "./issue-workflow.js";
import {
  hasStoredValue,
  httpObjects,
  malformedDate,
  normalizePriority,
  orderTaskStore,
  scalarDates,
  scalarIris,
  storedHttpIri,
  unparseableHttpIri,
} from "./task-policy.js";
import type { TaskData, TaskPriority, TaskState } from "./task-types.js";
import type { Tracker, WorkflowDef } from "./tracker.js";
import { dc, dct, PREFIXES, rdf, WF_CLOSED, WF_OPEN, wf, xsd } from "./vocab.js";

export { isHttpIri } from "./iri.js";
export { isAssignedTo, PRIORITIES, sortTasks } from "./task-policy.js";
export type { TaskData, TaskPriority, TaskState } from "./task-types.js";

const task = entities.Task;

// Preserve explicit undefined setters under exactOptionalPropertyTypes and mark(): this.
// The second description predicate is an internal generated accessor, not public API.
type Clearable = Exclude<keyof TaskData, "state" | "blockedBy" | "relatesTo">;
type ClearableFields = { [Key in Clearable]: TaskWrapper[Key] };
interface PublicWrapper
  extends TermWrapper,
    Omit<TaskWrapper, Clearable | "mark" | "descriptionDct">,
    ClearableFields {
  mark(): this;
}
const Wrapper = task.Wrapper as new (
  ...args: ConstructorParameters<typeof task.Wrapper>
) => PublicWrapper;
const view = (doc: TermWrapper) => new task.Wrapper(doc.value, doc.dataset, doc.factory);
class RestoredTask extends Wrapper {}
const titles = [dc("title"), dct("title")];
const descriptions = [wf("description"), dct("description")];

/** Generated typed accessors plus the public lifecycle and dual-description policies. */
export class Task extends RestoredTask {
  private workflow?: WorkflowDef;
  private config?: Tracker;
  private levels?: Map<string, TaskPriority>;

  get issueTracker(): Tracker | undefined {
    return this.config;
  }

  /** Use the linked tracker's state classes without copying its graph into the issue. */
  withTracker(tracker: Tracker): this {
    if (this.project !== tracker.id) throw new TypeError("This task belongs to another tracker.");
    this.config = tracker;
    this.workflow = tracker.workflow;
    this.levels = priorityChoices(tracker);
    return this;
  }

  private get currentStatus() {
    return this.workflow?.statuses.find(({ iri }) => iri && this.types.has(iri));
  }
  get status(): string | undefined {
    return this.currentStatus?.slug;
  }
  set status(value: string) {
    const current = this.currentStatus;
    if (current?.slug === value) return;
    const next = this.workflow?.statuses.find(({ slug }) => slug === value);
    if (!next?.iri || (current && !this.workflow?.transitions[current.slug]?.includes(value)))
      throw new TypeError("This transition is not allowed.");
    if (current?.iri) this.types.delete(current.iri);
    this.types.add(next.iri);
    this.stamp(next.terminal ? "closed" : "open");
  }

  /** Only exact wf:tracker links identify members. Never treat a message as a task. */
  static issueSubjects(dataset: DatasetCore, tracker: string): string[] {
    const { namedNode } = DataFactory;
    const ids = new Set<string>();
    for (const { subject } of dataset.match(
      null,
      namedNode(scalarIris.project),
      namedNode(tracker),
    )) {
      if (subject.termType === "NamedNode" && isHttpIri(subject.value)) ids.add(subject.value);
    }
    return [...ids];
  }

  /** Fresh statements for one issue. Merge them into the state document under its own ETag. */
  static buildIssue(id: string, tracker: Tracker, data: TaskData): Store {
    const url = tracker.stateDocument;
    if (!url || !id.startsWith(`${url}#`) || !new URL(id).hash || !tracker.isTracker)
      throw new TypeError("Invalid issue address.");
    const dataset = new Store();
    const issue = new Task(id, dataset, DataFactory);
    // Reuse the generated guards, changing only the subject, title predicate and state class.
    const built = buildTask(url, {
      ...data,
      project: tracker.id,
      created: data.created ?? new Date(),
    });
    for (const { predicate, object } of built) {
      if (predicate.value === rdf("type")) continue;
      const property = predicate.value === dct("title") ? dc("title") : predicate.value;
      SetFrom.subjectPredicate(issue, property, TermAs.term, TermFrom.itself).add(object);
    }
    if (!issue.title?.trim() || !issue.created)
      throw new TypeError("A title and date are required.");
    issue.types.add(tracker.initialState ?? WF_OPEN);
    issue.withTracker(tracker);
    if (issue.state !== data.state) issue.state = data.state;
    const parent = issue.parent;
    if (parent) issue.parent = parent;
    if (data.priority) issue.priority = data.priority;
    return dataset;
  }

  get isIssue(): boolean {
    return (
      httpObjects(this, scalarIris.project).length > 0 &&
      (hasStoredValue(this, rdf("type")) || hasStoredValue(this, dc("title")))
    );
  }

  get isTask(): boolean {
    return this.isInstance || this.isIssue;
  }

  override get title(): string | undefined {
    return this.isIssue ? (issueText(this, ...titles) ?? super.title) : super.title;
  }
  override set title(value: string | undefined) {
    if (this.isIssue && issueText(this, ...titles) !== undefined)
      editIssueText(this, titles, value);
    else super.title = value;
  }

  override get creator(): string | undefined {
    return super.creator ?? (this.isIssue ? httpObjects(this, dc("creator"))[0] : undefined);
  }
  override set creator(value: string | undefined) {
    super.creator = value;
  }

  get dueDay(): string | undefined {
    return this.isIssue ? issueDueDay(this) : undefined;
  }
  set dueDay(value: string | undefined) {
    if (value !== undefined) {
      const day = new Date(`${value}T00:00:00Z`);
      if (
        !/^\d{4}-\d\d-\d\d$/.test(value) ||
        !Number.isFinite(day.getTime()) ||
        !day.toISOString().startsWith(value)
      )
        throw new TypeError("Invalid due date.");
    }
    OptionalAs.object(
      this,
      scalarDates.dueDate,
      value === undefined ? undefined : ([xsd("date"), value] as [string, string]),
      LiteralFrom.datatypeTuple,
    );
  }
  override get dueDate(): Date | undefined {
    return super.dueDate ?? (this.isIssue ? issueDueDate(this) : undefined);
  }
  override set dueDate(value: Date | undefined) {
    super.dueDate = value;
  }

  override get parent(): string | undefined {
    return super.parent ?? (this.isIssue ? dependentParent(this) : undefined);
  }
  override set parent(value: string | undefined) {
    if (this.isIssue) {
      const old = this.parent;
      if (old && old !== value) dependents(this, old).delete(this.id);
      if (isHttpIri(value) && value.split("#")[0] === this.id.split("#")[0])
        dependents(this, value).add(this.id);
    }
    super.parent = value;
  }

  // Both producers must find the body. Generated read aliases cannot dual-write it.
  override get description(): string | undefined {
    if (this.isIssue) return issueText(this, ...descriptions);
    return super.description ?? view(this).descriptionDct;
  }
  override set description(value: string | undefined) {
    if (this.isIssue) editIssueText(this, descriptions, value, true);
    else {
      super.description = value;
      view(this).descriptionDct = value;
    }
  }

  override get priority(): TaskPriority | undefined {
    if (this.levels) for (const [iri, level] of this.levels) if (this.types.has(iri)) return level;
    return normalizePriority(super.priority);
  }
  override set priority(value: TaskPriority | undefined) {
    super.priority = value;
    if (this.levels)
      for (const [iri, level] of this.levels) {
        if (level === value) this.types.add(iri);
        else this.types.delete(iri);
      }
  }

  // SHACL cannot express type-set exclusivity or the close/reopen timestamp side effect.
  get state(): TaskState {
    const status = this.currentStatus;
    if (status) return status.terminal ? "closed" : "open";
    return this.types.has(WF_CLOSED) ? "closed" : "open";
  }
  set state(value: TaskState) {
    const current = this.currentStatus;
    if (current) {
      if (this.state === value) return;
      const next = this.workflow?.statuses.find(
        ({ slug, terminal }) =>
          terminal === (value === "closed") &&
          this.workflow?.transitions[current.slug]?.includes(slug),
      );
      if (!next) throw new TypeError("This transition is not allowed.");
      this.status = next.slug;
      return;
    }
    this.mark();
    this.types.add(value === "closed" ? WF_CLOSED : WF_OPEN);
    this.types.delete(value === "closed" ? WF_OPEN : WF_CLOSED);
    this.stamp(value);
  }
  private stamp(value: TaskState) {
    // Stamp only when nothing is stored. A completion time this model cannot read (an
    // `xsd:date` written by another client, a malformed literal) is kept, not replaced.
    if (value === "closed") {
      if (!hasStoredValue(this, scalarDates.endedAt)) this.endedAt = new Date();
    } else this.endedAt = undefined;
  }
  get isOpen(): boolean {
    return this.state === "open";
  }
}

// Direct accessors keep the original wrapper's observable reads where the generated guard
// would silently drop a value consumers rely on detecting: an ill-typed xsd:dateTime reads
// as an Invalid Date, and an unparseable but lexically safe http(s) IRI keeps its spelling.
// A scalar IRI the generated guard did read is returned in its stored spelling (`exact`).
// Writes stay the generated guarded setters; parseTask keeps its own stricter policy.
function restoreRead(
  name: string,
  fallback: (doc: TermWrapper) => unknown,
  exact: (doc: TermWrapper, read: unknown) => unknown = (_doc, read) => read,
): void {
  const generated = Object.getOwnPropertyDescriptor(task.Wrapper.prototype, name);
  const { get, set } = generated ?? {};
  if (!get || !set) throw new TypeError(`missing generated Task accessor: ${name}`);
  Object.defineProperty(RestoredTask.prototype, name, {
    get(this: Task) {
      const read: unknown = get.call(this);
      return read === undefined ? fallback(this) : exact(this, read);
    },
    set,
    enumerable: false,
    configurable: true,
  });
}
for (const [name, predicate] of Object.entries(scalarIris)) {
  restoreRead(
    name,
    (doc) => unparseableHttpIri(doc, predicate),
    (doc, read) => storedHttpIri(doc, predicate, read as string),
  );
}
for (const [name, predicate] of Object.entries(scalarDates)) {
  restoreRead(name, (doc) => malformedDate(doc, predicate));
}

export function taskSubject(resourceUrl: string): string {
  return task.subject(resourceUrl);
}

/** Pass an issue's full IRI for a shared state document. A bare URL still selects #it. */
export function parseTask(
  resourceUrl: string,
  dataset: DatasetCore,
  tracker?: Tracker,
): TaskData | undefined {
  const explicit = resourceUrl.includes("#");
  const doc = tryRead(
    () => new Task(explicit ? resourceUrl : taskSubject(resourceUrl), dataset, DataFactory),
  );
  if (!doc) return undefined;
  if (tracker && !tryRead(() => doc.withTracker(tracker))) return undefined;
  const issue = doc.isIssue;
  const core = explicit ? undefined : tryRead(() => task.parse(resourceUrl, dataset));
  const title = issue ? tryRead(() => doc.title) : core?.title;
  if (title === undefined) return undefined;
  const fieldsView = core ?? view(doc);
  const data: TaskData = { title, state: tryRead(() => doc.state) ?? "open" };
  const fields = {
    description: issue ? doc.description : (fieldsView.description ?? fieldsView.descriptionDct),
    created: fieldsView.created,
    modified: fieldsView.modified,
    endedAt: fieldsView.endedAt,
    creator:
      httpObjects(doc, scalarIris.creator)[0] ??
      (issue ? httpObjects(doc, dc("creator"))[0] : undefined),
    assignee: httpObjects(doc, scalarIris.assignee)[0],
    project: httpObjects(doc, scalarIris.project)[0],
    dueDate: fieldsView.dueDate ?? (issue ? issueDueDate(doc) : undefined),
    priority: tracker ? doc.priority : normalizePriority(fieldsView.priority),
    rank: Number.isFinite(fieldsView.rank) ? fieldsView.rank : undefined,
    parent:
      httpObjects(doc, scalarIris.parent)[0] ??
      (issue ? tryRead(() => dependentParent(doc)) : undefined),
    duplicateOf: httpObjects(doc, scalarIris.duplicateOf)[0],
    clonedFrom: httpObjects(doc, scalarIris.clonedFrom)[0],
  };
  Object.assign(
    data,
    Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
  );
  const blockedBy = httpObjects(doc, dct("requires"));
  const relatesTo = httpObjects(doc, dct("relation"));
  if (blockedBy.length > 0) data.blockedBy = blockedBy;
  if (relatesTo.length > 0) data.relatesTo = relatesTo;
  return data;
}

export function buildTask(resourceUrl: string, data: TaskData): Store {
  const input = {
    ...data,
    descriptionDct: data.description,
    endedAt: data.state === "closed" ? data.endedAt : undefined,
    blockedBy: data.blockedBy?.filter(isHttpIri),
    relatesTo: data.relatesTo?.filter(isHttpIri),
  };
  for (const key of Object.keys(scalarIris) as (keyof typeof scalarIris)[]) {
    input[key] = httpIriOrUndefined(data[key]);
  }
  const store = task.build(resourceUrl, input);
  new Task(taskSubject(resourceUrl), store, DataFactory).state = data.state;
  return orderTaskStore(store);
}

/** Keep the generic Store serializer shared by tracker/contacts and its exact bytes. */
export function storeToTurtle(store: Store): Promise<string> {
  return serialize([...store], {
    format: "text/turtle",
    prefixes: { ...PREFIXES },
    emptyAsEmptyString: false,
  });
}
export async function serializeTask(resourceUrl: string, data: TaskData): Promise<string> {
  return storeToTurtle(buildTask(resourceUrl, data));
}
export async function parseTaskTtl(
  url: string,
  body: string,
  contentType: string | null = "text/turtle",
): Promise<TaskData | undefined> {
  if (!isSafeAbsoluteIri(url)) return undefined;
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  return parseTask(url, await parseRdf(body, contentType ?? "text/turtle", { baseIRI: url }));
}
