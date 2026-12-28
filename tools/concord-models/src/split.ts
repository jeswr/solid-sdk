// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/**
 * Concord writes one property shape for each message and each strength, so a property can have
 * several. The generator reads one for each property. This puts the parts of one strength together,
 * and sets aside advice about a property that has musts.
 */
import type { NamedNode, Quad, Quad_Subject, Term } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";

const SH = "http://www.w3.org/ns/shacl#";
const XSD_INTEGER = "http://www.w3.org/2001/XMLSchema#integer";
const { blankNode, namedNode } = DataFactory;

export interface Conjoined {
  /** The property shape to read: one from the release, or a new one that says what its parts say. */
  shape: Term;
  from: Term[];
  /** Property shapes that only advise, about a property that has musts. */
  advice: Term[];
}

const STRENGTHS = ["Violation", "Warning", "Info"];
const BOUNDS = new Map([
  ["minCount", Math.max],
  ["minLength", Math.max],
  ["maxCount", Math.min],
  ["maxLength", Math.min],
]);

/** Check each source before a tighter bound can hide an invalid parameter from codegen. */
function validateBound(path: string, name: string, [term, extra]: Term[]): void {
  if (!term) return;
  if (extra) throw new Error(`${path} has more than one sh:${name} on one property shape`);
  const value = Number(term.value);
  if (
    term.termType !== "Literal" ||
    term.datatype.value !== XSD_INTEGER ||
    !/^[+-]?[0-9]+$/.test(term.value) ||
    !Number.isSafeInteger(value) ||
    value < 0
  )
    throw new Error(`${path} requires a nonnegative, safe xsd:integer for sh:${name}`);
}

export function conjoin(store: Store, shapes: Term[], lists: Record<string, Term[]>): Conjoined[] {
  const of = (subject: Term) => store.getQuads(subject, null, null, null) as Quad[];
  const get = (subject: Term, name: string) =>
    store.getObjects(subject, namedNode(SH + name), null);
  const byPath = new Map<string, Term[]>();
  for (const shape of shapes) {
    const path = get(shape, "path")[0]?.value ?? "";
    for (const name of BOUNDS.keys()) validateBound(path, name, get(shape, name));
    byPath.set(path, [...(byPath.get(path) ?? []), shape]);
  }
  return [...byPath].map(([path, all]) => {
    if (all.length === 1) return { shape: all[0] as Term, from: all, advice: [] };
    const strength = (shape: Term) => {
      const said = get(shape, "severity").map((term) => term.value.replace(SH, ""));
      const place = STRENGTHS.indexOf(said[0] ?? "Violation");
      if (said.length > 1 || place < 0)
        throw new Error(`${path} has a rule of a strength that is not known: ${said.join(", ")}`);
      return place;
    };
    const strongest = Math.min(...all.map(strength));
    const from = all.filter((shape) => strength(shape) === strongest);
    const advice = all.filter((shape) => strength(shape) !== strongest);
    if (from.length === 1) return { shape: from[0] as Term, from, advice };

    const whole = new Map<string, Quad>();
    for (const quad of from.flatMap(of)) {
      const { predicate, object } = quad;
      const name = predicate.value.slice(SH.length);
      // Each message is about its own part, so none of them is right for the whole.
      if (name === "message") continue;
      const before = whole.get(name)?.object;
      if (!before || before.equals(object)) {
        whole.set(name, quad);
        continue;
      }
      const tighter = BOUNDS.get(name);
      if (tighter) {
        const current = Number(before.value);
        if (tighter(current, Number(object.value)) !== current) whole.set(name, quad);
      } else if (name === "in") {
        const [mine, theirs] = [lists[before.value] ?? [], lists[object.value] ?? []];
        const inside = (a: Term[], b: Term[]) => a.every((v) => b.some((w) => w.equals(v)));
        if (inside(theirs, mine)) whole.set(name, quad);
        else if (!inside(mine, theirs))
          throw new Error(`${path} has two lists of values, and neither is part of the other`);
      } else if (!["name", "description", "codeIdentifier"].includes(name))
        throw new Error(
          `${path} has two rules of the kind sh:${name}, which can't be put together`,
        );
    }
    const shape = blankNode() as Quad_Subject;
    for (const { predicate, object } of whole.values())
      store.addQuad(shape as never, predicate as NamedNode, object as never);
    return { shape, from, advice };
  });
}
