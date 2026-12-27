// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * Concord derives SHACL from OWL, so its shapes say what the ontology means: every datatype a
 * value may have, any kind of node, class and property names. @jeswr/federation-codegen reads a
 * narrower profile: one datatype per field, an IRI or a literal, and the field names an app uses.
 * This is the step between them. It never adds a rule the binding does not ask for, and refuses
 * what it does not understand instead of dropping it.
 */
import type { NamedNode, Quad, Quad_Object, Quad_Subject, Term } from "@rdfjs/types";
import { DataFactory, Parser, Store, Writer } from "n3";
import { fieldRules } from "./rules.ts";
import { conjoin } from "./split.ts";

const SH = "http://www.w3.org/ns/shacl#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const { namedNode, literal } = DataFactory;

/** How SHACL grades advice. A rule with no grade is a must: breaking it is a violation. */
const SEVERITY = { info: "Info", warning: "Warning" } as const;

/** What the app adds to one property: its field name, and whether a link must be to the web. */
export interface FieldBinding {
  name: string;
  /** `http`: links are http: or https: only, so they are safe to follow or show. */
  links?: "http";
  /** The linked thing is described in a file of its own, so its class can't be checked here. */
  separate?: true;
  /**
   * The linked thing is described in the same file and checked against its own shape. Files often
   * leave out its type, so that is only asked for when this is `typed`.
   */
  nested?: true | "typed";
  /** The nested thing is always of this narrower class, and it is that class's shape it has to fit. */
  kind?: string;
  /** This app takes the rules on this property as advice, though the release makes them musts. */
  severity?: keyof typeof SEVERITY;
  /** Older addresses of this property: read, never written. */
  also?: string[];
  /** Older addresses of codes in this property's list: read, and up to the app never to write. */
  alsoValues?: string[];
}
/** Class IRI, then its older addresses: read, never written. */
export type OlderTypes = Record<string, string[]>;
/**
 * Class IRI, then property IRI. Properties left out keep the name Concord gives them. An empty entry
 * asks for a shape without rules for a class the release declares but says nothing more about.
 */
export type Bindings = Record<string, Record<string, string | FieldBinding>>;

/** The XSD types Concord lists beside a type because they are derived from it. */
const PARENT: Record<string, string> = {
  dateTimeStamp: "dateTime",
  yearMonthDuration: "duration",
  dayTimeDuration: "duration",
  integer: "decimal",
  nonPositiveInteger: "integer",
  negativeInteger: "nonPositiveInteger",
  long: "integer",
  int: "long",
  short: "int",
  byte: "short",
  nonNegativeInteger: "integer",
  positiveInteger: "nonNegativeInteger",
  unsignedLong: "nonNegativeInteger",
  unsignedInt: "unsignedLong",
  unsignedShort: "unsignedInt",
  unsignedByte: "unsignedShort",
  normalizedString: "string",
  token: "normalizedString",
  language: "token",
  NMTOKEN: "token",
  Name: "token",
  NCName: "Name",
  ID: "NCName",
  IDREF: "NCName",
  ENTITY: "NCName",
};

function isDerivedFrom(type: string, base: string): boolean {
  for (let t: string | undefined = type; t; t = PARENT[t]) if (t === base) return true;
  return false;
}

const local = (term: Term) => (term.value.startsWith(SH) ? term.value.slice(SH.length) : undefined);

/** What a property shape may say, besides what is translated below: passed on as it is. */
const KEPT = new Set([
  "path",
  "datatype",
  "minCount",
  "maxCount",
  "minInclusive",
  "maxInclusive",
  "minLength",
  "maxLength",
  "class",
  "node",
  "severity",
  "message",
]);

/**
 * XSD patterns match the whole value, so "has a visible character" is written with `[\s\S]*` on
 * both sides. The generator reads a pattern as "contains" and knows this one as `\S`.
 */
const NOT_BLANK = "^([\\s\\S]*\\S[\\s\\S]*)$";

/**
 * In OWL `"4.0"^^xsd:decimal` is a whole number too, so Concord writes a bounded `xsd:integer` as
 * a decimal that matches this. The generator has integers, which is what apps write.
 */
const WHOLE_NUMBER = "^[+-]?([0-9]+(\\.0*)?|\\.0+)$";

