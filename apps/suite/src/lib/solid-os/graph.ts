// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

export const MEETING = "http://www.w3.org/ns/pim/meeting#";
export const meetingKind = {
  type: `${MEETING}Meeting`,
  path: "calendar/solid-os/meetings/",
  file: "index.ttl",
  fragment: "#this",
};
export const DC = "http://purl.org/dc/elements/1.1/";
export const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
export const XSD = "http://www.w3.org/2001/XMLSchema#";

export interface SolidOsFile {
  url: string;
  id: string;
  dataset: DatasetCore;
  etag: string | null;
}

/** The original terms stay in the document. Refuse an ambiguous field instead
 * of choosing a value and then clearing all of a writer's other values. */
export class Fields extends TermWrapper {
  values(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself);
  }

  one(predicate: string) {
    const values = this.values(predicate);
    if (values.size > 1) throw new Error("This field has more than one value.");
    return [...values][0];
  }

  iri(predicate: string) {
    const value = this.one(predicate);
    if (value?.termType !== "NamedNode") throw new Error("A link is missing.");
    return value.value;
  }

  text(predicate: string) {
    const value = this.one(predicate);
    if (value && value.termType !== "Literal") throw new Error("This field needs text.");
    return value?.value;
  }

  setText(predicate: string, text: string) {
    const old = this.one(predicate);
    if (old && old.termType !== "Literal") throw new Error("This field needs text.");
    const terms = this.values(predicate);
    terms.clear();
    terms.add(DataFactory.literal(text, old && (old.language || old.datatype)));
  }
}
