// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  LiteralAs,
  OptionalFrom,
  RequiredFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import type { Context } from "../model.ts";
import { ANS, NS } from "../names.ts";

const node = TermAs.instance(TermWrapper);

/** One `ans:ProofResult` of `formal/lean/results.ttl`. */
export class ProofResult extends TermWrapper {
  /** `G-1`, `G-5/1`, `TH-4`: the address of what the result is for, without its folder. */
  get address(): string {
    return this.one("resultFor")
      .slice(NS.length)
      .replace(/^[^/]*\//, "");
  }
  get status() {
    return this.one("proofStatus").slice(`${NS}proof-status/`.length);
  }
  get configuration() {
    return OptionalFrom.subjectPredicate(this, `${ANS}underConfiguration`, node)?.value;
  }
  get applies() {
    return OptionalFrom.subjectPredicate(this, `${ANS}appliesResult`, node)?.value;
  }
  get theorem() {
    return this.text("theorem");
  }
  get satisfiedBy() {
    return this.text("satisfiedBy");
  }
  /** The numbers of the assumptions, in order. */
  get assumptions() {
    const terms = SetFrom.subjectPredicate(this, `${ANS}underAssumption`, node, TermFrom.instance);
    return [...terms].map((term) => Number(term.value.split("ASM-")[1])).sort((a, b) => a - b);
  }
  private text(property: string) {
    return OptionalFrom.subjectPredicate(this, ANS + property, LiteralAs.string);
  }
  private one(property: string): string {
    return RequiredFrom.subjectPredicate(this, ANS + property, node).value;
  }
}

class Results extends DatasetWrapper {
  get all() {
    return this.instancesOf(`${ANS}ProofResult`, ProofResult);
  }
}

export const proofResults = (data: Context["data"]) =>
  [...new Results(data, DataFactory).all].sort((a, b) => (a.value < b.value ? -1 : 1));
