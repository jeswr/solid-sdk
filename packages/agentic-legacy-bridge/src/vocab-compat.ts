// AUTHORED-BY Claude Opus 5.5
/**
 * Dual-read of the agentic namespace (sst-ild.12 phase 1).
 *
 * The minted namespace has two spellings: the legacy `https://w3id.org/jeswr/agentic#` (still
 * the WRITE namespace, {@link AGENTIC}) and the canonical `https://jeswr.org/ns/agentic#`. Every
 * record parser runs its parsed dataset through {@link normalizeAgenticDataset} first, so a record
 * written in either spelling reads the same, and every `AGENTIC_*` lookup keeps matching.
 *
 * Rules:
 *  - This is for INTERPRETATION only. Never run it over a graph or document before hashing or
 *    verifying it: a hash or signature is checked over what was received.
 *  - Fail closed on an alias conflict: when one subject carries an agentic predicate under both
 *    spellings with different object sets, the record is ambiguous (for example a legacy
 *    `proposalStatus` Pending beside a canonical `proposalStatus` Confirmed). A reader that picked
 *    either side could be steered, so the whole record is rejected (`undefined`).
 *  - Only the two exact `#` bases are re-spelled; other `https://w3id.org/jeswr/` IRIs (the
 *    a2a-rdf extension, spec URLs) are untouched. Literals and blank nodes are untouched.
 */

import type {
  DatasetCore,
  NamedNode,
  Quad_Graph,
  Quad_Object,
  Quad_Predicate,
  Quad_Subject,
  Term,
} from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { CANONICAL_AGENTIC_NS, LEGACY_AGENTIC_NS, writeSpellingAgenticIri } from "./vocab.js";

const { namedNode, quad } = DataFactory;

function isAgenticIri(value: string): boolean {
  return value.startsWith(LEGACY_AGENTIC_NS) || value.startsWith(CANONICAL_AGENTIC_NS);
}

/** A collision-free identity key for a term (JSON of its distinguishing fields). */
function termKey(term: Term): string {
  if (term.termType === "Literal") {
    return JSON.stringify([term.termType, term.value, term.datatype.value, term.language]);
  }
  if (term.termType === "Quad") {
    // A quoted triple has an empty `value`; key it by its parts so two differ.
    return JSON.stringify([
      term.termType,
      termKey(term.subject),
      termKey(term.predicate),
      termKey(term.object),
      termKey(term.graph),
    ]);
  }
  return JSON.stringify([term.termType, term.value]);
}

function respell<T extends Term>(term: T): T | NamedNode {
  if (term.termType !== "NamedNode") return term;
  const value = writeSpellingAgenticIri(term.value);
  return value === term.value ? term : namedNode(value);
}

/**
 * Return a new `n3.Store` holding `dataset` with every agentic NamedNode (subject, predicate,
 * object or graph position) re-spelled in the write namespace, or `undefined` on an alias
 * conflict. Pure and synchronous; the input is not mutated. Identical statements under both
 * spellings collapse to one quad.
 */
export function normalizeAgenticDataset(dataset: DatasetCore): Store | undefined {
  const out = new Store();
  // subject id -> write-spelled predicate -> spelling (the raw predicate IRI) -> object ids
  const seen = new Map<string, Map<string, Map<string, Set<string>>>>();

  for (const q of dataset) {
    const subject = respell(q.subject) as Quad_Subject;
    const predicate = respell(q.predicate) as Quad_Predicate;
    const object = respell(q.object) as Quad_Object;
    const graph = respell(q.graph) as Quad_Graph;

    if (isAgenticIri(q.predicate.value)) {
      // Keyed by subject only (not graph): stricter, a conflict across graphs also fails closed.
      const subjectId = termKey(subject);
      let byPredicate = seen.get(subjectId);
      if (byPredicate === undefined) {
        byPredicate = new Map();
        seen.set(subjectId, byPredicate);
      }
      let bySpelling = byPredicate.get(predicate.value);
      if (bySpelling === undefined) {
        bySpelling = new Map();
        byPredicate.set(predicate.value, bySpelling);
      }
      let objects = bySpelling.get(q.predicate.value);
      if (objects === undefined) {
        objects = new Set();
        bySpelling.set(q.predicate.value, objects);
      }
      objects.add(termKey(object));
    }

    out.addQuad(quad(subject, predicate, object, graph));
  }

  for (const byPredicate of seen.values()) {
    for (const bySpelling of byPredicate.values()) {
      if (bySpelling.size < 2) continue;
      const [first, ...rest] = [...bySpelling.values()];
      if (first === undefined) continue;
      for (const other of rest) {
        if (other.size !== first.size) return undefined;
        for (const id of other) if (!first.has(id)) return undefined;
      }
    }
  }
  return out;
}
