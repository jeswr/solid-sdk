// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2 (place-visit getters for stored stays)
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
  get latitude(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}latitude`, LiteralAs.number);
  }
  set latitude(value: number | undefined) {
    OptionalAs.object(this, `${SCHEMA}latitude`, value, LiteralFrom.double);
  }
  get longitude(): number | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}longitude`, LiteralAs.number);
  }
  set longitude(value: number | undefined) {
    OptionalAs.object(this, `${SCHEMA}longitude`, value, LiteralFrom.double);
  }
  get start(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}startTime`, LiteralAs.date);
  }
  set start(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}startTime`, value, LiteralFrom.dateTime);
  }
  get end(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, `${SCHEMA}endTime`, LiteralAs.date);
  }
  set end(value: Date | undefined) {
    OptionalAs.object(this, `${SCHEMA}endTime`, value, LiteralFrom.dateTime);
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
