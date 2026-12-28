// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (calendar documents and event fields on @jeswr/solid-scheduling)
// AUTHORED-BY Claude Fable 5.2
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { canonicalize, LEGACY_NAMESPACES, NS } from "@jeswr/suite-vocab";
import type { BlankNode, DatasetCore, Quad_Object, Term } from "@rdfjs/types";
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
import { DataFactory, type Store } from "n3";
import {
  buildCalendarDocument,
  buildCalendarEventFields,
  CalendarDocumentView,
  CalendarEventView,
  isCalendarDocument,
  isCalendarEvent,
  parseCalendarDocument,
} from "../suite-calendar.js";
import {
  type Calendar,
  type CalendarDate,
  type CalendarEvent,
  isMonthlyWeekday,
  type MonthlyWeekday,
  type RecurrenceRule,
  type Reminder,
  WEEKDAYS,
  type Weekday,
} from "./types.js";
import {
  httpIri,
  validateCalendar,
  validateEvent,
  validateReminder,
  validateRule,
  validateTimeZone,
} from "./validation.js";

export { NS } from "@jeswr/suite-vocab";
export const CALENDAR_CLASS = `${NS.SCHEDULING}Calendar`;
export const EVENT_CLASS = `${NS.SCHEDULING}CalendarEvent`;
const s = NS.SCHEMA,
  c = NS.SCHEDULING;