const isAddresses = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((iri) => typeof iri === "string" && /^https?:\/\/[^\s<>"]+$/.test(iri));

/** A misspelt binding would quietly lose what it asks for. */
function fieldOf(bound: string | FieldBinding | undefined, where: string): Partial<FieldBinding> {
  if (bound === undefined) return {};
  if (typeof bound === "string") return { name: bound };
  const { name, links, separate, nested, kind, severity, also, alsoValues, ...others } = bound;
  if (
    typeof name !== "string" ||
    Object.keys(others).length ||
    ![undefined, "http"].includes(links) ||
    ![undefined, true].includes(separate) ||
    ![undefined, true, "typed"].includes(nested) ||
    (separate && nested) ||
    (kind !== undefined && (!nested || !isAddresses([kind]))) ||
    (severity !== undefined && !Object.hasOwn(SEVERITY, severity)) ||
    (also !== undefined && !isAddresses(also)) ||
    (alsoValues !== undefined && !isAddresses(alsoValues))
  )
    throw new Error(
      `The binding of ${where} should be a name, or a name with "links": "http", "separate": true or "nested": true or "typed" and the "kind" that is nested, "severity": "info" or "warning", or "also" or "alsoValues": [addresses]`,
    );
  return bound;
}

/** `declared` holds the classes the release's ontology declares, whether or not they have a shape. */
export function toCodegenShapes(
  turtle: string,
  bindings: Bindings,
  header: string,
  olderTypes: OlderTypes = {},
  declared: ReadonlySet<string> = new Set(),
): string {
  // Concord says so in a comment when SHACL can't check all the ontology asks for.
  const note = /^# Note: .*/m.exec(turtle)?.[0];
  if (note) throw new Error(`The release's shapes are incomplete. ${note.slice(2)}`);
  const store = new Store(new Parser({ blankNodePrefix: "" }).parse(turtle));
  const lists = store.extractLists();
  const of = (subject: Term) => store.getQuads(subject, null, null, null) as Quad[];
  const one = (subject: Term, name: string) => {
    const [first, second] = store.getObjects(subject, namedNode(SH + name), null);
    if (second) throw new Error(`${subject.value} has more than one sh:${name}`);
    return first;
  };

  const writer = new Writer({ prefixes: { sh: SH, xsd: XSD, schema: "http://schema.org/" } });
  const unused = new Set(
    Object.entries(bindings).flatMap(([c, fields]) => Object.keys(fields).map((p) => `${c} ${p}`)),
  );
  for (const [type, also] of Object.entries(olderTypes)) {
    if (!isAddresses(also)) throw new Error(`The older types of ${type} should be addresses`);
    unused.add(type);
  }

  const read = new Set<string>();
  const unchecked: string[] = [];
  const rules = fieldRules(store, writer, (cls, path, where) => {
    const field = fieldOf(bindings[cls]?.[path], `${path} on ${cls}`);
    if (field.also)
      throw new Error(
        `${where} is about ${path}, which has older addresses ("also"). A rule reads one address, so data that uses an older one would escape it`,
      );
    return field;
  });
  const property = (shape: Term, targetClass: string) => {
    read.add(shape.value);
    const path = one(shape, "path");
    if (path?.termType !== "NamedNode")
      throw new Error(`A shape of ${targetClass} has no plain path`);
    const where = `${path.value} on ${targetClass}`;
    const field = fieldOf(bindings[targetClass]?.[path.value], where);
    unused.delete(`${targetClass} ${path.value}`);
    const out: { predicate: NamedNode; object: Quad_Object }[] = [];
    const say = (name: string, object: Quad_Object) =>
      out.push({ predicate: namedNode(SH + name), object });

    const name = field.name ?? one(shape, "codeIdentifier")?.value;
    if (!name) throw new Error(`${where} has no field name`);
    say("name", literal(name));
    const whole = one(shape, "pattern")?.value === WHOLE_NUMBER;
    if (whole && !one(shape, "or"))
      throw new Error(`${where} has a whole-number pattern but no datatypes`);
    for (const { predicate, object } of of(shape)) {
      const rule = local(predicate);
      if (rule === "path" && field.also) {
        const all = writer.list([path, ...field.also.map((iri) => namedNode(iri))]);
        const alternatives = writer.blank([
          {
            predicate: namedNode(`${SH}alternativePath`),
            object: all as unknown as Quad_Object,
          },
        ]);
        say("path", alternatives as unknown as Quad_Object);
        continue;
      }
      if (rule === "class" && (field.separate || field.nested === true)) continue;
      if (rule === "codeIdentifier" || rule === "name" || rule === "description") continue;
      if (rule === "or" && isLinkOrText(lists[object.value] ?? [])) {
        say("or", linkOrText(lists[object.value] ?? [], field, where));
      } else if (rule === "or") {
        const types = (lists[object.value] ?? []).map((alternative) => {
          const [only, ...rest] = of(alternative);
          const type = only && local(only.predicate) === "datatype" ? only.object.value : "";
          if (rest.length || !type.startsWith(XSD))
            throw new Error(`${where} allows alternatives that are not plain datatypes`);
          return type.slice(XSD.length);
        });
        const base = types[0];
        if (!base || !types.every((type) => isDerivedFrom(type, base)))
          throw new Error(`${where} allows unrelated datatypes: ${types.join(", ")}`);
        if (whole && base !== "decimal")
          throw new Error(`${where} has a whole-number pattern on ${base}`);
        say("datatype", namedNode(XSD + (whole ? "integer" : base)));
      } else if (rule === "nodeKind") {
        // Apps link to things by address; a blank node has none to store or follow.
        // "A link with an address, or text": the choice beside it says so for its link already.
        if (
          object.value === `${SH}IRIOrLiteral` &&
          isLinkOrText(lists[one(shape, "or")?.value ?? ""] ?? [])
        )
          continue;
        if (object.value !== `${SH}IRI` && object.value !== `${SH}BlankNodeOrIRI`)
          throw new Error(`${where} has a node kind that is not a link: ${object.value}`);
        say("nodeKind", namedNode(`${SH}IRI`));
      } else if (rule === "pattern") {
        if (!whole) say("pattern", object.value === NOT_BLANK ? literal("\\S") : object);
      } else if (rule === "in") {
        const values = lists[object.value];
        if (!values?.length) throw new Error(`${where} has an empty sh:in`);
        // Codes are links, but Concord's list of them has no node kind of its own.
        if (values.every((v) => v.termType === "NamedNode") && !one(shape, "nodeKind"))
          say("nodeKind", namedNode(`${SH}IRI`));
        const older = (field.alsoValues ?? []).map((iri) => namedNode(iri));
        if (older.length && !values.every((v) => v.termType === "NamedNode"))
          throw new Error(`${where} has older values but its list is not of codes`);
        if (older.some((o, i) => [...values, ...older.slice(0, i)].some((v) => v.equals(o))))
          throw new Error(`${where} lists the same code twice`);
        say("in", writer.list([...values, ...older] as Quad_Object[]) as unknown as Quad_Object);
      } else if (rule === "hasValue") {
        // "Has this value" and "at most one value" together leave one choice: exactly this one.
        if (one(shape, "maxCount")?.value !== "1")
          throw new Error(`${where} has to have a value but may have others beside it`);
        if (one(shape, "in") || one(shape, "minCount"))
          throw new Error(`${where} has to have a value and has a list or a minimum as well`);
        if (object.termType === "NamedNode") say("nodeKind", namedNode(`${SH}IRI`));
        else if (object.termType !== "Literal")
          throw new Error(`${where} has to have a value that is neither an address nor text`);
        else if (!one(shape, "datatype") && !one(shape, "or")) say("datatype", object.datatype);
        say("in", writer.list([object]) as unknown as Quad_Object);
        say("minCount", literal("1", namedNode(`${XSD}integer`)));
      } else if (rule && KEPT.has(rule)) {
        say(rule, object as Quad_Object);
      } else {
        throw new Error(`${where} uses ${predicate.value}, which the code generator can't take`);
      }
    }
    if (out.filter((q) => q.predicate.value === `${SH}datatype`).length > 1)
      throw new Error(`${where} asks for a datatype twice`);
    if (field.separate && !one(shape, "class") && !one(shape, "or"))
      throw new Error(`${where} is bound as separate but has no class`);
    // Concord gives a link to a class no node kind, as the class says enough there.
    if (one(shape, "class") && !one(shape, "nodeKind")) say("nodeKind", namedNode(`${SH}IRI`));
    if (!["nodeKind", "datatype", "or", "class", "in", "hasValue"].some((rule) => one(shape, rule)))
      throw new Error(
        `${where} says neither what datatype its values have nor that they are links`,
      );
    if (field.alsoValues && !one(shape, "in"))
      throw new Error(`${where} has older values but no list`);
    if (field.nested) {
      const target =
        one(shape, "class") && (field.kind ? namedNode(field.kind) : one(shape, "class"));
      const inner = target && shapes.find((s) => s.target.equals(target))?.shape;
      if (!inner) throw new Error(`${where} is bound as nested but its class has no shape`);
      say("node", inner as Quad_Object);
    }
    if (field.severity) {
      if (one(shape, "severity")) throw new Error(`${where} already has a severity`);
      say("severity", namedNode(SH + SEVERITY[field.severity]));
    }
    // A link-or-text property keeps the pattern of its links on their alternative.
    const either = out.some((q) => q.predicate.value === `${SH}or`);
    if (either && (field.nested || field.alsoValues || one(shape, "pattern")))
      throw new Error(`${where} takes a link or text, which can't be nested or have a pattern`);
    if (field.links && !either) {
      if (!out.some((q) => q.predicate.value === `${SH}nodeKind`))
        throw new Error(`${where} is bound as a link but its shape doesn't ask for one`);
      if (out.some((q) => q.predicate.value === `${SH}pattern`))
        throw new Error(`${where} is bound as a web link but already has a pattern`);
      say("pattern", literal("^https?://"));
    }
    return { path: path.value, node: writer.blank(out) };
  };

  const kindOf = (alternative: Term): "link" | "text" | undefined => {
    const [only] = of(alternative);
    const rule = only && local(only.predicate);
    if (rule === "class" || only?.object.value === `${SH}BlankNodeOrIRI`) return "link";
    if (rule === "nodeKind" && only?.object.value === `${SH}IRI`) return "link";
    return rule === "datatype" || rule === "nodeKind" ? "text" : undefined;
  };
  const isLinkOrText = (list: Term[]) =>
    ["link", "text"].every((kind) => list.some((one) => kindOf(one) === kind));
  /** Concord names every class and datatype a value may have; an app reads an address or a string. */
  const linkOrText = (list: Term[], field: Partial<FieldBinding>, where: string): Quad_Object => {
    const types = new Set<string>();
    for (const alternative of list) {
      const [only, ...rest] = of(alternative);
      if (!only || rest.length || !kindOf(alternative))
        throw new Error(`${where} takes a link or text, with a rule the code generator can't take`);
      if (local(only.predicate) === "class" && !field.separate)
        throw new Error(
          `${where} may link to ${only.object.value}. Bind it with "separate": true, as the class of a link that may also be text isn't checked`,
        );
      if (kindOf(alternative) === "text") types.add(only.object.value);
    }
    if (![...types].every((t) => t.startsWith(XSD) && isDerivedFrom(t.slice(XSD.length), "string")))
      throw new Error(
        `${where} takes a link or ${[...types].join(" or ")}; only xsd:string can be read`,
      );
    if (!types.has(`${XSD}string`)) throw new Error(`${where} takes a link or a kind of string`);
    const link: { predicate: NamedNode; object: Quad_Object }[] = [
      { predicate: namedNode(`${SH}nodeKind`), object: namedNode(`${SH}IRI`) },
    ];
    if (field.links)
      link.push({
        predicate: namedNode(`${SH}pattern`),
        object: literal("^https?://"),
      });
    const text = [{ predicate: namedNode(`${SH}datatype`), object: namedNode(`${XSD}string`) }];
    return writer.list([
      writer.blank(link) as Quad_Object,
      writer.blank(text) as Quad_Object,
    ]) as unknown as Quad_Object;
  };

  const all = store
    .getSubjects(namedNode(RDF_TYPE), namedNode(`${SH}NodeShape`), null)
    .map((shape) => {
      const target = one(shape, "targetClass");
      if (target?.termType !== "NamedNode") throw new Error(`${shape.value} has no target class`);
      return { shape: shape as Quad_Subject, target };
    });
  // A rule about several properties has a node shape of its own, beside the one of its class.
  const between = all.filter(({ shape }) => rules.isRuleShape(shape));
  const shapes = all.filter(({ shape }) => !rules.isRuleShape(shape));
  if (!shapes.length) throw new Error("The release has no shapes");
  // Concord makes no shape for a class without rules, but the generator can't read one without.
  for (const [type, fields] of Object.entries(bindings)) {
    if (Object.keys(fields).length || shapes.some(({ target }) => target.value === type)) continue;
    if (!declared.has(type))
      throw new Error(`concord.json has an entry for ${type}, which the release doesn't declare`);
    // Named as Concord would name it, so links and other shapes can refer to it.
    const space = shapes[0]?.shape.value.replace(/[^#/]*$/, "") ?? "";
    const name = `${space}${type.replace(/^.*[#/]/, "")}Shape`;
    if (shapes.some(({ shape }) => shape.value === name))
      throw new Error(`The release already has a shape named like the one of ${type}: ${name}`);
    shapes.push({ shape: namedNode(name), target: namedNode(type) });
  }
  shapes.sort((a, b) => (a.target.value < b.target.value ? -1 : 1));
  for (const { shape, target } of shapes) {
    read.add(shape.value);
    const properties = [];
    const written: Quad_Object[] = [];
    const described: Term[] = [];
    for (const { predicate, object } of of(shape)) {
      const rule = local(predicate);
      if (rule === "property" && rules.isRuleProperty(object)) {
        read.add(object.value);
        written.push(rules.property(object, target.value));
      } else if (rule === "property") described.push(object);
      else if (
        !(predicate.value === RDF_TYPE && object.value === `${SH}NodeShape`) &&
        !["targetClass", "name", "description", "codeIdentifier"].includes(rule ?? "")
      )
        throw new Error(
          `The shape of ${target.value} uses ${predicate.value}, which the code generator can't take`,
        );
    }
    for (const one of conjoin(store, described, lists)) {
      for (const part of one.from) read.add(part.value);
      for (const advice of one.advice) {
        read.add(advice.value);
        unchecked.push(
          `${store.getObjects(advice, namedNode(`${SH}path`), null)[0]?.value} on ${target.value}`,
        );
      }
      properties.push(property(one.shape, target.value));
    }
    properties.sort((a, b) => (a.path < b.path ? -1 : 1));
    writer.addQuad(shape, namedNode(RDF_TYPE), namedNode(`${SH}NodeShape`));
    writer.addQuad(shape, namedNode(`${SH}targetClass`), target);
    for (const type of olderTypes[target.value] ?? [])
      writer.addQuad(shape, namedNode(`${SH}targetClass`), namedNode(type));
    unused.delete(target.value);
    for (const { node } of properties)
      writer.addQuad(shape, namedNode(`${SH}property`), node as Quad_Object);
    for (const node of written) writer.addQuad(shape, namedNode(`${SH}property`), node);
  }
  between.sort((a, b) => (a.shape.value < b.shape.value ? -1 : 1));
  for (const { shape, target } of between) {
    for (const node of rules.termsOf(shape)) read.add(node);
    writer.addQuad(shape, namedNode(RDF_TYPE), namedNode(`${SH}NodeShape`));
    for (const type of [target.value, ...(olderTypes[target.value] ?? [])])
      writer.addQuad(shape, namedNode(`${SH}targetClass`), namedNode(type));
    for (const { predicate, object } of rules.node(shape, target.value))
      writer.addQuad(shape, predicate, object);
  }
  for (const name of ["targetClass", "property", "path"])
    for (const subject of store.getSubjects(namedNode(SH + name), null, null))
      if (!read.has(subject.value))
        throw new Error(`${subject.value} has sh:${name} but is not part of a sh:NodeShape`);
  if (unused.size)
    throw new Error(`concord.json names terms the release doesn't have: ${[...unused].join("; ")}`);

  let out = "";
  writer.end((error, result) => {
    if (error) throw error;
    out = result;
  });
  // Advice never refuses a value a must allows, so nothing would act on it. Say so where it is seen.
  const notes = [...new Set(unchecked)].sort();
  const said = notes.length
    ? `# Advice beside a must about the same property is not here: ${notes.join("; ")}.\n`
    : "";
  return `${header}${said}${out}`;
}
