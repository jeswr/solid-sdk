// AUTHORED-BY Claude Opus 5.6
import { LiteralFrom, NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";

/** Fixture writer is independent of the migrator's readers and serializers. */
export class FixtureNode extends TermWrapper {
  iri(predicate: string, value: string): void {
    SetFrom.subjectPredicate(this, predicate, NamedNodeAs.string, NamedNodeFrom.string).add(value);
  }
  text(predicate: string, value: string): void {
    SetFrom.subjectPredicate(this, predicate, (term) => term.value, LiteralFrom.string).add(value);
  }
}
