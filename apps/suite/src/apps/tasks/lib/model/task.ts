// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import {
  buildTask,
  parseTask,
  Task,
  type TaskData,
  type TaskPriority,
} from "@jeswr/solid-task-model/task";
import type { Tracker } from "@jeswr/solid-task-model/tracker";
import type { DatasetCore } from "@rdfjs/types";
import {
  aliases,
  DataFactory,
  type Node,
  NS,
  node,
  requireDate,
  requireHttp,
  requireTitle,
  SCHED,
  SCHEMA,
  Store,
} from "./rdf";
import {
  nextOccurrence,
  type RecurrenceRule,
  readRecurrence,
  validateRule,
  writeRecurrence,
} from "./recurrence";
import {
  type Reminder,
  readReminders,
  shiftReminders,
  validateReminders,
  writeReminders,
} from "./reminders";

export interface TaskDetails extends Omit<TaskData, "rank" | "priority"> {
  rank?: number | undefined;
  priority?: TaskPriority | undefined;
  allDay?: string | undefined;
  categoryTypes?: string[] | undefined;
  recurrence?: RecurrenceRule | undefined;
  reminders?: Reminder[] | undefined;
  attachments?: string[] | undefined;
  /** Durable identities of committed recurring completions; retained across later edits. */
  completionOperations?: string[] | undefined;
  /** Original calendar UID, retained for project-local re-import deduplication. */
  calendarUid?: string | undefined;
}
const DC11_TITLE = "http://purl.org/dc/elements/1.1/title";
/**
 * A lone literal title that the shared model's strict parse rejects: language-tagged
 * `dct:title`, or only the Dublin Core elements 1.1 `dc:title` that older clients write.
 * Tasks shows and edits such a task instead of hiding it (int6 pr502 F4). Absent, blank
 * or repeated titles stay unreadable.
 */
