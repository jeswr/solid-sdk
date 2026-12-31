// AUTHORED-BY Claude Opus 5.6
/**
 * The phone numbers and email addresses of a contact: what type each one has, how a phone
 * number is written as a `tel:` address, and how an edit reaches the RDF without disturbing what
 * other apps put there. Browser-safe.
 *
 * A value is stored on a node of its own, `[ a vcard:Work ; vcard:value <tel:…> ]`. SolidOS'
 * contacts form and the suite use blank nodes; SolidOS' profile editor, the Solid data modules
 * and the Google Contacts connector use named ones (`<#id1766…>`). Some apps write
 * `vcard:hasValue`, the vCard ontology's own property, and some link the address directly. All of
 * these are read.
 */
import { safeIri } from "@jeswr/rdf-serialize";
import type { BlankNode, NamedNode, Quad, Term } from "@rdfjs/types";
import {
  BlankNodeFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import {
  RDF_TYPE,
  VCARD,
  VCARD_CELL,
  VCARD_HAS_VALUE,
  VCARD_HOME,
  VCARD_VALUE,
  VCARD_WORK,
  vcard,
} from "./vocab.js";

// --- Types ---

/** The one type a form shows for a phone number or email address. */
export type ContactPointKind = "mobile" | "home" | "work" | "other";

/** The names used for the types of the vCard ontology that are in use. */
const TYPE_IRIS = {
  mobile: VCARD_CELL,
  home: VCARD_HOME,
  work: VCARD_WORK,
  voice: vcard("Voice"),
  fax: vcard("Fax"),
  pager: vcard("Pager"),
  text: vcard("Text"),
  video: vcard("Video"),
  textphone: vcard("TextPhone"),
} as const;

/** A type by its short name, or by its full IRI when it has no short name here. */
export type ContactPointType = keyof typeof TYPE_IRIS | (string & Record<never, never>);

/**
 * The types of phone numbers or email addresses, by address (`tel:…` or `mailto:…`). An address
 * can have several (`["work", "fax"]`). An empty list says that it has none, which is "other".
 */
export type ContactPointTypes = Record<string, ContactPointType[]>;

const TYPE_NAMES = new Map<string, ContactPointType>(
  Object.entries(TYPE_IRIS).map(([name, iri]) => [iri, name]),
);
const KINDS = ["mobile", "home", "work"] as const;
/** Not in the vCard ontology, but some apps write it for "other". */
const OTHER = vcard("Other");

/** The type to show: the first of mobile, home and work that it has, otherwise "other". */
export function contactPointKind(types: readonly ContactPointType[] | undefined): ContactPointKind {
  return KINDS.find((kind) => types?.includes(kind)) ?? "other";
}

/** The types after a person chooses another kind. Types that say something else, as fax, stay. */
export function withContactPointKind(
  types: readonly ContactPointType[] | undefined,
  kind: ContactPointKind,
): ContactPointType[] {
  if (contactPointKind(types) === kind) return [...(types ?? [])];
  const others = (types ?? []).filter(
    (type) => type !== OTHER && !(KINDS as readonly string[]).includes(type),
  );
  return kind === "other" ? others : [kind, ...others];
}

/** The types as they are read: short names where there are any, each once, without unusable text. */
function normalTypes(types: readonly ContactPointType[]): ContactPointType[] {
  const iris = new Set(types.map(typeIri).filter((iri) => iri !== undefined));
  return [...iris].map((iri) => TYPE_NAMES.get(iri) ?? iri);
}

/** The IRI of a type, or `undefined` for text that is neither a known name nor a safe IRI. */
function typeIri(type: ContactPointType): string | undefined {
  if (Object.hasOwn(TYPE_IRIS, type)) return TYPE_IRIS[type as keyof typeof TYPE_IRIS];
  return safeIri(type) === type ? type : undefined;
}

// --- Phone numbers (RFC 3966) ---

/** What a `tel:` address says. */
export interface PhoneParts {
  /** The number without separators: `+442079460018`, or as dialled locally: `999`, `*100#`. */
  number: string;
  /** The extension's digits (`;ext=`). */
  extension?: string;
  /** Where a local number is valid (`;phone-context=`): `+44`, or a domain name. */
  context?: string;
}

const SEPARATORS = /[\s\u00a0\u2010-\u2015().\-/]/g;
/** Marks of writing direction and width that phones put around a copied number. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** "ext. 12", "extension 12", "x12", and the pause characters that phones store before one. */
const EXTENSION = /^(.*?\d[\s).]*)(?:;ext=|,+|;+|ext(?:ension|n)?\.?:?|x)\s*(\d+)$/i;
/** Longer text isn't a phone number, and isn't worth searching. */
const MAX_WRITTEN = 100;
const GLOBAL = /^\+\d+$/;
const LOCAL = /^[\d*#]*\d[\d*#]*$/;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Read a `tel:` address, or `undefined` if it doesn't hold a phone number. */
export function phoneParts(iri: string): PhoneParts | undefined {
  if (!/^tel:/i.test(iri)) return undefined;
  const [subscriber = "", ...parameters] = iri.slice(4).split(";");
  const number = decode(subscriber).replace(SEPARATORS, "");
  if (!GLOBAL.test(number) && !LOCAL.test(number)) return undefined;
  const parts: PhoneParts = { number };
  for (const parameter of parameters) {
    const at = parameter.indexOf("=");
    const name = parameter.slice(0, at).toLowerCase();
    const value = decode(parameter.slice(at + 1));
    const digits = value.replace(SEPARATORS, "");
    if (at > 0 && name === "ext" && /^\d+$/.test(digits)) parts.extension = digits;
    if (at > 0 && name === "phone-context" && value) parts.context = value;
  }
  return parts;
}

/**
 * The `tel:` address of a phone number as people write it, or `undefined` if it isn't one:
 * `+44 (0)20 7946 0018 ext. 12` is `tel:+442079460018;ext=12`, and `999` is `tel:999`. A `tel:`
 * address keeps its parameters.
 *
 * RFC 3966 asks for a `;phone-context=` on a number without a country code. Nothing here knows the
 * country, so none is made up: other Solid apps write such numbers without it too.
 */
export function phoneIri(text: string): string | undefined {
  const trimmed = text.replace(INVISIBLE, "").trim();
  if (/^tel:/i.test(trimmed)) {
    const parts = phoneParts(trimmed);
    if (!parts) return undefined;
    const parameters = trimmed
      .slice(4)
      .split(";")
      .slice(1)
      .filter((parameter) => parts.extension === undefined || !/^ext=/i.test(parameter))
      .filter((parameter) => /^[a-z\d-]+(?:=[^\s;#<>"{}|\\^`]+)?$/i.test(parameter));
    return telIri(parts.number, parts.extension, parameters);
  }
  if (trimmed.length > MAX_WRITTEN) return undefined;
  const [, before, extension] = EXTENSION.exec(trimmed) ?? [];
  const written = (before || trimmed).replace(/^(\+[\d\s]*)\(0\)/, "$1").replace(SEPARATORS, "");
  if (!GLOBAL.test(written) && !LOCAL.test(written)) return undefined;
  return telIri(written, before ? extension : undefined, []);
}

function telIri(number: string, extension: string | undefined, parameters: readonly string[]) {
  // "#" would start a fragment.
  return [
    `tel:${number.replaceAll("#", "%23")}`,
    ...(extension === undefined ? [] : [`ext=${extension}`]),
    ...parameters,
  ].join(";");
}

/** Separators and letter case make no difference to a phone number (RFC 3966 section 5). */
export function phoneKey(iri: string): string {
  const [subscriber = "", ...parameters] = decode(iri).toLowerCase().split(";");
  return [subscriber, ...parameters.sort()].join(";").replace(SEPARATORS, "");
}

// --- Reading and editing the nodes ---

/** One link from a contact to a phone number, email address or website, as it is stored. */
export interface Point {
  edge: Quad;
  /** The node that holds the value; absent when the contact links the address itself. */
  node?: BlankNode | NamedNode;
  /** The statements with a readable value: the link itself when it is direct. */
  values: Quad[];
}

/** The statements that give a node its value, whether readable or not. */
export function valueQuads(contact: TermWrapper, node: Term): Quad[] {
  return [VCARD_VALUE, VCARD_HAS_VALUE].flatMap((predicate) => [
    ...contact.dataset.match(node, contact.factory.namedNode(predicate)),
  ]);
}

/** Every link of the contact with one of the predicates, with the values that `accept` allows. */
export function readPoints(
  contact: TermWrapper,
  predicates: readonly string[],
  accept: (value: string) => boolean,
): Point[] {
  const readable = ({ object }: Quad) => object.termType === "NamedNode" && accept(object.value);
  return predicates
    .flatMap((predicate) => [
      ...contact.dataset.match(contact as unknown as Term, contact.factory.namedNode(predicate)),
    ])
    .map((edge): Point => {
      const { object } = edge;
      if (object.termType !== "BlankNode" && object.termType !== "NamedNode")
        return { edge, values: [] };
      const values = valueQuads(contact, object);
      return object.termType === "BlankNode" || values.length
        ? { edge, node: object, values: values.filter(readable) }
        : { edge, values: [edge].filter(readable) };
    });
}

/** The types of a node, by short name where there is one. */
export function readTypes(contact: TermWrapper, node: Term): ContactPointType[] {
  const types = new Set<ContactPointType>();
  for (const { object } of contact.dataset.match(node, contact.factory.namedNode(RDF_TYPE)))
    if (object.termType === "NamedNode") types.add(TYPE_NAMES.get(object.value) ?? object.value);
  return [...types];
}

/** The types of each value. A directly linked address that has none is left out. */
export function readPointTypes(
  contact: TermWrapper,
  predicate: string,
  accept: (value: string) => boolean,
): ContactPointTypes {
  const found: ContactPointTypes = {};
  for (const { edge, node, values } of readPoints(contact, [predicate], accept)) {
    const types = readTypes(contact, edge.object);
    if (!node && !types.length) continue;
    for (const { object } of values)
      found[object.value] = [...new Set([...(found[object.value] ?? []), ...types])];
  }
  return found;
}

/** Remove a link, and the node it led to unless something else still points at that node. */
export function detachPoint(contact: TermWrapper, { edge, node }: Point): void {
  contact.dataset.delete(edge);
  if (node) removeNode(contact, node);
}

/**
 * Remove what is said about a node that nothing points at any more, and then the blank nodes that
 * only it pointed at. The contact itself stays.
 */
export function removeNode(contact: TermWrapper, node: BlankNode | NamedNode): void {
  const { dataset } = contact;
  const pending: Term[] = [node];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.equals(contact as unknown as Term) || dataset.match(null, null, next).size) continue;
    for (const quad of [...dataset.match(next)]) {
      dataset.delete(quad);
      if (quad.object.termType === "BlankNode") pending.push(quad.object);
    }
  }
}

/**
 * Whether changing the node would change something else: it is another subject's, or the value of
 * another vCard property. Another app's own mark on the contact, as `ex:preferredPhone <#tel-1>`,
 * is about this same value and should follow it.
 */
export function isShared(contact: TermWrapper, { edge, node }: Point): boolean {
  if (!node) return false;
  return [...contact.dataset.match(null, null, node)].some(
    (quad) =>
      !quad.equals(edge) &&
      (!quad.subject.equals(contact as unknown as Term) || quad.predicate.value.startsWith(VCARD)),
  );
}

function typeSet(node: TermWrapper): Set<string> {
  return SetFrom.subjectPredicate(node, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
}

/**
 * A blank node that the dataset doesn't have. A dataset parsed by another copy of n3 can hold the
 * label that this factory is about to hand out, which would merge two nodes.
 */
export function newBlankNode({ dataset, factory }: TermWrapper): BlankNode {
  for (;;) {
    // SolidOS uses the label verbatim as a SPARQL variable when editing a field.
    // N3's default "n3-0" would be parsed as a subtraction.
    const label = factory.blankNode().value.replace(/\W/g, "_");
    const node = factory.blankNode(label);
    if (!dataset.match(node).size && !dataset.match(null, null, node).size) return node;
  }
}

/** Link the contact to a node through the vetted mapper. */
export function linkNode(contact: TermWrapper, predicate: string, node: BlankNode): void {
  SetFrom.subjectPredicate(contact, predicate, (term) => term.value, BlankNodeFrom.string).add(
    node.value,
  );
}

/** Add a value on a new blank node of the given types. Without a value, only the types. */
export function addPoint(
  contact: TermWrapper,
  predicate: string,
  types: readonly ContactPointType[],
  value: string | undefined,
): void {
  const node = newBlankNode(contact);
  linkNode(contact, predicate, node);
  const child = new TermWrapper(node, contact.dataset, contact.factory);
  writeTypes(child, types);
  OptionalAs.object(child, VCARD_VALUE, value, NamedNodeFrom.string);
}

/** Make the node's types these ones, touching only the statements that differ. */
function writeTypes(node: TermWrapper, types: readonly ContactPointType[]): void {
  const { dataset, factory } = node;
  const wanted = new Set(types.map(typeIri).filter((iri) => iri !== undefined));
  for (const quad of [...dataset.match(node as unknown as Term, factory.namedNode(RDF_TYPE))])
    if (quad.object.termType === "NamedNode" && !wanted.delete(quad.object.value))
      dataset.delete(quad);
  const live = typeSet(node);
  for (const iri of wanted) live.add(iri);
}

const sameTypes = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((type) => b.includes(type));

export interface PointEdit {
  value: string;
  /** Absent leaves the types of a stored value as they are. */
  types?: readonly ContactPointType[] | undefined;
}
interface PointRules {
  accept: (value: string) => boolean;
  /** Two values with the same key are the same address. */
  key: (value: string) => string;
  /** Add a value that isn't stored. */
  add: (edit: PointEdit) => void;
  /** Never give a directly linked address a node, which others get to hold types or be moved. */
  direct?: boolean;
  ignore?: (point: Point) => boolean;
}

/**
 * Make the contact's values these ones. A value that stays keeps its node, its spelling and every
 * other statement on the node; a value nothing here can read is left alone.
 */
export function editPoints(
  contact: TermWrapper,
  predicates: readonly string[],
  wanted: readonly PointEdit[],
  rules: PointRules,
): void {
  const { dataset, factory } = contact;
  // The types each address is read with, which are those of all its nodes together.
  const stored = new Map<string, Set<ContactPointType>>();
  for (const { edge, values } of readPoints(contact, predicates, rules.accept))
    for (const { object } of values) {
      const key = rules.key(object.value);
      const types = readTypes(contact, edge.object);
      stored.set(key, new Set([...(stored.get(key) ?? []), ...types]));
    }
  const missing = new Map<string, PointEdit>();
  for (const { value, types } of wanted) {
    const key = rules.key(value);
    if (missing.has(key)) continue;
    const given = types && normalTypes(types);
    const same = given?.length && sameTypes(given, [...(stored.get(key) ?? [])]);
    missing.set(key, { value, types: same ? undefined : given });
  }
  const pending = new Map(missing);
  const editOf = (quad: Quad) => pending.get(rules.key(quad.object.value));
  for (const point of readPoints(contact, predicates, rules.accept)) {
    const { edge, node, values } = point;
    if (!values.length || rules.ignore?.(point)) continue;
    const matches = values.filter(editOf);
    const types = readTypes(contact, edge.object);
    if (!node && matches.length && (rules.direct || !matches.some((quad) => editOf(quad)?.types))) {
      for (const quad of matches) missing.delete(rules.key(quad.object.value));
      continue;
    }
    const target = (matches[0] && editOf(matches[0])?.types) ?? types;
    const staying = node
      ? matches.filter((quad) => sameTypes(editOf(quad)?.types ?? types, target))
      : [];
    const unchanged = staying.length === values.length && sameTypes(target, types);
    const shared = isShared(contact, point);
    // Another contact's node can't be changed for this one: this contact gets its own.
    if (!staying.length || (shared && !unchanged)) {
      for (const quad of matches) {
        const edit = editOf(quad) as PointEdit;
        edit.value = quad.object.value;
        if (node || types.length) edit.types ??= types;
      }
      detachPoint(contact, point);
      continue;
    }
    for (const quad of values)
      if (staying.includes(quad)) missing.delete(rules.key(quad.object.value));
      else dataset.delete(quad);
    if (!unchanged) writeTypes(new TermWrapper(edge.object, dataset, factory), target);
  }
  for (const edit of missing.values()) rules.add(edit);
  if (!rules.direct) order(contact, predicates, [...pending.keys()], rules);
}

/**
 * Put the values in the caller's order, as some apps take the first one for the main one. A
 * dataset lists nodes in the order they came in, so a node that is too early is given a new label
 * and added again, with all of its statements, and a direct link is given a node. A named node can't
 * be moved, and stays where it is.
 */
function order(
  contact: TermWrapper,
  predicates: readonly string[],
  wanted: readonly string[],
  { accept, key, add }: PointRules,
): void {
  const { dataset, factory } = contact;
  const points = readPoints(contact, predicates, accept).filter(({ values }) => values.length);
  const position = ({ values }: Point) =>
    Math.min(...values.map(({ object }) => wanted.indexOf(key(object.value))));
  const sorted = [...points].sort((a, b) => position(a) - position(b));
  const first = sorted.findIndex((point, index) => point !== points[index]);
  if (first === -1) return;
  for (const point of sorted.slice(first)) {
    const { edge, node } = point;
    if (!node) {
      const types = readTypes(contact, edge.object);
      detachPoint(contact, point);
      add({ value: edge.object.value, types: types.length ? types : undefined });
      continue;
    }
    if (node.termType !== "BlankNode" || dataset.match(null, null, node).size > 1) continue;
    const copy = newBlankNode(contact);
    dataset.delete(edge);
    dataset.add(factory.quad(edge.subject, edge.predicate, copy, edge.graph));
    for (const quad of [...dataset.match(node)]) {
      dataset.delete(quad);
      dataset.add(factory.quad(copy, quad.predicate, quad.object, quad.graph));
    }
  }
}
