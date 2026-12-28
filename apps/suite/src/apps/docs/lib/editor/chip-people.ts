// AUTHORED-BY Claude Opus 5.6
import { type ChipRef, chipIri } from "@jeswr/suite-sdk/chips";
import type { Node } from "@tiptap/pm/model";

/** The people linked in a document, as `htmlChipRefs` finds them in its HTML. */
export function chipPeople(document: Node): ChipRef[] {
  const people: ChipRef[] = [];
  document.descendants(({ type, attrs }) => {
    const iri = String(attrs.iri);
    if (type.name === "chip" && attrs.kind === "person" && chipIri(iri))
      people.push({ iri, kind: "person", label: String(attrs.label) });
  });
  return people;
}
