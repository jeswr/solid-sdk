// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2 (place-visit reader for stored stays)
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
} from "@rdfjs/wrapper";
import { ExerciseAction, PodThing, SCHEMA } from "../core/vocab.js";

export class PlaceVisit extends PodThing {
  set address(value: string | undefined) {
    OptionalAs.object(this, `${SCHEMA}address`, value, LiteralFrom.string);
  }
  set latitude(value: number | undefined) {
    OptionalAs.object(this, `${SCHEMA}latitude`, value, LiteralFrom.double);
  }
  set longitude(value: number | undefined) {
    OptionalAs.object(this, `${SCHEMA}longitude`, value, LiteralFrom.double);
  }
  set start(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}startTime`, value, LiteralFrom.dateTime);
  }
  set end(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}endTime`, value, LiteralFrom.dateTime);
  }
  /**
   * What a stored visit holds, for reconciling stays: start and end (epoch milliseconds),
   * latitude and longitude. `NaN` for a value that is absent; a malformed literal throws.
   */
  stored(): [start: number, end: number, latitude: number, longitude: number] {
    const time = (term: string) =>
      OptionalFrom.subjectPredicate(this, `${SCHEMA}${term}`, LiteralAs.date)?.getTime();
    const degrees = (term: string) =>
      OptionalFrom.subjectPredicate(this, `${SCHEMA}${term}`, LiteralAs.number);
    return [
      time("startTime") ?? Number.NaN,
      time("endTime") ?? Number.NaN,
      degrees("latitude") ?? Number.NaN,
      degrees("longitude") ?? Number.NaN,
    ];
  }
}
export class FitDay extends ExerciseAction {
  get metrics(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${SCHEMA}additionalProperty`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
export class FitMetric extends PodThing {
  set measurement(value: number) {
    OptionalAs.object(this, `${SCHEMA}value`, value, LiteralFrom.double);
  }
  set unit(value: string) {
    OptionalAs.object(this, `${SCHEMA}unitText`, value, LiteralFrom.string);
  }
}
