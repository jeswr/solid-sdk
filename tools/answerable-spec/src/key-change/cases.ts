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
import { ANS, RDFS } from "../names.ts";

/** The case of an agent that changes its key, as `formal/key-change/` describes it. */
class Node extends TermWrapper {
  get label() {
    return RequiredFrom.subjectPredicate(this, `${RDFS}label`, LiteralAs.string);
  }
  protected text(property: string) {
    return RequiredFrom.subjectPredicate(this, ANS + property, LiteralAs.string);
  }
  protected time(property: string) {
    return RequiredFrom.subjectPredicate(this, ANS + property, LiteralAs.date).getTime();
  }
  protected optionalTime(property: string) {
    return OptionalFrom.subjectPredicate(this, ANS + property, LiteralAs.date)?.getTime();
  }
  protected flag(property: string) {
    return RequiredFrom.subjectPredicate(this, ANS + property, LiteralAs.boolean);
  }
  protected address(property: string) {
    return RequiredFrom.subjectPredicate(this, ANS + property, TermAs.instance(TermWrapper)).value;
  }
  protected texts(property: string) {
    return SetFrom.subjectPredicate(this, ANS + property, LiteralAs.string, LiteralFrom.string);
  }
}

class KeyEntry extends Node {
  get key() {
    return this.text("keyName");
  }
  get of() {
    return this.address("keyOf");
  }
  get from() {
    return this.time("validFrom");
  }
  covers(at: number) {
    return this.time("validFrom") <= at && at < this.time("validUntil");
  }
}

class KeyView extends Node {
  get entries() {
    const instance = TermAs.instance(KeyEntry);
    return SetFrom.subjectPredicate(this, `${ANS}holdsEntry`, instance, TermFrom.instance);
  }
  get blocked() {
    return this.texts("blocksKey");
  }
  /** From when on the source says something else, where the case has that. */
  get replaced() {
    return this.optionalTime("replacedAt");
  }
}

class Mandate extends Node {
  get agent() {
    return this.address("namesAgent");
  }
  get key() {
    return this.text("namesKey");
  }
  covers(at: number) {
    return this.time("validFrom") <= at && at < this.time("validUntil");
  }
}

class Status extends Node {
  get withdrawn() {
    return this.flag("isWithdrawn");
  }
}

export class KeyCase extends Node {
  get number() {
    return RequiredFrom.subjectPredicate(this, `${ANS}caseNumber`, LiteralAs.number);
  }
  get comment() {
    return RequiredFrom.subjectPredicate(this, `${RDFS}comment`, LiteralAs.string);
  }
  get sender() {
    return this.address("sentAs");
  }
  get signer() {
    return this.address("reallyFrom");
  }
  get key() {
    return this.text("signedWithKey");
  }
  get sent() {
    return this.time("sentAt");
  }
  get received() {
    return this.time("receivedAt");
  }
  get decided() {
    return this.time("decidedAt");
  }
  get resumed() {
    return this.optionalTime("resumedAt");
  }
  get asked() {
    return this.time("keysAskedAt");
  }
  get usableUntil() {
    return this.time("keysUsableUntil");
  }
  get statusMade() {
    return this.time("statusMadeAt");
  }
  get mandate() {
    return RequiredFrom.subjectPredicate(this, `${ANS}showsMandate`, TermAs.instance(Mandate));
  }
  get view() {
    return RequiredFrom.subjectPredicate(this, `${ANS}underView`, TermAs.instance(KeyView));
  }
  get status() {
    return RequiredFrom.subjectPredicate(this, `${ANS}underStatus`, TermAs.instance(Status));
  }
  get theorem() {
    return this.text("relatedTheorem");
  }
  /** What the graph states, without the address before the code. */
  stated(rule: Rule) {
    return this.address(`${rule}Result`).replace(/^.*\//, "");
  }
}

export class BindingRule extends Node {
  get proposed() {
    return this.flag("proposed");
  }
  get statement() {
    return this.text("statement");
  }
}

export class KeyChange extends DatasetWrapper {
  get cases() {
    const cases = [...this.instancesOf(`${ANS}KeyCase`, KeyCase)];
    return cases.sort((a, b) => a.number - b.number);
  }
  get rules() {
    return [...this.instancesOf(`${ANS}BindingRule`, BindingRule)];
  }
}

export type Rule = "published" | "proposed";
export const ACCEPTED = "authority-valid";

/**
 * What keeps the evidence of a case from being used for its decision. Every case is an action with
 * lasting effect, so its status answer is made after the receipt, or after the message was resumed.
 */
export function evidenceFaults(c: KeyCase): string[] {
  const since = c.resumed ?? c.received;
  const replaced = c.view.replaced;
  return [
    !(c.sent <= c.received && c.received <= since && since <= c.decided) &&
      "its times are not in order",
    !(c.asked <= c.decided && c.decided < c.usableUntil) &&
      "its answer about keys may not be used when it is decided",
    replaced !== undefined && c.asked >= replaced && "its answer about keys was replaced before",
    !(since <= c.statusMade && c.statusMade <= c.decided) &&
      "its status answer is not one made for this decision",
  ].filter((fault) => fault !== false);
}

/** The reason of the first check that fails, or `authority-valid`. */
export function judge(c: KeyCase, rule: Rule): string {
  const { view, mandate, status } = c;
  // Inbound integrity: the key at the time of first receipt (ID-5).
  const holders = [...view.entries].filter((entry) => entry.key === c.key);
  if (view.blocked.has(c.key) || !holders.some((entry) => entry.covers(c.received)))
    return "unknown-key";
  if (!holders.some((entry) => entry.of === c.sender && entry.covers(c.received)))
    return "sender-key-mismatch";
  // Inbound mandate: the agent and its key, the dates, and the status.
  if (mandate.agent !== c.sender) return "representation-invalid";
  if (rule === "published" && mandate.key !== c.key) return "representation-invalid";
  if (!mandate.covers(c.decided)) return "representation-expired";
  if (status.withdrawn) return "mandate-withdrawn";
  return ACCEPTED;
}

/** One row of the table: the case and what each rule gives. */
export function caseRow(c: KeyCase): string {
  const honest = c.signer === c.mandate.agent;
  const cell = (rule: Rule) => {
    const result = c.stated(rule);
    if (result !== ACCEPTED) return `Refused: \`${result}\``;
    return honest ? "Accepted" : "**Accepted, and is not the agent**";
  };
  return `| ${c.number} | ${c.comment} | ${cell("published")} | ${cell("proposed")} | \`${c.theorem}\` |`;
}
