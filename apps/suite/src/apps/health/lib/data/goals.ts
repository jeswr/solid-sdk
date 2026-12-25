// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import { emptyHealthDocument, METRICS, mentions, type Precondition } from "../model";
import type { HealthStore } from "./metrics";

export const GOAL_KINDS = ["steps", "sleep", "weight"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
/** Daily minimums in steps and seconds, and a target weight in kilograms. */
export type Goals = Partial<Record<GoalKind, number>>;
export const GOAL_LIMITS = {
  steps: { min: 500, max: 100_000 },
  sleep: { min: 3600, max: 16 * 3600 },
} as const satisfies Record<Exclude<GoalKind, "weight">, { min: number; max: number }>;
export const validGoal = (kind: GoalKind, value: number) =>
  kind === "weight"
    ? Number.isFinite(value) && value > 0
    : Number.isInteger(value) && value >= GOAL_LIMITS[kind].min && value <= GOAL_LIMITS[kind].max;

/** Goals with the stored version they were read from, which a save must still find there. */
export interface StoredGoals {
  goals: Goals;
  /** Null when the server gave no version, so the goals can't safely be replaced. */
  version: Precondition | null;
}
const measure = (kind: GoalKind) => `http://loinc.org/rdf/${METRICS[kind].code}`;
/** A schema:PropertyValue for a LOINC-coded measure. A target weight is a single
 * value, with no implication that a higher or lower weight is better. */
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
  get weightTarget() {
    return (
      OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}propertyID`, NamedNodeAs.string) ===
        measure("weight") &&
      OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}unitCode`, LiteralAs.string) ===
        METRICS.weight.unitCode
    );
  }
  get target(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}value`, LiteralAs.number);
  }
  set target(value: number | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}value`, value, LiteralFrom.double);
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
  async function load(): Promise<StoredGoals> {
    const loaded = await document();
    const goals: Goals = {};
    for (const kind of GOAL_KINDS) {
      const fields = new GoalFields(`${url}#${kind}`, loaded.document, DataFactory);
      const value =
        kind === "weight" ? (fields.weightTarget ? fields.target : undefined) : fields.minimum;
      if (value !== undefined && validGoal(kind, value)) goals[kind] = value;
    }
    return {
      goals,
      version: loaded.missing ? { create: true } : loaded.etag ? { etag: loaded.etag } : null,
    };
  }
  const read = async (): Promise<Goals> => (await load()).goals;
  /** Refused (412) when the goals are no longer the version that was shown, whoever changed them. */
  async function save(goals: Goals, version: StoredGoals["version"]): Promise<Goals> {
    for (const kind of GOAL_KINDS) {
      const value = goals[kind];
      if (value !== undefined && !validGoal(kind, value)) throw new TypeError("Invalid goal");
    }
    if (!version) throw new TypeError("Refresh your goals before saving");
    const loaded = await document();
    for (const kind of GOAL_KINDS) {
      const fields = new GoalFields(`${url}#${kind}`, loaded.document, DataFactory);
      const value = goals[kind];
      const set = value !== undefined;
      if (kind === "weight" && !fields.weightTarget) {
        if (!set) continue;
        if (mentions(loaded.document, fields.value))
          throw new TypeError("The weight goal uses an unknown measure or unit");
      }
      if (set) fields.types.add(`${NS.SCHEMA}PropertyValue`);
      else fields.types.delete(`${NS.SCHEMA}PropertyValue`);
      fields.measure = set ? measure(kind) : undefined;
      fields.unit = set ? METRICS[kind].unitCode : undefined;
      if (kind === "weight") fields.target = value;
      else fields.minimum = value;
    }
    await store.initialize();
    await store.write(url, loaded.document, version);
    return goals;
  }
  return { url, load, read, save };
}
