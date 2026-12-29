// AUTHORED-BY Claude Fable 5.2
/**
 * C4 "Which shape": the suite vocabulary's shapes shipped with the extension, used when the
 * SAI rung supplied none. No network: the shape text is bundled (class-shapes.generated.json,
 * projected from the federation sector SHACL and drift-tested against it) and parsed with
 * the same parser the SAI shapes go through.
 *
 * A class absent from the table keeps the type-only check. Every listed shape compiles in
 * shacl-lite with no unsupported constraint (pinned per shape in test/class-shapes.test.ts),
 * so a shipped shape never turns a target the type-only check would call `conforms` into
 * `unchecked`; it can only reject members that break one of the sector's MUSTs.
 */
import { parseRdfSync } from '@jeswr/fetch-rdf';
import generated from './class-shapes.generated.json';
import { BUFFERED_RDF_LIMITS } from './rdf-limits';
import type { ClassShape } from './shacl-lite';

/** Parsed once per worker lifetime; the stores are only ever read. */
const parsed = new Map<string, ClassShape>();

/** The classes with a shipped shape, exact IRIs only. */
export const SHIPPED_SHAPE_CLASSES: readonly string[] = generated.shapes.map(
  (entry) => entry.class,
);

export function shippedClassShape(classIRI: string): ClassShape | undefined {
  const cached = parsed.get(classIRI);
  if (cached) return cached;
  const entry = generated.shapes.find((candidate) => candidate.class === classIRI);
  if (!entry) return undefined;
  const iri = entry.shape;
  const shape = {
    iri,
    store: parseRdfSync(entry.ntriples, { ...BUFFERED_RDF_LIMITS, baseIRI: iri.split('#')[0] }),
  };
  parsed.set(classIRI, shape);
  return shape;
}
