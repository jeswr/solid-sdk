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
import { METRICS } from "../model";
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
  if (!found) return {};
  return Object.fromEntries(
    UNIT_SETTINGS.flatMap((setting) => {
      const code = new UnitFields(`${store.base}${FILE}#${setting}`, found.document, DataFactory)
        .unit;
      // A unit this version doesn't know leaves the choice to the language.
      const unit = UNIT_OPTIONS[setting].find((option) => codeOf(option) === code);
      return unit ? [[setting, unit]] : [];
    }),
  );
}
/** Kept with Health's owner-only, conditional writes, like the goals. */
export async function saveUnits(store: HealthStore, units: Partial<Units>): Promise<void> {
  await changeShard(store, FILE, (document) => {
    for (const setting of UNIT_SETTINGS) {
      const fields = new UnitFields(`${store.base}${FILE}#${setting}`, document, DataFactory);
      const unit = units[setting];
      if (unit) fields.types.add(`${NS.SCHEMA}PropertyValue`);
      else fields.types.delete(`${NS.SCHEMA}PropertyValue`);
      fields.measure = unit && MEASURED[setting];
      fields.unit = unit && codeOf(unit);
    }
    return true;
  });
}
