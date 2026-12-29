// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import {
  applyScalarGuards,
  type ClassWalkBudget,
  hasDatasetClass,
  httpIriOrUndefined,
  isSafeAbsoluteIri,
  literalMapper,
  type ManifestField,
  readLiteral,
  sanitizeText,
  tryRead,
  XSD,
} from "@jeswr/model-runtime";
import type { DatasetCore, Term } from "@rdfjs/types";
import { TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { graphView, LIMIT, objects, put, RDF, termId, withPrefixes } from "./rdf.js";
import { checkedForm, isIriField } from "./shapes.js";
import type {
  FieldDescriptor,
  FormIssue,
  FormModel,
  FormValue,
  FormValues,
  ValidationResult,
} from "./types.js";

const safeSubject = (value: unknown): value is string =>
  isSafeAbsoluteIri(value) &&
  /^https?:\/\//i.test(value) &&
  httpIriOrUndefined(value) !== undefined;
function manifestField(field: FieldDescriptor): ManifestField {
  return {
    name: field.key,
    predicate: field.path,
    kind: isIriField(field) ? "iri" : "literal",
    datatype: field.datatype,
    guards: {
      minLength: field.minLength,
      minInclusive: field.minInclusive,
      maxInclusive: field.maxInclusive,
      nonBlank: field.pattern === "\\S",
      iriPattern:
        field.pattern === "^https://"
          ? "https"
          : field.pattern === "^https?://"
            ? "http-https"
            : undefined,
    },
  };
}
function optionTerm(
  field: FieldDescriptor,
  option: NonNullable<FieldDescriptor["options"]>[number],
): Term {
  return option.termType === "NamedNode"
    ? DataFactory.namedNode(option.value)
    : DataFactory.literal(option.value, DataFactory.namedNode(field.datatype ?? `${XSD}string`));
}
/** Enumeration members by term identity, computed once per admitted (frozen) field. */
const optionIds = new WeakMap<FieldDescriptor, Set<string>>();
function isOption(field: FieldDescriptor, term: Term): boolean {
  if (!field.options) return true;
  let ids = optionIds.get(field);
  if (!ids) {
    ids = new Set(field.options.map((option) => termId(optionTerm(field, option))));
    optionIds.set(field, ids);
  }
  return ids.has(termId(term));
}
/** `dash:singleLine true` admits no line breaks (sanitizeText keeps CR/LF). */
const breaksLine = (field: FieldDescriptor, value: unknown): boolean =>
  field.singleLine === true && typeof value === "string" && /[\r\n]/.test(value);
/** Shared scalar write path: check type via mapper, sanitize text, then guard the stored spelling. */
function writeTerm(field: FieldDescriptor, value: unknown): Term | undefined {
  return tryRead(() => {
    if (typeof value === "string" && value.length > LIMIT.text) return undefined;
    let term: Term;
    let mapped: unknown;
    if (isIriField(field)) {
      if (typeof value !== "string" || applyScalarGuards(manifestField(field), value) === undefined)
        return undefined;
      const iri = httpIriOrUndefined(value);
      if (!iri) return undefined;
      mapped = field.options ? value : iri;
      term = DataFactory.namedNode(mapped as string);
    } else {
      const mapper = literalMapper(field.datatype as string);
      if (
        mapper.jsType === "date"
          ? !(value instanceof Date) || !Number.isFinite(value.getTime())
          : typeof value !== mapper.jsType
      )
        return undefined;
      if (typeof value === "string") {
        if (mapper.lexicalValid && !mapper.lexicalValid(value)) return undefined;
        if (!mapper.lexicalValid) value = sanitizeText(value);
        if (breaksLine(field, value)) return undefined;
      }
      term = mapper.from(value as never, DataFactory);
      mapped = readLiteral(term);
    }
    if (applyScalarGuards(manifestField(field), mapped) === undefined) return undefined;
    if (!isOption(field, term)) return undefined;
    return term;
  });
}
function readTerm(
  field: FieldDescriptor,
  term: Term,
  data: DatasetCore,
  classBudget: ClassWalkBudget,
): FormValue | undefined {
  return tryRead(() => {
    if (term.value.length > LIMIT.text) return undefined;
    if (!isOption(field, term)) return undefined;
    if (isIriField(field)) {
      if (
        term.termType !== "NamedNode" ||
        applyScalarGuards(manifestField(field), term.value) === undefined
      )
        return undefined;
      const iri = httpIriOrUndefined(term.value);
      if (
        !iri ||
        (field.hasClass &&
          !hasDatasetClass(
            new TermWrapper(term, data, DataFactory),
            term.value,
            [field.hasClass],
            classBudget,
          ))
      )
        return undefined;
      return field.options ? term.value : iri;
    }
    if (term.termType !== "Literal" || term.datatype.value !== field.datatype) return undefined;
    if (breaksLine(field, term.value)) return undefined;
    const value = readLiteral(term);
    return applyScalarGuards(manifestField(field), value) as FormValue | undefined;
  });
}
const record = (value: unknown): value is FormValues =>
  value !== null &&
  typeof value === "object" &&
  !(value instanceof Date) &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
interface Budget {
  reads: number;
}
function visit(budget: Budget): void {
  if (++budget.reads > LIMIT.values)
    throw new TypeError("response exceeds the 10,000-value budget");
}
/** Stands in for an input that is not a value: never a record and never a valid scalar. */
class Unreadable {}
const UNREADABLE = Object.freeze(new Unreadable());
const CYCLIC = Object.freeze(new Unreadable());
/**
 * Copy the caller's values into plain null-prototype data, reading each property once.
 * Every later pass (validation, identity collection, writing) runs over this copy, so a
 * getter, Proxy or concurrent mutation cannot show one pass different values from another.
 * Only the form's own keys are copied; depth is bounded by the form.
 */
function snapshot(
  model: FormModel,
  input: unknown,
  budget: Budget,
  ancestors: Set<object>,
): unknown {
  if (!record(input)) return UNREADABLE;
  if (ancestors.has(input)) return CYCLIC;
  const next = new Set(ancestors).add(input);
  const copy: Record<string, unknown> = Object.create(null);
  const entry = (field: FieldDescriptor, value: unknown): unknown => {
    visit(budget);
    if (field.form) return snapshot(field.form, value, budget, next);
    if (value instanceof Date) {
      try {
        return new Date(Date.prototype.getTime.call(value));
      } catch {
        return UNREADABLE;
      }
    }
    return value !== null && typeof value === "object" ? UNREADABLE : value;
  };
  for (const field of model.fields) {
    const value = Object.hasOwn(input, field.key) ? input[field.key] : undefined;
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      const entries: unknown[] = [];
      const length = value.length;
      for (let i = 0; i < length; i++) entries.push(entry(field, value[i]));
      copy[field.key] = entries;
    } else copy[field.key] = entry(field, value);
  }
  return copy;
}
/** Validate an already snapshotted values tree. */
function inspect(form: FormModel, values: unknown): ValidationResult {
  const issues: FormIssue[] = [];
  const budget = { reads: 0 };
  const walk = (model: FormModel, input: unknown, prefix: string): void => {
    if (!record(input)) {
      issues.push({
        // A nested prefix ends with the separator; the issue is about the entry itself.
        key: prefix ? prefix.slice(0, -1) : "$",
        path: model.shape,
        message: "Expected an acyclic values object",
        severity: "violation",
      });
      return;
    }
    for (const field of model.fields) {
      const key = prefix + field.key;
      const issue = (message: string, severity = field.severity): void => {
        issues.push({ key, path: field.path, message: field.message ?? message, severity });
      };
      const inputValue = input[field.key];
      const listed = Array.isArray(inputValue);
      const entries: unknown[] = inputValue === undefined ? [] : listed ? inputValue : [inputValue];
      // Count the RDF values that will actually be emitted, not duplicate JS entries.
      const distinct = new Set<string>();
      // Nested entries keep the index they had in the caller's array.
      const nested: [index: number, entry: unknown][] = [];
      for (const [index, entry] of entries.entries()) {
        visit(budget);
        if (field.form) {
          if (entry !== CYCLIC && !record(entry)) {
            issue("Expected nested form values");
            continue;
          }
          distinct.add(String(index));
          nested.push([index, entry]);
        } else {
          const term = writeTerm(field, entry);
          if (!term) {
            issue("Value does not satisfy the field constraints");
            continue;
          }
          distinct.add(termId(term));
        }
      }
      if (distinct.size < field.minCount) issue(`Expected at least ${field.minCount} value(s)`);
      if (field.maxCount !== undefined && distinct.size > field.maxCount)
        issue(`Expected at most ${field.maxCount} value(s)`);
      if (field.form)
        for (const [index, entry] of nested) {
          const before = issues.length;
          walk(field.form, entry, `${key}${listed ? `[${index}]` : ""}.`);
          if (issues.length > before) issue("Nested value does not conform to its shape");
        }
    }
  };
  try {
    walk(form, values, "");
  } catch {
    issues.push(unreadable(form));
  }
  return { valid: !issues.some((issue) => issue.severity === "violation"), issues };
}
const unreadable = (form: FormModel): FormIssue => ({
  key: "$",
  path: form.shape,
  message: "Response budget exceeded or unreadable values",
  severity: "violation",
});
/** Snapshot once, then validate the snapshot; `values` is absent when it could not be read. */
function check(form: FormModel, input: unknown): { result: ValidationResult; values?: unknown } {
  let values: unknown;
  try {
    values = snapshot(form, input, { reads: 0 }, new Set());
  } catch {
    return { result: { valid: false, issues: [unreadable(form)] } };
  }
  return { result: inspect(form, values), values };
}
export function validate(form: FormModel, values: FormValues): ValidationResult {
  return check(checkedForm(form), values).result;
}
export function build(form: FormModel, subject: string, values: FormValues): Store {
  if (!safeSubject(subject)) throw new TypeError("subject must be a safe absolute http(s) URL");
  form = checkedForm(form);
  // Every pass below reads this one snapshot, never the caller's object again.
  const { result, values: snap } = check(form, values);
  if (!result.valid || !record(snap))
    throw new TypeError(
      result.issues
        .filter((issue) => issue.severity === "violation")
        .map((issue) => `${issue.key}: ${issue.message}`)
        .join("; "),
    );
  const store = withPrefixes(new Store(), form.prefixes);
  const budget = { reads: 0 };
  let childId = 0;
  const occupied = new Set([subject]);
  // Children extend the subject's own fragment, so sibling responses in one document
  // (doc#r1, doc#r2) mint disjoint IRIs (doc#r1-form-node-1, doc#r2-form-node-1).
  // The subject is split as text, never re-serialised through URL: children must stay in
  // the document the caller named, with the caller's own spelling of it.
  const hash = subject.indexOf("#");
  const base = hash < 0 ? subject : subject.slice(0, hash);
  const fragment = hash < 0 ? "" : subject.slice(hash + 1);
  const stem = fragment ? `${fragment}-form-node-` : "form-node-";
  const list = (input: FormValues, field: FieldDescriptor): unknown[] => {
    const value = input[field.key];
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  };
  // Collect caller-supplied IRI identities before minting child subjects.
  const collect = (model: FormModel, input: FormValues): void => {
    for (const field of model.fields) {
      for (const entry of list(input, field)) {
        visit(budget);
        if (field.form && record(entry)) collect(field.form, entry);
        else {
          const term = writeTerm(field, entry);
          if (term?.termType === "NamedNode") occupied.add(term.value);
        }
      }
    }
  };
  collect(form, snap);
  budget.reads = 0;
  const walk = (model: FormModel, id: string, input: FormValues): void => {
    const node = DataFactory.namedNode(id);
    if (model.targetClass) put(store, node, `${RDF}type`, DataFactory.namedNode(model.targetClass));
    for (const field of model.fields) {
      let emitted = 0;
      const emittedTerms = new Set<string>();
      for (const entry of list(input, field)) {
        visit(budget);
        if (field.maxCount !== undefined && emitted >= field.maxCount) break;
        if (field.form) {
          if (!record(entry) || inspect(field.form, entry).issues.length > 0) continue;
          let child: string;
          do child = `${base}#${stem}${++childId}`;
          while (occupied.has(child));
          occupied.add(child);
          const term = DataFactory.namedNode(child);
          put(store, node, field.path, term);
          if (field.hasClass) put(store, term, `${RDF}type`, DataFactory.namedNode(field.hasClass));
          walk(field.form, child, entry);
          emitted++;
        } else {
          const term = writeTerm(field, entry);
          if (!term || emittedTerms.has(termId(term))) continue;
          emittedTerms.add(termId(term));
          put(store, node, field.path, term);
          if (field.hasClass && term.termType === "NamedNode")
            put(store, term, `${RDF}type`, DataFactory.namedNode(field.hasClass));
          emitted++;
        }
      }
    }
  };
  walk(form, subject, snap);
  if (store.size > LIMIT.quads) throw new TypeError("response quad limit exceeded");
  return store;
}
export interface ParseOptions {
  /**
   * The one graph of `data` to read. Defaults to the default graph; statements in any
   * other graph are ignored, for values and for class membership alike.
   */
  graph?: Term;
}
/** Parsed values have no prototype, so a shape-chosen key can never shadow an Object method. */
const empty = (): FormValues => Object.create(null);
export function parse(
  form: FormModel,
  subject: string,
  data: DatasetCore,
  options: ParseOptions = {},
): FormValues {
  try {
    if (!safeSubject(subject)) return empty();
    form = checkedForm(form);
    const graph = options.graph ?? DataFactory.defaultGraph();
    if (
      graph.termType !== "DefaultGraph" &&
      !(graph.termType === "NamedNode" && isSafeAbsoluteIri(graph.value))
    )
      return empty();
    const scoped = graphView(data, graph);
    const budget = { reads: 0 };
    // One class-walk budget for the whole parse: exhaustion drops the remaining class-checked values.
    const classBudget: ClassWalkBudget = { reads: 0, limit: LIMIT.classReads };
    const walk = (
      model: FormModel,
      node: Term,
      strict: boolean,
      ancestors: Set<string>,
    ): { values: FormValues; conforms: boolean } => {
      const id = termId(node);
      if (ancestors.has(id)) return { values: empty(), conforms: false };
      const next = new Set(ancestors).add(id);
      const values = empty();
      let conforms = true;
      for (const field of model.fields) {
        const raw = new Map<string, Term>();
        let overflow = false;
        for (const term of objects(scoped, node, field.path)) {
          visit(budget);
          raw.set(termId(term), term);
          if (field.maxCount !== undefined && raw.size > field.maxCount) {
            overflow = true;
            break;
          }
        }
        const valid: FormValue[] = [];
        if (!overflow)
          for (const term of raw.values()) {
            let value: FormValue | undefined;
            if (field.form) {
              // A blank node has no IRI for the class walk to start from, so a
              // class-constrained link is followed only to an http(s) IRI.
              const follow =
                term.termType === "NamedNode"
                  ? safeSubject(term.value) &&
                    (!field.hasClass ||
                      hasDatasetClass(
                        new TermWrapper(term, scoped, DataFactory),
                        term.value,
                        [field.hasClass],
                        classBudget,
                      ))
                  : term.termType === "BlankNode" && !field.hasClass && !field.iriOnly;
              if (follow) {
                const child = walk(field.form, term, true, next);
                if (child.conforms) value = child.values;
              }
            } else value = readTerm(field, term, scoped, classBudget);
            if (value !== undefined) valid.push(value);
          }
        const bad = overflow || valid.length < field.minCount || valid.length !== raw.size;
        if (bad) conforms = false;
        if (overflow || valid.length < field.minCount || (strict && bad)) continue;
        if (valid.length)
          values[field.key] = field.maxCount === 1 ? (valid[0] as FormValue) : valid;
      }
      return { values, conforms };
    };
    return walk(form, DataFactory.namedNode(subject), false, new Set()).values;
  } catch {
    return empty();
  }
}
