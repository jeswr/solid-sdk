// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  LiteralAs,
  OptionalFrom,
  RequiredFrom,
  TermAs,
  TermWrapper,
} from "@rdfjs/wrapper";
import { ANS, DCTERMS, RDFS, SKOS } from "../names.ts";

const HEAD =
  /^\| (Proposed p|P)rofile \| Name \| Status \| Builds on \| Maturity of what it builds on \| IRI \|$/;

class Status extends TermWrapper {
  get label() {
    return RequiredFrom.subjectPredicate(this, `${SKOS}prefLabel`, LiteralAs.string);
  }
}

class Profile extends TermWrapper {
  get id() {
    return RequiredFrom.subjectPredicate(this, `${DCTERMS}identifier`, LiteralAs.string);
  }
  get name() {
    return RequiredFrom.subjectPredicate(this, `${RDFS}label`, LiteralAs.string);
  }
  get status() {
    return RequiredFrom.subjectPredicate(this, `${ANS}status`, TermAs.instance(Status)).label;
  }
  get buildsOn() {
    return OptionalFrom.subjectPredicate(this, `${ANS}buildsOn`, LiteralAs.string);
  }
  get maturity() {
    return RequiredFrom.subjectPredicate(this, `${ANS}maturity`, LiteralAs.string);
  }
}

export class Profiles extends DatasetWrapper {
  get all() {
    return this.instancesOf(`${ANS}LayerProfile`, Profile);
  }
}

/** A row of the table of profiles, as the layer documents print it. */
export function profileRow(profile: Profile): string {
  const cells = [`\`${profile.id}\``, profile.name, profile.status, profile.buildsOn ?? ""];
  const row = [...cells, profile.maturity, `\`${profile.value}\``];
  return `|${row.map((cell) => (cell ? ` ${cell} ` : " ")).join("|")}|`;
}

/** The rows of every table of profiles in a document. */
export function printedRows(text: string): string[] {
  const lines = text.split("\n");
  return lines.flatMap((line, start) => {
    if (!HEAD.test(line)) return [];
    const end = lines.findIndex((each, index) => index > start && !each.startsWith("|"));
    return lines.slice(start + 2, end === -1 ? undefined : end);
  });
}
