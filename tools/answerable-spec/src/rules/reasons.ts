// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import type { Finding } from "../model.ts";
import { ANS, NS, SKOS } from "../names.ts";

const SCHEMES = [`${NS}reason-codes`, `${NS}reason-codes/reference`];
const CODES = ["verdictReason", "replyReason", "recordReason"];

const values = (data: Store, subject: string, property: string) =>
  data.getObjects(subject, property, null).map((term) => term.value);

/** A rule and the cases it orders, at any depth. */
function withCases(data: Store, lists: ReturnType<Store["extractLists"]>, rule: string) {
  const rules = new Set([rule]);
  for (const each of rules)
    for (const list of values(data, each, `${ANS}orderedCases`))
      for (const entry of lists[list] ?? []) rules.add(entry.value);
  return rules;
}

/** The reason codes that a rule names itself: in its fields, verdicts, order and unnamed cases. */
function reasonsOf(data: Store, lists: ReturnType<Store["extractLists"]>, rule: string) {
  const cases = values(data, rule, `${ANS}orderedCases`).flatMap((list) => lists[list] ?? []);
  const nodes = [
    rule,
    ...data.getObjects(rule, `${ANS}checkVerdict`, null),
    ...cases.filter(({ termType }) => termType === "BlankNode"),
  ];
  const named = nodes.flatMap((node) =>
    CODES.flatMap((name) => data.getObjects(node, ANS + name, null)),
  );
  const ordered = values(data, rule, `${ANS}reasonOrder`).flatMap((list) => lists[list] ?? []);
  return new Set(
    [...named, ...ordered].flatMap((term) => values(data, term.value, `${SKOS}notation`)),
  );
}

/**
 * The rules state the reason codes that the clauses print. A code that a rule gives, and that no
 * clause linked to it prints, is a finding. A case of a rule counts as linked to the clauses of
 * that rule. The link stands on the clause (ans:formalisedBy) or on the rule (ans:clause). A code
 * that a clause prints and no rule linked to it gives is only listed, because that part of the
 * clause may be prose still. A rule that no numbered clause states quotes its sentence (ans:quotes)
 * from `prose`, the text of the documents with one space for each break.
 */
export function compareReasons(data: Store, rules: readonly string[], prose: string) {
  const lists = data.extractLists();
  const known = new Set(
    SCHEMES.flatMap((scheme) => data.getSubjects(`${SKOS}inScheme`, scheme, null)).flatMap((code) =>
      values(data, code.value, `${SKOS}notation`),
    ),
  );
  const own = new Set(rules);
  const texts = new Map<string, string[]>();
  const open: string[] = [];
  let printed = 0;
  for (const { subject, object: text } of data.getQuads(null, `${ANS}text`, null, null)) {
    const linked = [
      ...values(data, subject.value, `${ANS}formalisedBy`),
      ...data.getSubjects(`${ANS}clause`, subject, null).map((rule) => rule.value),
    ];
    if (!linked.some((link) => own.has(link))) continue;
    const reached = new Set(linked.flatMap((link) => [...withCases(data, lists, link)]));
    for (const rule of reached) texts.set(rule, [...(texts.get(rule) ?? []), text.value]);
    const given = new Set([...reached].flatMap((rule) => [...reasonsOf(data, lists, rule)]));
    for (const code of new Set(Array.from(text.value.matchAll(/`([a-z-]+)`/g), (m) => m[1] ?? "")))
      if (known.has(code)) {
        printed += 1;
        if (!given.has(code)) open.push(`${subject.value.split("/").at(-1)} ${code}`);
      }
  }
  const findings: Finding[] = [];
  for (const rule of rules)
    for (const quote of values(data, rule, `${ANS}quotes`)) {
      if (!prose.includes(quote))
        findings.push({ where: rule, what: `quotes "${quote}", which no document says` });
      texts.set(rule, [...(texts.get(rule) ?? []), quote]);
    }
  for (const rule of rules) {
    const clauses = texts.get(rule);
    if (!clauses) {
      findings.push({
        where: rule,
        what: "no clause is linked to this rule",
      });
      continue;
    }
    for (const code of reasonsOf(data, lists, rule))
      if (!clauses.some((text) => text.includes(`\`${code}\``)))
        findings.push({
          where: rule,
          what: `gives ${code}, which no clause linked to it and no sentence it quotes prints`,
        });
  }
  return { findings, printed, open };
}