function aliases(predicate: string): string[] {
  return [
    ...new Set([
      predicate,
      ...Object.entries(LEGACY_NAMESPACES)
        .filter(([, base]) => predicate.startsWith(base))
        .map(([legacy, base]) => legacy + predicate.slice(base.length)),
    ]),
  ];
}
function wrapperIdentity(t: TermWrapper): TermWrapper {
  return t;
}
function wrapperTerm(t: TermWrapper): Term {
  return t as unknown as Term;
}
/** Shared typed accessor mechanics; aliases apply only to vocabulary, never resource IDs. */
export class ModelNode extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${NS.RDF}type`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  hasType(type: string): boolean {
    return [...this.types].some((t) => canonicalize(t) === type);
  }
  read<T>(p: string, map: (t: TermWrapper) => T): T | undefined {
    for (const predicate of aliases(p)) {
      const value = OptionalFrom.subjectPredicate(this, predicate, map);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  /**
   * First object with termType "Literal" over the predicate and its aliases. `LiteralAs.string`
   * does not check the term type, so an IRI or blank-node object must be skipped here rather
   * than read as text and written back as a string literal.
   */
  text(p: string): string | undefined {
    for (const predicate of aliases(p))
      for (const term of SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself))
        if (term.termType === "Literal") return term.value;
    return undefined;
  }
  clear(p: string): void {
    for (const predicate of aliases(p))
      SetFrom.subjectPredicate(this, predicate, wrapperIdentity, wrapperTerm).clear();
  }
  setText(p: string, v: string | undefined): void {
    this.clear(p);
    OptionalAs.object(this, p, v, LiteralFrom.string);
  }
  iri(p: string): string | undefined {
    return this.read(p, NamedNodeAs.string);
  }
  setIri(p: string, v: string | undefined): void {
    const iri = v === undefined ? undefined : httpIri(v);
    this.clear(p);
    OptionalAs.object(this, p, iri, NamedNodeFrom.string);
  }
  date(p: string): CalendarDate | undefined {
    return this.read(p, (t) => this.dateValue(t));
  }
  dateValue(t: TermWrapper): CalendarDate {
    const date = LiteralAs.date(t);
    return t.datatype.value === `${NS.XSD}date` ? t.value : date;
  }
  setDate(p: string, v: CalendarDate | undefined): void {
    this.clear(p);
    OptionalAs.object(this, p, v, (date, f) =>
      f.literal(
        typeof date === "string" ? date : date.toISOString(),
        f.namedNode(`${NS.XSD}${typeof date === "string" ? "date" : "dateTime"}`),
      ),
    );
  }
  number(p: string): number | undefined {
    return this.read(p, LiteralAs.number);
  }
  setNumber(p: string, v: number | undefined, positive = false): void {
    this.clear(p);
    OptionalAs.object(this, p, v, (n, f) =>
      f.literal(String(n), f.namedNode(`${NS.XSD}${positive ? "positiveInteger" : "integer"}`)),
    );
  }
  values<T>(p: string, map: (t: TermWrapper) => T): T[] {
    return aliases(p).flatMap((predicate) =>
      [...SetFrom.subjectPredicate(this, predicate, wrapperIdentity, wrapperTerm)].map(map),
    );
  }
  nodes(p: string): ModelNode[] {
    return this.values(p, (t) => new ModelNode(t as unknown as Term, this.dataset, this.factory));
  }
  link(p: string): ModelNode {
    const node = new ModelNode(this.factory.blankNode(), this.dataset, this.factory);
    SetFrom.subjectPredicate(this, p, wrapperIdentity, wrapperTerm).add(node);
    return node;
  }
}
/** The generated `CalendarDocument` view (`title`, `color`) from @jeswr/solid-scheduling. */
export class CalendarDoc extends CalendarDocumentView {}
/**
 * Event accessors. `timeZone`, `location`, `description`, `uid` and schema:name go through
 * the generated `CalendarEvent` view; dates, summary, calendar and the recurrence/reminder
 * nodes stay here because the generator cannot express them (see @jeswr/solid-scheduling).
 */
export class EventDoc extends ModelNode {
  /**
   * For field accessors only. Never call `mark()` or the generated serialisers on it: the
   * generated model lists `schema:Event` as an alias type and removes it, and the Suite writes
   * that type on purpose (Pod Manager's reader keys on it).
   */
  private get fields() {
    return new CalendarEventView(this.value, this.dataset, this.factory);
  }
  /**
   * The generated reader is strict: it returns `undefined` for a language-tagged, duplicated or
   * non-`xsd:string` value. The app rewrites whole documents on every edit, so a field dropped on
   * read would be erased from the pod. Fall back to the first Literal object's lexical value (IRI and blank-node objects are ignored), as the
   * hand-written model always did.
   */
  private tolerant(generated: string | undefined, predicate: string): string | undefined {
    return generated ?? this.text(predicate);
  }
  get timeZone() {
    return this.tolerant(this.fields.timeZone, `${c}timeZone`);
  }
  set timeZone(v: string | undefined) {
    this.fields.timeZone = v;
  }
  get name() {
    return this.tolerant(this.fields.name, `${s}name`) ?? this.text(`${c}summary`);
  }
  set name(v: string | undefined) {
    this.fields.name = v;
    this.setText(`${c}summary`, v);
  }
  get start() {
    return this.date(`${s}startDate`) ?? this.date(`${c}startTime`);
  }
  set start(v: CalendarDate | undefined) {
    this.setDate(`${s}startDate`, v);
    this.setDate(`${c}startTime`, v);
  }
  get end() {
    return this.date(`${s}endDate`) ?? this.date(`${c}endTime`);
  }
  set end(v: CalendarDate | undefined) {
    this.setDate(`${s}endDate`, v);
    this.setDate(`${c}endTime`, v);
  }
  get location() {
    return this.tolerant(this.fields.location, `${s}location`);
  }
  set location(v: string | undefined) {
    this.fields.location = v;
  }
  get description() {
    return this.tolerant(this.fields.description, `${s}description`);
  }
  set description(v: string | undefined) {
    this.fields.description = v;
  }
  get inCalendar() {
    return this.iri(`${c}inCalendar`);
  }
  set inCalendar(v: string | undefined) {
    this.setIri(`${c}inCalendar`, v);
  }
  get uid() {
    return this.tolerant(this.fields.uid, `${s}identifier`);
  }
  set uid(v: string | undefined) {
    this.fields.uid = v;
  }
}
/** The sector allows a weekday IRI or a text BYDAY such as "-1FR". */
function readDay(t: TermWrapper): Weekday | MonthlyWeekday {
  if (
    t.termType === "Literal" &&
    t.datatype.value === `${NS.XSD}string` &&
    isMonthlyWeekday(t.value)
  )
    return t.value;
  const iri = canonicalize(NamedNodeAs.string(t));
  const day = (Object.keys(WEEKDAYS) as Weekday[]).find((d) => `${s}${WEEKDAYS[d]}` === iri);
  if (!day) throw new TypeError("Invalid weekday IRI");
  return day;
}
export function writeRule(node: ModelNode, rule: RecurrenceRule): void {
  validateRule(rule);
  node.types.add(`${c}RecurrenceRule`);
  node.setText(`${c}frequency`, rule.frequency);
  node.setNumber(`${c}interval`, rule.interval, true);
  node.setNumber(`${c}count`, rule.count, true);
  node.setDate(`${c}until`, rule.until);
  const days = SetFrom.subjectPredicate(node, `${s}byDay`, readDay, (day, factory) =>
    isMonthlyWeekday(day)
      ? LiteralFrom.string(day, factory)
      : NamedNodeFrom.string(`${s}${WEEKDAYS[day]}`, factory),
  );
  node.clear(`${s}byDay`);
  for (const day of rule.byDay ?? []) days.add(day);
  for (const [p, values] of [
    ["byMonthDay", rule.byMonthDay],
    ["byMonth", rule.byMonth],
  ] as const) {
    const set = SetFrom.subjectPredicate(node, s + p, LiteralAs.number, LiteralFrom.integer);
    node.clear(s + p);
    for (const value of values ?? []) set.add(value);
  }
  const exceptions = SetFrom.subjectPredicate(
    node,
    `${s}exceptDate`,
    node.dateValue,
    (value: CalendarDate, f) =>
      f.literal(
        typeof value === "string" ? value : value.toISOString(),
        f.namedNode(`${NS.XSD}${typeof value === "string" ? "date" : "dateTime"}`),
      ),
  );
  node.clear(`${s}exceptDate`);
  for (const date of rule.exceptDate ?? []) exceptions.add(date);
}
export function readRule(node: ModelNode): RecurrenceRule {
  const rule: RecurrenceRule = {
    frequency: node.text(`${c}frequency`) as RecurrenceRule["frequency"],
    interval: node.number(`${c}interval`),
    count: node.number(`${c}count`),
    until: node.date(`${c}until`),
    byDay: node.values(`${s}byDay`, readDay),
    byMonthDay: node.values(`${s}byMonthDay`, LiteralAs.number).sort((a, b) => a - b),
    byMonth: node.values(`${s}byMonth`, LiteralAs.number).sort((a, b) => a - b),
    exceptDate: node.values(`${s}exceptDate`, (t) => node.dateValue(t)),
  };
  validateRule(rule);
  return rule;
}
export function writeReminder(node: ModelNode, reminder: Reminder): void {
  validateReminder(reminder);
  node.types.add(`${c}Reminder`);
  node.clear(`${c}triggerOffset`);
  OptionalAs.object(node, `${c}triggerOffset`, reminder.triggerOffset, (v, f) =>
    f.literal(v, f.namedNode(`${NS.XSD}duration`)),
  );
  node.setDate(`${c}triggerTime`, reminder.triggerTime);
}
export function readReminder(node: ModelNode): Reminder {
  const reminder = {
    triggerOffset: node.text(`${c}triggerOffset`),
    triggerTime: node.read(`${c}triggerTime`, LiteralAs.date),
  };
  validateReminder(reminder);
  return reminder;
}
/**
 * The resource URL in the one spelling the generated model accepts and a fetched document is
 * parsed under (`URL.href`). `httpIri` alone keeps valid IRIs the URL parser respells (a
 * non-ASCII path, an uppercase host, a default port), which readers then reported as "not a
 * calendar" and writers refused.
 */
function resource(url: string): string {
  return new URL(httpIri(url)).href;
}
function subject(url: string): string {
  return `${resource(url)}#it`;
}
export function buildCalendar(url: string, data: Calendar): Store {
  validateCalendar(data);
  return buildCalendarDocument(resource(url), { title: data.title, color: data.color });
}
export function parseCalendar(url: string, dataset: DatasetCore): Calendar | undefined {
  const target = resource(url);
  const node = new ModelNode(subject(url), dataset, DataFactory);
  // The generated type check does not know the legacy w3id `Calendar` class the hand-written
  // reader accepted through `canonicalize`, so that class is accepted here.
  if (!isCalendarDocument(target, dataset) && !node.hasType(CALENDAR_CLASS)) return undefined;
  const doc = parseCalendarDocument(target, dataset);
  // The generated parse rejects the whole document for a tagged or duplicated title; read the
  // first literal as the hand-written model did.
  const data = {
    title: doc?.title ?? node.text(`${NS.DCT}title`) ?? "",
    color: doc?.color ?? node.text(`${s}color`),
  };
  validateCalendar(data);
  return data;
}
/**
 * Event predicates whose IRI or blank-node objects (a `schema:Place`, a map link) the app cannot
 * show or edit as text. The app rewrites whole documents, so an update keeps them (sst-j7vy).
 */
