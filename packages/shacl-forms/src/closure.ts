// AUTHORED-BY Claude Opus 5.5
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { compileForm } from "./compile.js";
import { LIMIT, RDF, RDFS, SH, termId } from "./rdf.js";
import { FormAdmissionError, type FormModel } from "./types.js";

/** Links from a shape description to another description the form reads. */
const FOLLOWED = new Set([`${SH}property`, `${SH}node`, `${SH}group`, `${SH}declare`]);

/**
 * Compile one shape of a larger shapes graph (a federation sector file, say) without
 * admitting every other shape in it. `compileForm` admits a graph whole, so one
 * unsupported construct anywhere rejects every form in the file (pr549 F12).
 *
 * The slice is the shape's own description: every quad about the shape, its property
 * shapes, nested `sh:node` shapes, groups and `sh:declare` entries, every blank node they
 * reach (RDF lists, `sh:in` cells), the labels of IRI `sh:in` members, and the
 * `rdf:type`/`rdfs:subClassOf*` chain of every subject in the slice, so the implicit
 * class-target check sees the same hierarchy as in the whole graph. The slice is then
 * compiled with `compileForm`, under all its rules and limits.
 *
 * Fail-closed rules the slice must not weaken:
 * - Any quad the slice reads that lives in a named graph rejects (`named graph`), as in
 *   `compileForm`.
 * - A shape outside the slice whose target can select what the form writes rejects
 *   (`competing class target`), as `compileForm` does on a whole graph (pr549 F13): a
 *   `sh:targetClass` naming a written class, a `sh:targetSubjectsOf`/`sh:targetObjectsOf`
 *   naming a field path, any `sh:targetNode`, or a written class that is itself a shape.
 *   The form would otherwise report `valid` for data the full shapes graph rejects.
 * - The slice is bounded by the same quad limit as `compileForm`.
 */
export function compileShape(shapes: DatasetCore, shapeIri: string): FormModel {
  const reject = (component: string, subject = shapeIri, reason?: string): never => {
    throw new FormAdmissionError(component, subject, reason);
  };
  if (!isSafeAbsoluteIri(shapeIri)) reject("shape", shapeIri, "expected a safe absolute shape IRI");
  const slice = new Store();
  const seen = new Set<string>();
  const add = (q: Quad): void => {
    if (q.graph.termType !== "DefaultGraph") reject("named graph", q.subject.value);
    slice.add(DataFactory.quad(q.subject, q.predicate, q.object));
    if (slice.size > LIMIT.quads) reject("graph limit");
  };
  const quadsOf = (subject: Term, predicate: Term | null = null): Quad[] => {
    const out: Quad[] = [];
    for (const q of shapes.match(subject, predicate, null, null)) {
      out.push(q);
      if (out.length > LIMIT.quads) reject("graph limit", subject.value);
    }
    return out;
  };
  const queue: Term[] = [DataFactory.namedNode(shapeIri)];
  const types: Term[] = [];
  while (queue.length > 0) {
    const subject = queue.pop() as Term;
    const id = termId(subject);
    if (seen.has(id)) continue;
    seen.add(id);
    for (const q of quadsOf(subject)) {
      add(q);
      if (q.predicate.value === `${RDF}type`) types.push(q.object);
      if (
        q.object.termType === "BlankNode" ||
        (q.object.termType === "NamedNode" &&
          (FOLLOWED.has(q.predicate.value) ||
            ((q.predicate.value === `${SH}in` || q.predicate.value === `${RDF}rest`) &&
              q.object.value !== `${RDF}nil`)))
      )
        queue.push(q.object);
      // Option labels: compileForm reads rdfs:label on IRI members of sh:in lists.
      if (q.predicate.value === `${RDF}first` && q.object.termType === "NamedNode")
        for (const label of quadsOf(q.object, DataFactory.namedNode(`${RDFS}label`))) add(label);
    }
  }
  // The type hierarchy of every described subject, for the implicit class-target check.
  const classes = new Set<string>();
  while (types.length > 0) {
    const type = types.pop() as Term;
    const id = termId(type);
    if (classes.has(id)) continue;
    classes.add(id);
    for (const q of quadsOf(type, DataFactory.namedNode(`${RDFS}subClassOf`))) {
      add(q);
      types.push(q.object);
    }
  }
  const form = compileForm(slice, shapeIri);
  // Mirror compileForm's competing-target rule (pr549 F13) against the shapes left out of
  // the slice: a shape there whose target can select a node or value the form writes
  // would be enforced by a full SHACL validator but never by this form.
  const written = new Set<string>();
  const paths = new Set<string>();
  const claim = (model: FormModel, linked?: string): void => {
    if (model.targetClass) paths.add(`${RDF}type`);
    for (const type of [model.targetClass, linked]) if (type) written.add(type);
    for (const field of model.fields) {
      if (field.maxCount === 0) continue;
      paths.add(field.path);
      if (field.hasClass) paths.add(`${RDF}type`);
      if (field.form) claim(field.form, field.hasClass);
    }
  };
  claim(form);
  const outside = (q: Quad): boolean =>
    !seen.has(termId(q.subject)) || q.graph.termType !== "DefaultGraph";
  const scan = (predicate: string, selects: (object: Term) => boolean): void => {
    let reads = 0;
    for (const q of shapes.match(null, DataFactory.namedNode(SH + predicate), null, null)) {
      if (++reads > LIMIT.quads) reject("graph limit");
      if (outside(q) && selects(q.object))
        reject("competing class target", q.subject.value, `another shape's sh:${predicate}`);
    }
  };
  const named = (set: Set<string>) => (object: Term) =>
    object.termType !== "NamedNode" || set.has(object.value);
  scan("targetClass", named(written));
  scan("targetSubjectsOf", named(paths));
  scan("targetObjectsOf", named(paths));
  // The form's subjects are chosen by the caller, so any outside sh:targetNode may name one.
  scan("targetNode", () => true);
  // SHACL-AF custom/SPARQL targets and sh:targetWhere can select anything; compileForm's
  // closed admission rejects them, so an outside shape carrying one fails closed too.
  scan("target", () => true);
  scan("targetWhere", () => true);
  // An outside shape that is itself a written class targets that class implicitly.
  for (const type of written) {
    const node = DataFactory.namedNode(type);
    if (seen.has(termId(node))) continue;
    for (const q of quadsOf(node))
      if (
        q.predicate.value.startsWith(SH) ||
        (q.predicate.value === `${RDF}type` && q.object.value.startsWith(SH))
      )
        reject("competing class target", type, "a shape is also the written class");
  }
  return form;
}
