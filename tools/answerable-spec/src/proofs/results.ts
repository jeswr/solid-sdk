// AUTHORED-BY Claude Opus 5.6
import {
  DatasetWrapper,
  LiteralAs,
  LiteralFrom,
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
  /** The sentence that the result bears on, where it is not about all of it. */
  get statement() {
    return this.text("ofStatement");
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
  /** The premises, by their names in Lean, in order. */
  get premises() {
    const terms = SetFrom.subjectPredicate(this, `${ANS}underPremise`, node, TermFrom.instance);
    return [...terms].map((term) => term.value.slice(`${NS}premise/`.length)).sort();
  }
  /** The switches of `Rules` in Lean that the theorem needs, in order. */
  get rules() {
    return this.texts("usesRule");
  }
  get furtherConditions() {
    return this.texts("furtherCondition");
  }
  private texts(property: string) {
    const all = SetFrom.subjectPredicate(
      this,
      ANS + property,
      LiteralAs.string,
      LiteralFrom.string,
    );
    return [...all].sort();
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