const RETAINED = [`${s}location`].flatMap(aliases);
/**
 * Copy the retained non-literal objects of `from` in `previous` onto `to`, with blank-node
 * closures under fresh labels.
 */
function retainObjects(store: Store, previous: DatasetCore, from: string, to: string): void {
  const fresh = new Map<string, BlankNode>();
  const copy = (term: Quad_Object): Quad_Object => {
    if (term.termType !== "BlankNode") return term;
    let node = fresh.get(term.value);
    if (!node) {
      node = DataFactory.blankNode();
      fresh.set(term.value, node);
      for (const q of previous.match(term, null, null, DataFactory.defaultGraph()))
        store.addQuad(node, q.predicate, copy(q.object));
    }
    return node;
  };
  const target = DataFactory.namedNode(to);
  for (const predicate of RETAINED)
    for (const q of previous.match(
      DataFactory.namedNode(from),
      DataFactory.namedNode(predicate),
      null,
      DataFactory.defaultGraph(),
    ))
      if (q.object.termType === "NamedNode" || q.object.termType === "BlankNode")
        store.addQuad(target, q.predicate, copy(q.object));
}
/**
 * Build an event document. Pass the stored document as `previous` when updating, so objects the
 * model cannot represent (see `RETAINED`) survive the rewrite. A new document split off a series
 * passes the series document as `previous` and its URL as `previousUrl` to copy them across.
 */
