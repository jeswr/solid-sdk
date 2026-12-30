// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  LiteralAs,
  RequiredFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { printIds } from "../ids.ts";
import type { Part } from "../model.ts";
import { ANS, NS, RDFS, SPECS } from "../names.ts";

const FILE = `${SPECS}/07-threat-model.md`;
/** The order in which a row names the clauses of Core, Decision Semantics and the layers. */
const CLAUSE_ORDER = ["CORE-E", "CORE-S", "CORE-IN", "CORE-OUT", "UNS"];

class Guarantee extends TermWrapper {
  get id() {
    return RequiredFrom.subjectPredicate(this, `${ANS}id`, LiteralAs.string);
  }
  get title() {
    return RequiredFrom.subjectPredicate(this, `${RDFS}label`, LiteralAs.string);
  }
  get statement() {
    return RequiredFrom.subjectPredicate(this, `${ANS}statement`, LiteralAs.string);
  }
  get testedBy() {
    return RequiredFrom.subjectPredicate(this, `${ANS}testedBy`, LiteralAs.string);
  }
  get clauses() {
    return this.named("reliesOnClause", "clause/");
  }
  get assumptions() {
    return this.named("restsOn", "assumption/");
  }
  private named(property: string, folder: string) {
    const terms = SetFrom.subjectPredicate(
      this,
      ANS + property,
      TermAs.instance(TermWrapper),
      TermFrom.instance,
    );
    return [...terms].map((term) => term.value.slice(NS.length + folder.length));
  }
}

class Guarantees extends DatasetWrapper {
  get all() {
    return this.instancesOf(`${ANS}Guarantee`, Guarantee);
  }
}

export function guaranteeRow(guarantee: Guarantee): string {
  const cells = [
    guarantee.id,
    `**${guarantee.title}.** ${guarantee.statement}`,
    printIds(guarantee.clauses, CLAUSE_ORDER),
    printIds(guarantee.assumptions, ["ASM"]),
    guarantee.testedBy,
  ];
  return `| ${cells.join(" | ")} |`;
}

/** Each guarantee in RDF is a row of section 6, letter for letter. */
const part: Part = {
  name: "guarantees",
  run(context) {
    const lines = new Set(context.read(FILE).split("\n"));
    const all = [...new Guarantees(context.data, DataFactory).all];
    return {
      findings: all
        .filter((guarantee) => !lines.has(guaranteeRow(guarantee)))
        .map((guarantee) => ({
          where: guarantee.id,
          what: `${FILE} has no such row: ${guaranteeRow(guarantee)}`,
        })),
      notes: [`${all.length} of 7 guarantees are in RDF`],
    };
  },
};
export default part;
