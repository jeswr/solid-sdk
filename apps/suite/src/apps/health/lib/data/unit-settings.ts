// AUTHORED-BY Claude Opus 5.6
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
import { UNIT_OPTIONS, UNIT_SETTINGS, type UnitSetting, type Units } from "../display-units";
import { type HealthDocument, METRICS } from "../model";
import { changeShard, type HealthStore, readShard } from "./metrics";

const FILE = "units.ttl";
const loinc = (code: string) => `http://loinc.org/rdf/${code}`;
/** What each unit is for: a LOINC-coded measure, or the distance of a workout. */
const MEASURED: Record<UnitSetting, string> = {
  weight: loinc(METRICS.weight.code),
  temperature: loinc(METRICS.temperature.code),
  glucose: loinc(METRICS.glucose.code),
  distance: `${NS.SCHEMA}distance`,
};
/** As UCUM writes them. */
const CODES: Partial<Record<Units[UnitSetting], string>> = {
  lb: "[lb_av]",
  st: "[stone_av]",
  mi: "[mi_i]",
};
const codeOf = (unit: Units[UnitSetting]) => CODES[unit] ?? unit;
/** A schema:PropertyValue: the unit that one measure is shown in. */
class UnitFields extends TermWrapper {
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
  get unit(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${NS.SCHEMA}unitCode`, LiteralAs.string);
  }
  set unit(value: string | undefined) {
    OptionalAs.object(this, `${NS.SCHEMA}unitCode`, value, LiteralFrom.string);
  }
}
/** The units somebody chose. A missing one follows their language. */
export async function loadUnits(store: HealthStore): Promise<Partial<Units>> {
  const found = await readShard(store, FILE);
  return found ? unitsIn(store.base, found.document) : {};
}
const fieldsOf = (base: string, document: HealthDocument, setting: UnitSetting) =>
  new UnitFields(`${base}${FILE}#${setting}`, document, DataFactory);
/** The choices in the document of a Health folder, `base`, that keeps them. */
export function unitsIn(base: string, document: HealthDocument): Partial<Units> {
  return Object.fromEntries(
    UNIT_SETTINGS.flatMap((setting) => {
      const code = fieldsOf(base, document, setting).unit;
      // A unit this version doesn't know leaves the choice to the language.
      const unit = UNIT_OPTIONS[setting].find((option) => codeOf(option) === code);
      return unit ? [[setting, unit]] : [];
    }),
  );
}
/** The settings to change, and no others. An undefined one follows the language again. */
export type UnitChanges = { readonly [Setting in UnitSetting]?: Units[Setting] | undefined };
/**
 * Kept with Health's owner-only, conditional writes, like the goals. Only what is in `changes` is
 * written, also when the file changed meanwhile, so that what another tab chose stays. Returns
 * every choice as it is saved now.
 */
export async function saveUnits(store: HealthStore, changes: UnitChanges): Promise<Partial<Units>> {
  let saved: Partial<Units> = {};
  await changeShard(store, FILE, (document) => {
    const changed = UNIT_SETTINGS.filter((setting) => Object.hasOwn(changes, setting));
    for (const setting of changed) {
      const fields = fieldsOf(store.base, document, setting);
      const unit = changes[setting];
      if (unit) fields.types.add(`${NS.SCHEMA}PropertyValue`);
      else fields.types.delete(`${NS.SCHEMA}PropertyValue`);
      fields.measure = unit && MEASURED[setting];
      fields.unit = unit && codeOf(unit);
    }
    saved = unitsIn(store.base, document);
    return changed.length > 0;
  });
  return saved;
}
