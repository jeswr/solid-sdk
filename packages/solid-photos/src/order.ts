// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6.2-Astra
import type { Quad } from "@rdfjs/types";
import { Store } from "n3";
import { DCT, EXIF, GEO, RDF_TYPE, SCHEMA } from "./vocab.js";

/**
 * Group quads by subject (first appearance order), then order each subject's quads by
 * predicate rank, stably. A consistent ordering for any dataset iteration order (pr531 F9).
 */
export function orderedQuads<Q extends Quad>(quads: Iterable<Q>, predicates: string[]): Q[] {
  const rank = new Map(predicates.map((predicate, index) => [predicate, index]));
  const position = (value: Q) => rank.get(value.predicate.value) ?? predicates.length;
  const groups = new Map<string, Q[]>();
  for (const value of quads) {
    const key = `${value.subject.termType}:${value.subject.value}`;
    const group = groups.get(key);
    if (group) group.push(value);
    else groups.set(key, [value]);
  }
  return [...groups.values()].flatMap((group) => group.sort((x, y) => position(x) - position(y)));
}

/** Keep the original facade's property and Turtle order after generated builds. */
export function orderedStore(dataset: Store, predicates: string[]): Store {
  return new Store(orderedQuads(dataset, predicates));
}

export const PHOTO_PREDICATE_ORDER = [
  RDF_TYPE,
  `${SCHEMA}duration`,
  ...["name", "description", "contentUrl", "thumbnailUrl"].map((name) => `${SCHEMA}${name}`),
  `${DCT}created`,
  `${DCT}modified`,
  `${SCHEMA}keywords`,
  ...[
    "make",
    "model",
    "lensModel",
    "focalLength",
    "fNumber",
    "exposureTime",
    "isoSpeedRatings",
    "orientation",
  ].map((name) => `${EXIF}${name}`),
  ...["width", "height", "dateCreated", "geo"].map((name) => `${SCHEMA}${name}`),
  `${GEO}lat`,
  `${GEO}long`,
];
