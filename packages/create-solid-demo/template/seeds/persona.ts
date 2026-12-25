/**
 * The demo persona fixture. To rename the persona, change three files together:
 *  1. `persona` in apps/tour/content/walkthrough.json (the card the tour renders);
 *  2. `personaName` and `personaIdentifier` below (the seeded data);
 *  3. packages/data-model/shapes/persona.ttl: `sh:in` pins the identifier and
 *     `sh:pattern` limits the form of the name.
 * Everything is deterministic: same seed, same output.
 */
import type { ShapeOverride } from "@jeswr/synthetic-rdf";
import { DataFactory } from "n3";
import { PERSONA_SHAPE_IRI, SCHEMA_ORG } from "@__CSD_SLUG__/data-model";

const { literal, namedNode } = DataFactory;

export const personaShape = namedNode(PERSONA_SHAPE_IRI);

/** Matches walkthrough.persona.name / the "Identifier" field. */
export const personaName = "Alex Sample";
export const personaIdentifier = "AS-0001";

/** Exact persona pins (an override REPLACES the property's full value set). */
export const personaOverride: ShapeOverride = {
  id: { fragment: "persona" },
  index: 0,
  shape: personaShape,
  values: {
    [`${SCHEMA_ORG}identifier`]: literal(personaIdentifier),
    [`${SCHEMA_ORG}name`]: literal(personaName),
  },
};