function lenientTitle(subject: Node): string | undefined {
  for (const predicate of [`${NS.DCT}title`, DC11_TITLE]) {
    const values = [...subject.nodes(predicate)];
    if (values.length === 0) continue;
    const [only] = values;
    return values.length === 1 && only?.termType === "Literal" && only.value.trim()
      ? only.value
      : undefined;
  }
  return undefined;
}
export class TaskItem extends Task {
  private get extra() {
    return node(this.id, this.dataset);
  }
  override get title(): string {
    // The generated type is required, but a non-conforming document reads as undefined.
    return super.title ?? (lenientTitle(this.extra) as string);
  }
  override set title(value: string) {
    super.title = value;
    // Clients that read the older `dc:title` must not keep showing the previous title.
    if (!this.isIssue && this.extra.nodes(DC11_TITLE).size) this.extra.setText(DC11_TITLE, value);
  }
  override get assignee(): string | undefined {
    return super.assignee;
  }
  override set assignee(value: string | undefined) {
    // The generated setter clears the current value before dropping a non-http(s) IRI, which
    // would turn an unsafe input into an unassignment. Reject it instead (sst-drnj).
    if (value !== undefined) requireHttp(value);
    super.assignee = value;
  }
  get calendarUid(): string | undefined {
    return this.extra.text(`${NS.DCT}identifier`);
  }
  set calendarUid(value: string | undefined) {
    this.extra.setText(`${NS.DCT}identifier`, value);
  }
  get allDay(): string | undefined {
    for (const predicate of aliases(`${SCHED}dueTime`))
      for (const value of this.extra.nodes(predicate)) {
        if (value.termType === "Literal" && value.datatype.value === `${NS.XSD}date`) {
          validateAllDay(value.value, this.dueDate);
          return value.value;
        }
      }
    return this.dueDay;
  }
  set allDay(value: string | undefined) {
    if (this.issueTracker && (value !== undefined || this.dueDay)) {
      this.dueDay = value;
      this.extra.clear(`${SCHED}dueTime`);
      return;
    }
    if (value !== undefined) this.dueDate = allDayDate(value);
    this.extra.setTyped(`${SCHED}dueTime`, value, `${NS.XSD}date`);
  }
  override get dueDate(): Date | undefined {
    return super.dueDate;
  }
  override set dueDate(value: Date | undefined) {
    super.dueDate = value;
    this.extra.clear(`${SCHED}dueTime`);
  }
  override get rank() {
    return this.extra.number(`${SCHEMA}position`);
  }
  override set rank(value: number | undefined) {
    this.extra.setNumber(`${SCHEMA}position`, value);
  }
  override get priority(): TaskPriority | undefined {
    if (this.issueTracker && super.priority) return super.priority;
    const value = this.extra.text(`${SCHEMA}priority`)?.toLowerCase().trim();
    return value === "high" || value === "medium" || value === "low" ? value : undefined;
  }
  override set priority(value: TaskPriority | undefined) {
    if (this.issueTracker) super.priority = value;
    else this.extra.setText(`${SCHEMA}priority`, value);
  }
  get recurrence() {
    return readRecurrence(this.extra);
  }
  set recurrence(value: RecurrenceRule | undefined) {
    writeRecurrence(this.extra, value);
  }
  get reminders() {
    return readReminders(this.extra);
  }
  set reminders(value: Reminder[]) {
    writeReminders(this.extra, value, this.dueDate);
  }
  get attachments(): string[] {
    const values = new Set<string>();
    for (const predicate of [...aliases(`${SCHEMA}associatedMedia`), `${NS.WF}attachment`])
      for (const value of this.extra.nodes(predicate)) {
        if (value.termType !== "NamedNode") continue;
        try {
          values.add(requireHttp(value.value));
        } catch {
          // Foreign or malformed stored links are never exposed as navigation targets.
        }
      }
    return [...values];
  }
  set attachments(value: readonly string[]) {
    const values = new Set(value.map(requireHttp));
    if (!this.issueTracker && !this.extra.nodes(`${NS.WF}attachment`).size) {
      this.extra.clear(`${SCHEMA}associatedMedia`);
      for (const iri of values) this.extra.iris(`${SCHEMA}associatedMedia`).add(iri);
      return;
    }
    const existing = this.attachments;
    for (const iri of existing) {
      if (values.has(iri)) continue;
      for (const predicate of [...aliases(`${SCHEMA}associatedMedia`), `${NS.WF}attachment`])
        this.extra.iris(predicate).delete(iri);
    }
    const predicate = this.issueTracker ? `${NS.WF}attachment` : `${SCHEMA}associatedMedia`;
    for (const iri of values) if (!existing.includes(iri)) this.extra.iris(predicate).add(iri);
  }
  get completionOperations(): Set<string> {
    return this.extra.iris(`${SCHED}completionOperation`);
  }
}
/** Local midnight paired with the date-only scheduling marker (§5.3). */
function allDayDate(value: string): Date {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    throw new TypeError("Invalid all-day due date.");
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day);
}
function validateAllDay(value: string, due: Date | undefined): void {
  allDayDate(value);
  if (!due) throw new TypeError("An all-day task requires a due date.");
  // The persisted instant has no originating time zone. Allow midnight in UTC-12…UTC+14
  // so reading in another zone cannot invalidate a legitimate date-only marker.
  const midnight = new Date(`${value}T00:00:00Z`).getTime();
  if (due.getTime() < midnight - 14 * 3600000 || due.getTime() > midnight + 12 * 3600000)
    throw new TypeError("All-day marker and due date disagree.");
}
export function validateTask(data: TaskDetails): void {
  requireTitle(data.title);
  for (const field of [data.created, data.modified, data.endedAt, data.dueDate])
    if (field) requireDate(field);
  for (const iri of [
    data.creator,
    data.assignee,
    data.project,
    data.parent,
    data.clonedFrom,
    data.duplicateOf,
    ...(data.categoryTypes ?? []),
    ...(data.blockedBy ?? []),
    ...(data.relatesTo ?? []),
    ...(data.completionOperations ?? []),
    ...(data.attachments ?? []),
  ])
    if (iri !== undefined) requireHttp(iri);
  if (data.rank !== undefined && !Number.isFinite(data.rank))
    throw new TypeError("Invalid position.");
  if (data.priority !== undefined && !["high", "medium", "low"].includes(data.priority))
    throw new TypeError("Invalid priority.");
  if (data.allDay !== undefined) {
    validateAllDay(data.allDay, data.dueDate);
  }
  if (data.recurrence) validateRule(data.recurrence);
  validateReminders(data.reminders ?? [], data.dueDate);
}
export function createTask(url: string, data: TaskDetails, tracker?: Tracker): Store {
  validateTask(data);
  const { rank, priority, ...base } = data;
  const dataset = tracker ? Task.buildIssue(url, tracker, base) : buildTask(url, base);
  const task = new TaskItem(tracker ? url : `${url}#it`, dataset, DataFactory);
  if (tracker) task.withTracker(tracker);
  // Historical imports may be closed without a known completion time.
  if (data.state === "closed") task.endedAt = data.endedAt;
  task.rank = rank;
  task.priority = priority;
  task.calendarUid = data.calendarUid;
  // The shared builder treats an empty description as absent; exchange preserves it.
  task.description = data.description;
  for (const type of data.categoryTypes ?? []) task.types.add(type);
  task.allDay = data.allDay;
  task.recurrence = data.recurrence;
  task.reminders = data.reminders ?? [];
  task.attachments = data.attachments ?? [];
  for (const operation of data.completionOperations ?? []) task.completionOperations.add(operation);
  return dataset;
}
/** Project shared fields through the existing model, then read app extensions. */
export function taskDetails(url: string, dataset: DatasetCore): TaskDetails | undefined {
  const data = parseTask(url, dataset) ?? parseWithLenientTitle(url, dataset);
  if (!data) return undefined;
  const task = new TaskItem(`${url}#it`, dataset, DataFactory);
  return {
    ...data,
    rank: task.rank,
    priority: task.priority,
    allDay: task.allDay,
    categoryTypes: [...task.types].filter(
      (type) => ![`${NS.WF}Task`, `${NS.WF}Open`, `${NS.WF}Closed`].includes(type),
    ),
    recurrence: task.recurrence,
    reminders: task.reminders,
    attachments: task.attachments,
    completionOperations: [...task.completionOperations],
    calendarUid: task.calendarUid,
  };
}
/**
 * Re-read a task whose only non-conformance is its title, from a scratch copy with the
 * title rewritten as a plain `dct:title`. The stored document is untouched; a copy or move
 * writes the plain title (the language tag or `dc:title` spelling is not carried).
 */
