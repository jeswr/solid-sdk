// AUTHORED-BY Claude Opus 5.6
/** Every relation that a figure can draw, each of them a statement in the flow. */
import { type Flow, localName, type Rules, type Step } from "./read.ts";

export interface Fact {
  /** The name of the relation. For most of them it is the property that states it. */
  readonly property: string;
  readonly from: string;
  readonly to: string;
  /** The words on the arrow, unless the figure has others. */
  readonly label: string;
  /** The verb in the text alternative. */
  readonly verb: string;
  /** Whose act this is. The arrow has the color of this entity. */
  readonly by?: string;
  /** Only some receivers ask for it. */
  readonly optional?: boolean;
  readonly strong?: boolean;
}

export const rowId = (step: string, part: string) => `${step} ${part}`;
export const signatureId = (step: string) => `${step} signature`;

const REFERENCE_WORDS: Record<string, [label: string, verb: string]> = {
  namesAgent: ["names", "names"],
  namesKey: ["names", "names"],
  namesAction: ["approves", "describes the action of"],
  limitedBy: ["within", "is limited by"],
  namesOffer: ["names", "names"],
  identifies: ["identifies", "identifies"],
  givesKey: ["gives its key", "gives the key"],
  refersTo: ["refers to", "refers to"],
};

export function flowFacts(flow: Flow): Fact[] {
  const facts: Fact[] = [];
  for (const entity of flow.entities) {
    for (const key of entity.keys)
      facts.push({
        property: "key",
        from: entity.id,
        to: key,
        label: "controls",
        verb: "controls",
        by: entity.id,
      });
    for (const other of entity.qualifies)
      facts.push({
        property: "qualifies",
        from: entity.id,
        to: other,
        label: "qualifies",
        verb: "qualifies",
        by: entity.id,
      });
    for (const other of entity.citesNumberIn)
      facts.push({
        property: "citesNumberIn",
        from: entity.id,
        to: other,
        label: "record\ncites number",
        verb: "cites in its records the number given by",
        by: entity.id,
      });
  }
  for (const document of flow.documents) {
    const by = document.issuer;
    if (document.signingKey)
      facts.push({
        property: "signingKey",
        from: document.signingKey,
        to: document.id,
        label: "signs",
        verb: "signs",
        ...(by && { by }),
      });
    for (const { property, target } of document.references) {
      const [label, verb] = REFERENCE_WORDS[property] ?? ["", property];
      facts.push({ property, from: document.id, to: target, label, verb, ...(by && { by }) });
    }
    for (const provider of document.canBeIssuedBy) {
      if (by)
        facts.push({
          property: "canBeIssuedBy",
          from: by,
          to: provider,
          label: "or passes\na face check",
          verb: "can instead pass a check by",
          by: provider,
          optional: true,
        });
      facts.push({
        property: "canBeIssuedBy",
        from: provider,
        to: document.id,
        label: "issues",
        verb: "can then issue, with its own key,",
        by: provider,
        optional: true,
      });
    }
  }
  for (const step of flow.steps) {
    const by = step.from;
    if (step.type === "Lookup" && step.from && step.to) {
      facts.push({
        property: "register",
        from: step.from,
        to: step.to,
        label: step.label,
        verb: "asks",
        by: step.from,
      });
      for (const listed of step.answerLists)
        facts.push({
          property: "answerLists",
          from: step.to,
          to: listed,
          label: "lists",
          verb: "lists",
        });
    }
    if (step.type === "ApprovalRequest" && step.to)
      for (const document of step.presents)
        facts.push({
          property: "presents",
          from: document,
          to: step.to,
          label: "is shown to",
          verb: "is shown, before the approval, to",
          ...(flow.documents.find((one) => one.id === document)?.issuer && {
            by: flow.documents.find((one) => one.id === document)?.issuer as string,
          }),
        });
    if (step.type !== "Message") continue;
    if (step.signingKey)
      facts.push({
        property: "signingKey",
        from: step.signingKey,
        to: signatureId(step.id),
        label: "signs",
        verb: "signs",
        ...(by && { by }),
      });
    if (step.to)
      facts.push({
        property: "recipient",
        from: step.id,
        to: step.to,
        label: "sent to",
        verb: "is sent to",
        ...(by && { by }),
        strong: true,
      });
    for (const vocabulary of flow.vocabularies)
      facts.push({
        property: "usesWordsOf",
        from: vocabulary.id,
        to: step.id,
        label: "defines the words used",
        verb: "defines the words used in",
      });
    for (const part of step.parts) {
      const issuer = (id: string) => flow.documents.find((one) => one.id === id)?.issuer;
      for (const [property, ids, label, verb] of [
        ["carries", part.carries, "", "travels in"],
        [
          "drawnFrom",
          part.drawnFrom.filter((id) => !part.carries.includes(id)),
          localName(part.part) === "terms" ? "sets" : "",
          "decides",
        ],
      ] as const)
        for (const id of ids)
          facts.push({
            property,
            from: id,
            to: rowId(step.id, part.part),
            label,
            verb,
            ...(issuer(id) && { by: issuer(id) as string }),
          });
    }
    if (step.completes) {
      facts.push({
        property: "completes",
        from: step.id,
        to: step.completes,
        // Sending it binds nobody (CM-6).
        label: "completes,\nonce admitted",
        verb: "completes, once the recipient admits it,",
        ...(by && { by }),
        strong: true,
      });
    }
  }
  for (const agreement of flow.agreements)
    for (const party of agreement.binds)
      facts.push({
        property: "binds",
        from: agreement.id,
        to: party,
        label: "binds",
        verb: "binds",
      });

  return facts;
}

/** The words for a thing in the text alternative. */
export function names(flow: Flow, rules: Rules): Map<string, string> {
  const parts = (step: Step) =>
    step.parts.map(
      (part) =>
        [
          rowId(step.id, part.part),
          `the part "${rules.parts.get(part.part)?.label ?? localName(part.part)}" of "${step.label}"`,
        ] as const,
    );
  return new Map([
    ...flow.entities.map((entity) => [entity.id, entity.label] as const),
    ...flow.keys,
    ...flow.documents.map((document) => [document.id, `"${document.label}"`] as const),
    ...flow.agreements.map((agreement) => [agreement.id, `"${agreement.label}"`] as const),
    ...flow.vocabularies.map((one) => [one.id, one.label] as const),
    ...flow.steps.flatMap((step) => [
      [step.id, `"${step.label}"`] as const,
      [signatureId(step.id), `the message "${step.label}"`] as const,
      ...parts(step),
    ]),
  ]);
}
