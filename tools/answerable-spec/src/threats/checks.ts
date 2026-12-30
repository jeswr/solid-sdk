// AUTHORED-BY Claude Opus 5.6
import {
  LiteralAs,
  OptionalFrom,
  RequiredFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import type { Block } from "../model.ts";
import { ANS, NS } from "../names.ts";
import { ARCHITECTURE, table } from "./render.ts";

class Guarantee extends TermWrapper {
  get id() {
    return RequiredFrom.subjectPredicate(this, `${ANS}id`, LiteralAs.string);
  }
}

class Check extends TermWrapper {
  get name() {
    return RequiredFrom.subjectPredicate(this, `${ANS}checkName`, LiteralAs.string);
  }
  /** The check that this one is the second part of. The table has one row for both. */
  get secondPartOf() {
    return OptionalFrom.subjectPredicate(this, `${ANS}secondPartOf`, TermAs.instance(TermWrapper));
  }
  get decides() {
    return RequiredFrom.subjectPredicate(this, `${ANS}decidesAgainst`, LiteralAs.string);
  }
  get supports() {
    return SetFrom.subjectPredicate(
      this,
      `${ANS}supportsGuarantee`,
      TermAs.instance(Guarantee),
      TermFrom.instance,
    );
  }
}

class CheckOrder extends TermWrapper {
  get checks() {
    const property = `${ANS}checkOrder`;
    return RequiredFrom.subjectPredicate(
      this,
      property,
      TermAs.list(this, property, TermAs.instance(Check), TermFrom.instance),
    );
  }
}

/** What each check decides against an adversary, in the order in which the gates run them. */
export function checkTable(data: Store): Block {
  const rows = ["Inbound", "Outbound"].flatMap((gate) =>
    [...new CheckOrder(`${NS}checks/${gate.toLowerCase()}`, data, DataFactory).checks]
      .filter((check) => !check.secondPartOf)
      .map((check, index) => [
        `${gate} ${index + 1}. ${check.name}`,
        check.decides,
        [...check.supports]
          .map(({ id }) => id)
          .sort()
          .join(", "),
      ]),
  );
  return {
    file: ARCHITECTURE,
    id: "threat-checks",
    text: table(["Check", "What it decides against the adversary", "Guarantee"], rows),
  };
}