function parseWithLenientTitle(url: string, dataset: DatasetCore): TaskData | undefined {
  const title = lenientTitle(node(`${url}#it`, dataset));
  if (title === undefined) return undefined;
  const scratch = new Store([...dataset]);
  new TaskItem(`${url}#it`, scratch, DataFactory).title = title;
  return parseTask(url, scratch);
}
/** Pure §5.5 plan. The store/hook applies both conditional writes and retains its undo snapshot. */
export function planCompletion(
  data: TaskDetails,
  originalId: string,
  now: Date,
  completedCopies = 0,
  forever = false,
): { original: TaskDetails; copy?: TaskDetails } {
  requireDate(now);
  const close = (): { original: TaskDetails } => ({
    original: { ...data, state: "closed", endedAt: now, modified: now },
  });
  if (forever || data.state === "closed" || !data.recurrence) return close();
  if (!Number.isSafeInteger(completedCopies) || completedCopies < 0)
    throw new TypeError("Invalid completed-copy count.");
  const rule = data.recurrence;
  if (rule.count !== undefined && completedCopies + 1 >= rule.count) return close();
  const storedDue = data.dueDate ?? now;
  const due = data.allDay === undefined ? storedDue : allDayDate(data.allDay);
  // Count is measured through closed copies, rather than restarting count at each advanced due date.
  // Done late, it goes to the next time still to come, not to one that has passed as well: an
  // occurrence later today, or today's when it has no time, is still to be done.
  const passed =
    data.allDay === undefined
      ? now
      : new Date(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - 1);
  const after = passed > due ? passed : due;
  const next = nextOccurrence({ ...rule, count: undefined }, after, due, data.allDay !== undefined);
  if (!next) return close();
  const allDay =
    data.allDay === undefined
      ? undefined
      : `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
  const copy: TaskDetails = {
    ...data,
    state: "closed",
    endedAt: now,
    modified: now,
    clonedFrom: originalId,
    calendarUid: undefined,
    recurrence: undefined,
    reminders: [],
    completionOperations: [],
  };
  const original: TaskDetails = {
    ...data,
    dueDate: next,
    allDay,
    modified: now,
    reminders: shiftReminders(data.reminders ?? [], next.getTime() - storedDue.getTime()),
  };
  return { original, copy };
}
export function subtaskProgress(
  parentId: string,
  tasks: readonly TaskDetails[],
): { completed: number; total: number } {
  const children = tasks.filter((task) => task.parent === parentId);
  return {
    completed: children.filter((task) => task.state === "closed").length,
    total: children.length,
  };
}
/** Mean-neighbour ordering; caller renumbers its section when needsRenumber is true. */
export function positionBetween(
  before?: number,
  after?: number,
): { position: number; needsRenumber: boolean } {
  const position =
    before === undefined
      ? (after ?? 1) - 1
      : after === undefined
        ? before + 1
        : (before + after) / 2;
  return {
    position,
    needsRenumber: before !== undefined && after !== undefined && after - before < 1e-6,
  };
}
