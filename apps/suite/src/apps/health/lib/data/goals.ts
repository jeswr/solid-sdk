// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { NS } from "@jeswr/suite-vocab";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { emptyHealthDocument, METRICS } from "../model";
import type { HealthStore } from "./metrics";

export const GOAL_KINDS = ["steps", "sleep"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
/** Daily targets in stored units (steps, seconds of sleep). A missing one was never set. */
export type Goals = Partial<Record<GoalKind, number>>;
export const GOAL_LIMITS = {
  steps: { min: 500, max: 100_000 },
  sleep: { min: 3600, max: 16 * 3600 },
} as const satisfies Record<GoalKind, { min: number; max: number }>;
export const validGoal = (kind: GoalKind, value: number) =>
  Number.isInteger(value) && value >= GOAL_LIMITS[kind].min && value <= GOAL_LIMITS[kind].max;

/** A schema:PropertyValue: the least a day's reading of one LOINC-coded measure should be. */
class GoalFields extends TermWrapper {
  get types() {
    return SetFrom.subjectPredicate(
      this,
      `${NS.RDF}type`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  set measure(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}propertyID`, value, NamedNodeFrom.string);
  }
  get minimum(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}minValue`, LiteralAs.number);
  }
  set minimum(value: number | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}minValue`, value, LiteralFrom.integer);
  }
  set unit(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}unitCode`, value, LiteralFrom.string);
  }
}
/** Goals share Health's owner-only, conditional writes, like the diary's own settings. */
export function createGoalStore(store: HealthStore) {
  const url = `${store.base}goals.ttl`;
  async function document() {
    try {
      return { ...(await store.read(url)), missing: false };
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404)
        return { document: emptyHealthDocument(), etag: null, missing: true };
      throw error;
    }
  }
  async function read(): Promise<Goals> {
    const loaded = await document();
    const goals: Goals = {};
    for (const kind of GOAL_KINDS) {
      const value = new GoalFields(`${url}#${kind}`, loaded.document, DataFactory).minimum;
      if (value !== undefined && validGoal(kind, value)) goals[kind] = value;
    }
    return goals;
  }
  async function save(goals: Goals): Promise<Goals> {
    for (const kind of GOAL_KINDS) {
      const value = goals[kind];
      if (value !== undefined && !validGoal(kind, value)) throw new TypeError("Invalid goal");
    }
    const loaded = await document();
    if (!loaded.missing && loaded.etag === null)
      throw new TypeError("Refresh your goals before saving");
    for (const kind of GOAL_KINDS) {
      const fields = new GoalFields(`${url}#${kind}`, loaded.document, DataFactory);
      const value = goals[kind];
      const set = value !== undefined;
      if (set) fields.types.add(`${NS.SCHEMA}PropertyValue`);
      else fields.types.delete(`${NS.SCHEMA}PropertyValue`);
      fields.measure = set ? `http://loinc.org/rdf/${METRICS[kind].code}` : undefined;
      fields.unit = set ? METRICS[kind].unitCode : undefined;
      fields.minimum = value;
    }
    await store.initialize();
    await store.write(
      url,
      loaded.document,
      loaded.missing ? { create: true } : { etag: loaded.etag as string },
    );
    return goals;
  }
  return { url, read, save };
}
