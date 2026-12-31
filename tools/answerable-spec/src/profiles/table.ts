// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  LiteralAs,
  OptionalFrom,
  RequiredFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { ANS, DCTERMS, NS, RDFS, SKOS } from "../names.ts";

const TABLES = `${NS}table/profiles-`;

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

/** The table of profiles that one version of a layer document prints. */
class ProfileTable extends TermWrapper {
  /** The id of its block in the document, such as profiles-10. */
  get id() {
    return this.value.slice(`${NS}table/`.length);
  }
  get document() {
    return RequiredFrom.subjectPredicate(this, `${DCTERMS}isPartOf`, TermAs.instance(TermWrapper))
      .value;
  }
  get rows() {
    const property = `${ANS}rows`;
    const list = TermAs.list(this, property, TermAs.instance(Profile), TermFrom.instance);
    return [...RequiredFrom.subjectPredicate(this, property, list)];
  }
}

export class Profiles extends DatasetWrapper {
  get all() {
    return this.instancesOf(`${ANS}LayerProfile`, Profile);
  }
  /** The tables whose order of rows is in RDF, so that they can be written. */
  get tables() {
    return [...this.instancesOf(`${ANS}SpecTable`, ProfileTable)].filter(({ value }) =>
      value.startsWith(TABLES),
    );
  }
}

/** A row of the table of profiles, as the layer documents print it. */
export function profileRow(profile: Profile): string {
  const cells = [`\`${profile.id}\``, profile.name, profile.status, profile.buildsOn ?? ""];
  const row = [...cells, profile.maturity, `\`${profile.value}\``];
  return `|${row.map((cell) => (cell ? ` ${cell} ` : " ")).join("|")}|`;
}

/** A whole table of profiles, as the layer documents print it. */
export const profileTable = (rows: readonly Profile[]) =>
  [
    "| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |",
    "|---|---|---|---|---|---|",
    ...rows.map(profileRow),
  ].join("\n");

/** The rows of every table of profiles in a document. */
export function printedRows(text: string): string[] {
  const lines = text.split("\n");
  return lines.flatMap((line, start) => {
    if (!HEAD.test(line)) return [];
    const end = lines.findIndex((each, index) => index > start && !each.startsWith("|"));
    return lines.slice(start + 2, end === -1 ? undefined : end);
  });
}