export function buildEvent(
  url: string,
  data: CalendarEvent,
  previous?: DatasetCore,
  previousUrl = url,
): Store {
  validateEvent(data);
  const target = resource(url);
  const store = buildCalendarEventFields(target, {
    name: data.name,
    timeZone: data.timeZone,
    location: data.location,
    description: data.description,
    uid: data.uid,
  });
  const doc = new EventDoc(subject(url), store, DataFactory);
  doc.setText(`${c}summary`, data.name);
  doc.start = data.start;
  doc.end = data.end;
  doc.inCalendar = data.inCalendar;
  if (data.recurrence) writeRule(doc.link(`${c}recurrence`), data.recurrence);
  for (const reminder of data.reminders ?? []) writeReminder(doc.link(`${c}hasReminder`), reminder);
  if (previous) retainObjects(store, previous, subject(previousUrl), subject(url));
  return store;
}
export function parseEvent(url: string, dataset: DatasetCore): CalendarEvent | undefined {
  return isCalendarEvent(resource(url), dataset) ? readEvent(subject(url), dataset) : undefined;
}
/** Imports put the zone on the repeat rule; a name that isn't an IANA zone is left out. */
function ruleZone(rule: ModelNode): string | undefined {
  const zone = rule.text(`${s}scheduleTimezone`);
  try {
    if (zone) validateTimeZone(zone);
    return zone || undefined;
  } catch {
    return undefined;
  }
}
/** One event of a document that holds several, such as an import. The caller knows its type. */
export function readEvent(id: string, dataset: DatasetCore): CalendarEvent | undefined {
  const doc = new EventDoc(id, dataset, DataFactory);
  const start = doc.start;
  if (start === undefined) return undefined;
  const rule = doc.nodes(`${c}recurrence`)[0];
  const data: CalendarEvent = {
    name: doc.name ?? "",
    start,
    end: doc.end,
    timeZone: doc.timeZone ?? (rule && ruleZone(rule)),
    location: doc.location,
    description: doc.description,
    inCalendar: doc.inCalendar,
    uid: doc.uid,
    recurrence: rule && readRule(rule),
    reminders: doc.nodes(`${c}hasReminder`).map(readReminder),
  };
  validateEvent(data);
  return data;
}
export function serializeDataset(dataset: DatasetCore): Promise<string> {
  return serialize([...dataset], {
    prefixes: { schema: s, sched: c, xsd: NS.XSD, dct: NS.DCT, solid: NS.SOLID },
  });
}
export function deserializeDataset(text: string, url: string): Promise<DatasetCore> {
  return parseRdf(text, "text/turtle", { baseIRI: url });
}
