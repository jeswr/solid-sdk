// AUTHORED-BY Claude Opus 5.6
/**
 * Rules about more than one value at a time: one property compared with another, how many of several
 * properties are given, a condition, and a count of values of one kind. The generator reads these as
 * Concord writes them, so they are copied, except for what a binding changes. A construct that is not
 * one of Concord's is refused.
 */
import type { NamedNode, Quad, Quad_Object, Quad_Subject, Term } from "@rdfjs/types";
import { DataFactory, type Store, type Writer } from "n3";
import type { FieldBinding } from "./shapes.ts";

const SH = "http://www.w3.org/ns/shacl#";
const { namedNode } = DataFactory;
type Said = { predicate: NamedNode; object: Quad_Object };

const COMPARISONS = ["lessThan", "lessThanOrEquals", "equals", "disjoint"];
const QUALIFIED = ["qualifiedValueShape", "qualifiedMinCount", "qualifiedMaxCount"];
/** What a rule's alternatives are made of. */
const PARTS = new Set([
  ...["path", "property", "or", "xone", "minCount", "maxCount", "in", "minInclusive"],
  ...["maxInclusive", ...QUALIFIED],
]);
const ABOUT = new Set(["name", "description", "codeIdentifier", "message", "targetClass"]);

export function fieldRules(
  store: Store,
  writer: Writer,
  /** The binding of a property a rule is about; throws if it can't be in one. */
  bound: (cls: string, path: string, where: string) => Partial<FieldBinding>,
) {
  const lists = store.extractLists();
  const of = (subject: Term) => store.getQuads(subject, null, null, null) as Quad[];
  const name = (predicate: Term) =>
    predicate.value.startsWith(SH) ? predicate.value.slice(SH.length) : predicate.value;
  const say = (rule: string, object: Quad_Object): Said => ({
    predicate: namedNode(SH + rule),
    object,
  });
  /** The generator keeps one message, so a rule with several gives the English one, or the first. */
  const message = (subject: Term): Said[] => {
    const all = store.getObjects(subject, namedNode(`${SH}message`), null);
    all.sort((a, b) => (language(a) < language(b) ? -1 : 1));
    const best = all.find((m) => /^(en(-|$)|$)/.test(language(m))) ?? all[0];
    return best ? [say("message", best as Quad_Object)] : [];
  };
  const language = (term: Term) => (term.termType === "Literal" ? term.language : "");

  const property = (shape: Term, cls: string): Quad_Object => {
    const says = new Map<string, Quad_Object>();
    for (const { predicate, object } of of(shape)) {
      const rule = name(predicate);
      // Keeping one of two would lose the other without a word. Only the texts can be many.
      if (says.has(rule) && !["name", "description", "message"].includes(rule))
        throw new Error(`A rule of ${cls} has more than one ${rule}`);
      says.set(rule, object as Quad_Object);
    }
    const path = says.get("path");
    if (path?.termType !== "NamedNode") throw new Error(`A rule of ${cls} has no plain path`);
    const where = `A rule of ${cls}`;
    const field = bound(cls, path.value, where);
    const out: Said[] = [say("path", path)];
    const kinds = COMPARISONS.filter((kind) => says.has(kind));
    for (const rule of says.keys())
      if (![...ABOUT, ...COMPARISONS, ...QUALIFIED, "path", "severity"].includes(rule))
        throw new Error(`${where} uses ${rule}, which the code generator can't take`);
    if (kinds.length === 1 && !QUALIFIED.some((rule) => says.has(rule))) {
      const other = says.get(kinds[0] as string) as Quad_Object;
      bound(cls, other.value, where);
      out.push(say(kinds[0] as string, other));
    } else if (!kinds.length && says.has("qualifiedValueShape")) {
      const target = says.get("qualifiedValueShape") as Term;
      const [only, ...rest] = of(target);
      const kind = only && name(only.predicate);
      if (!only || rest.length || !["class", "datatype", "nodeKind"].includes(kind ?? ""))
        throw new Error(`${where} counts values of a kind the code generator can't take`);
      let test = say(kind as string, only.object as Quad_Object);
      if (kind === "class" && field.separate) {
        // Its class is in another file. Enough links is as much as can be asked here; "at most"
        // would count links to other things too.
        if (says.has("qualifiedMaxCount"))
          throw new Error(
            `${where} limits how many ${only.object.value} there are, but ${path.value} is bound as separate, so their class can't be seen`,
          );
        test = say("nodeKind", namedNode(`${SH}IRI`));
      }
      out.push(say("qualifiedValueShape", writer.blank([test]) as unknown as Quad_Object));
      for (const count of QUALIFIED.slice(1)) {
        const n = says.get(count);
        if (n) out.push(say(count, n as Quad_Object));
      }
    } else throw new Error(`${where} says more than one thing about ${path.value}`);
    const severity = says.get("severity");
    if (severity) out.push(say("severity", severity as Quad_Object));
    out.push(...message(shape));
    return writer.blank(out) as unknown as Quad_Object;
  };

  const copy = (subject: Term, cls: string, where: string): Said[] => {
    const path = store.getObjects(subject, namedNode(`${SH}path`), null)[0];
    if (path) bound(cls, path.value, where);
    return of(subject).map(({ predicate, object }) => {
      const rule = name(predicate);
      if (!PARTS.has(rule))
        throw new Error(`${where} uses ${predicate.value}, which the code generator can't take`);
      const items = lists[object.value];
      if (items)
        return say(
          rule,
          writer.list(
            items.map((item) =>
              item.termType === "BlankNode"
                ? (writer.blank(copy(item, cls, where)) as unknown as Quad_Object)
                : (item as Quad_Object),
            ),
          ) as unknown as Quad_Object,
        );
      return say(
        rule,
        object.termType === "BlankNode"
          ? (writer.blank(copy(object, cls, where)) as unknown as Quad_Object)
          : (object as Quad_Object),
      );
    });
  };

  return {
    isRuleProperty: (shape: Term) =>
      of(shape).some((q) => [...COMPARISONS, "qualifiedValueShape"].includes(name(q.predicate))),
    isRuleShape: (shape: Term) => of(shape).some((q) => ["or", "xone"].includes(name(q.predicate))),
    property,
    /** What a rule's own node shape says, apart from its class. */
    node: (shape: Quad_Subject, cls: string): Said[] => {
      const out: Said[] = [];
      const where = `The rule ${shape.value}`;
      for (const { predicate, object } of of(shape)) {
        const rule = name(predicate);
        if (rule === "severity") out.push(say(rule, object as Quad_Object));
        else if (rule === "or" || rule === "xone") {
          const parts = lists[object.value] ?? [];
          if (parts.length < 2) throw new Error(`${where} has fewer than two alternatives`);
          out.push(
            say(
              rule,
              writer.list(
                parts.map((part) => writer.blank(copy(part, cls, where)) as unknown as Quad_Object),
              ) as unknown as Quad_Object,
            ),
          );
        } else if (!ABOUT.has(rule) && object.value !== `${SH}NodeShape`)
          throw new Error(`${where} uses ${predicate.value}, which the code generator can't take`);
      }
      return [...out, ...message(shape)];
    },
    /** Every node of a rule, so that nothing of it counts as unread. */
    termsOf: (shape: Term): string[] => {
      const seen = new Set<string>();
      const visit = (term: Term) => {
        if (seen.has(term.value)) return;
        seen.add(term.value);
        for (const { object } of of(term)) {
          for (const item of lists[object.value] ?? []) visit(item);
          if (object.termType === "BlankNode") visit(object);
        }
      };
      visit(shape);
      return [...seen];
    },
  };
}
