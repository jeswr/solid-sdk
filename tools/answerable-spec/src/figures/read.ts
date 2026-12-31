// AUTHORED-BY Claude Opus 5.6
/** A flow and a figure, read from the graph into plain values. No rule is applied here. */
import {
  DatasetWrapper,
  LiteralAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { domainKinds, isDomainKind } from "../flows/message-kinds.ts";
import { ANS, RDF, RDFS } from "../names.ts";

const property = (name: string) => (name.includes(":") ? name : ANS + name);

class Thing extends TermWrapper {
  things(name: string): Thing[] {
    const found = SetFrom.subjectPredicate(
      this,
      property(name),
      TermAs.instance(Thing),
      TermFrom.instance,
    );
    return [...found];
  }
  thing(name: string): Thing | undefined {
    return this.things(name)[0];
  }
  /** Sorted, so that nothing depends on the order of the files. */
  ids(name: string): string[] {
    return this.things(name)
      .map((thing) => thing.value)
      .sort();
  }
  id(name: string): string | undefined {
    return this.ids(name)[0];
  }
  text(name: string): string | undefined {
    return this.things(name)[0]?.value;
  }
  number(name: string): number | undefined {
    return OptionalFrom.subjectPredicate(this, property(name), LiteralAs.number);
  }
  list(name: string): Thing[] {
    const items: Thing[] = [];
    for (let at = this.thing(name); at && at.value !== `${RDF}nil`; at = at.thing(`${RDF}rest`)) {
      const item = at.thing(`${RDF}first`);
      if (item) items.push(item);
    }
    return items;
  }
  get label() {
    return this.text(`${RDFS}label`) ?? localName(this.value);
  }
  get types() {
    return this.ids(`${RDF}type`).map(localName);
  }
}

class Graph extends DatasetWrapper {
  all(type: string): Thing[] {
    return [...this.instancesOf(ANS + type, Thing)].sort((a, b) => (a.value < b.value ? -1 : 1));
  }
}

export const localName = (iri: string) =>
  iri.slice(Math.max(iri.lastIndexOf("/"), iri.lastIndexOf("#")) + 1);

export interface Named {
  readonly id: string;
  readonly label: string;
}

export interface Entity extends Named {
  readonly roles: readonly string[];
  readonly identifiers: readonly string[];
  readonly keys: readonly string[];
  readonly actsFor?: string;
  readonly qualifies: readonly string[];
  readonly citesNumberIn: readonly string[];
}

export interface Reference {
  /** The local name of the property, such as namesAgent. */
  readonly property: string;
  readonly target: string;
}

export interface Document extends Named {
  readonly type?: string;
  readonly issuer?: string;
  readonly signingKey?: string;
  readonly references: readonly Reference[];
  readonly canBeIssuedBy: readonly string[];
}

export interface Part {
  readonly part: string;
  readonly carries: readonly string[];
  readonly drawnFrom: readonly string[];
}

export type StepType =
  | "Message"
  | "ApprovalRequest"
  | "Approval"
  | "ApprovalCancellation"
  | "Lookup"
  | "Action";

export interface ApprovedAction {
  readonly id: string;
  /** Who would carry it out, also when it is described and is no step of the flow. */
  readonly by?: string;
  /** The kind of its message, when it is one. */
  readonly kind?: string;
}

export interface Step extends Named {
  readonly type?: StepType;
  /** Who sends, asks, answers, looks up or acts. */
  readonly from?: string;
  /** Who receives, is asked or is answered. A lookup is addressed to its register. */
  readonly to?: string;
  readonly kind?: string;
  readonly inReplyTo?: string;
  readonly namesAgreementFrom?: string;
  /** A deliberate absence of an intended recipient (CORE-M-2). */
  readonly unrestricted?: boolean;
  /** Unsigned outer part, kept separate from the signed rows. */
  readonly carriage?: readonly string[];
  readonly namesPrincipalOrOperator?: boolean;
  readonly names?: string;
  readonly signingKey?: string;
  readonly parts: readonly Part[];
  /** The actions that a question, an answer or a cancellation is about. */
  readonly forActions: readonly ApprovedAction[];
  /** The question that a cancellation closes. */
  readonly closes?: string;
  readonly approved: boolean;
  readonly produces: readonly string[];
  readonly presents: readonly string[];
  readonly reliesOn: readonly string[];
  readonly about: readonly string[];
  /** What the answer to a lookup lists. A question alone lists nothing. */
  readonly answerLists: readonly string[];
  readonly completes?: string;
}

export interface Agreement extends Named {
  readonly binds: readonly string[];
}

export interface Flow extends Named {
  readonly configuration?: string;
  readonly invented?: string;
  /** Profiles that this flow uses together, where no published configuration does. */
  readonly profiles: readonly string[];
  readonly domainKinds: ReadonlySet<string>;
  /** Accepted rules of a later version, which this flow follows in place of the registered ones. */
  readonly laterRules: readonly string[];
  readonly entities: readonly Entity[];
  readonly keys: ReadonlyMap<string, string>;
  readonly documents: readonly Document[];
  readonly steps: readonly Step[];
  readonly agreements: readonly Agreement[];
  readonly vocabularies: readonly Named[];
}

/** The parts of a message in the order of Core section 4.1, and what a kind or a document allows. */
export interface Rules {
  readonly parts: ReadonlyMap<string, { readonly label: string; readonly order: number }>;
  readonly kinds: ReadonlyMap<
    string,
    {
      readonly required: readonly string[];
      readonly unlessPublic: readonly string[];
      readonly domain: boolean;
      readonly allowed: readonly string[];
      readonly clauses: readonly string[];
    }
  >;
  readonly types: ReadonlyMap<
    string,
    {
      readonly label: string;
      readonly roles: readonly string[];
      readonly parts: readonly string[];
      readonly clauses: readonly string[];
    }
  >;
}

export interface Depiction {
  readonly of: string;
  readonly label?: string;
  readonly icon?: string;
  readonly color?: string;
  readonly note?: string;
  readonly identifier?: string;
  readonly lines: readonly string[];
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly beside: boolean;
  readonly parts: ReadonlyMap<string, string>;
}

export interface Wording {
  readonly property: string;
  readonly from: string;
  readonly to: string;
  readonly text: string;
}

export interface Figure extends Named {
  readonly name: string;
  readonly caption: string;
  readonly flow: string;
  readonly message?: string;
  /** The cases that the figure shows in place of a flow. */
  readonly cases: readonly string[];
  readonly height: number;
  readonly demonstrates: readonly string[];
  readonly depictions: readonly Depiction[];
  readonly wordings: readonly Wording[];
  readonly unsettled: readonly { from: string; to: string; text: string; why: string }[];
  /** Facts that the figure leaves out although it shows both ends. */
  readonly leavesOut: readonly (Pick<Wording, "property" | "from" | "to"> & {
    readonly part?: string;
  })[];
}

const REFERENCES = [
  "namesAgent",
  "namesKey",
  "namesAction",
  "limitedBy",
  "namesOffer",
  "identifies",
  "givesKey",
  "refersTo",
];
const STEP_TYPES: readonly StepType[] = [
  "Message",
  "ApprovalRequest",
  "Approval",
  "ApprovalCancellation",
  "Lookup",
  "Action",
];

function readStep(step: Thing): Step {
  const type = STEP_TYPES.find((name) => step.types.includes(`${name}Step`));
  const ends: Record<StepType, [string, string]> = {
    Message: ["sender", "recipient"],
    ApprovalRequest: ["agent", "approver"],
    Approval: ["approver", "agent"],
    ApprovalCancellation: ["agent", "approver"],
    Lookup: ["asker", "register"],
    Action: ["agent", ""],
  };
  const [from, to] = type ? ends[type] : ["", ""];
  const [question] = type === "ApprovalCancellation" ? step.things("refersTo") : [];
  return {
    id: step.value,
    label: step.label,
    ...(type && { type }),
    ...optional("from", from ? step.id(from) : undefined),
    ...optional("to", to ? step.id(to) : undefined),
    ...optional("kind", step.id("kind")),
    ...optional("inReplyTo", step.id("inReplyTo")),
    ...optional("namesAgreementFrom", step.id("namesAgreementFrom")),
    unrestricted: step.text("unrestrictedAudience") === "true",
    carriage: step.ids("carriage"),
    namesPrincipalOrOperator: !!(step.id("principal") || step.id("operator")),
    ...optional("names", step.id("names")),
    ...optional("signingKey", step.id("signingKey")),
    forActions: step.things("forAction").map((action) => ({
      id: action.value,
      ...optional("by", action.id("sender") ?? action.id("agent")),
      ...optional("kind", action.id("kind")),
    })),
    ...optional("closes", question?.value),
    ...optional("completes", step.id("completes")),
    parts: step.things("part").map((part) => ({
      part: part.ids("messagePart").length === 1 ? (part.id("messagePart") ?? "") : "",
      carries: part.ids("carries"),
      drawnFrom: part.ids("drawnFrom"),
    })),
    approved: step.text("approved") === "true",
    produces: step.ids("produces"),
    presents: step.ids("presents"),
    reliesOn: step.ids("reliesOn"),
    about: step.ids("about"),
    answerLists: step.ids("answerLists"),
  };
}

/** An optional property that is left out when it has no value. */
function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

/** The documents that the steps of a flow, or each other, point to. */
function readDocuments(steps: readonly Thing[]): Document[] {
  const found = new Map<string, Document>();
  const visit = (thing: Thing) => {
    if (found.has(thing.value) || !thing.types.includes("Document")) return;
    const exact = REFERENCES.flatMap((name) =>
      thing.ids(name).map((target) => ({ property: name, target })),
    );
    found.set(thing.value, {
      id: thing.value,
      label: thing.label,
      ...optional("type", thing.id("documentType")),
      ...optional("issuer", thing.id("issuer")),
      ...optional("signingKey", thing.id("signingKey")),
      references: exact.filter(
        ({ property: name, target }) =>
          name !== "refersTo" ||
          !exact.some((one) => one.property !== name && one.target === target),
      ),
      canBeIssuedBy: thing.ids("canBeIssuedBy"),
    });
    for (const name of REFERENCES) for (const next of thing.things(name)) visit(next);
  };
  for (const step of steps) {
    for (const name of ["produces", "presents", "reliesOn", "about"])
      for (const thing of step.things(name)) visit(thing);
    for (const part of step.things("part"))
      for (const name of ["carries", "drawnFrom"])
        for (const thing of part.things(name)) visit(thing);
  }
  return [...found.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

export function readFlows(data: Store): Map<string, Flow> {
  const flows = new Graph(data, DataFactory).all("Flow").map((flow): Flow => {
    const steps = flow.list("steps");
    // The order in which a flow names its entities means nothing, so the first to act comes first.
    const entities = flow.things("entity").sort((a, b) => (a.value < b.value ? -1 : 1));
    return {
      id: flow.value,
      label: flow.label,
      ...optional("configuration", flow.id("configuration")),
      ...optional("invented", flow.text("invented")),
      laterRules: flow.ids("followsLaterRule"),
      profiles: flow.ids("assumesProfile"),
      domainKinds: domainKinds(data, flow.value),
      entities: entities.map((entity) => ({
        id: entity.value,
        label: entity.label,
        roles: entity.ids("role"),
        identifiers: entity.ids("identifier"),
        keys: entity.ids("key"),
        ...optional("actsFor", entity.id("actsFor")),
        qualifies: entity.ids("qualifies"),
        citesNumberIn: entity.ids("citesNumberIn"),
      })),
      keys: new Map(
        entities.flatMap((entity) => entity.things("key").map((key) => [key.value, key.label])),
      ),
      documents: readDocuments(steps),
      steps: steps.map(readStep),
      agreements: steps.flatMap((step) =>
        step
          .things("completes")
          .map((thing) => ({ id: thing.value, label: thing.label, binds: thing.ids("binds") })),
      ),
      vocabularies: flow
        .things("usesWordsOf")
        .map((thing) => ({ id: thing.value, label: thing.label })),
    };
  });
  return new Map(flows.map((flow) => [flow.id, flow]));
}

export function readRules(data: Store): Rules {
  const graph = new Graph(data, DataFactory);
  const kinds = new Set(
    [...data.getSubjects(`${ANS}requiresPart`, null, null)].map((term) => term.value),
  );
  const thing = (id: string) => new Thing(DataFactory.namedNode(id), data, DataFactory);
  return {
    parts: new Map(
      graph
        .all("MessagePart")
        .map((part) => [part.value, { label: part.label, order: part.number("partOrder") ?? 0 }]),
    ),
    kinds: new Map(
      [...kinds].map((id) => {
        const kind = thing(id);
        const required = kind.ids("requiresPart");
        const unlessPublic = kind.ids("requiresPartUnlessPublic");
        return [
          id,
          {
            required,
            unlessPublic,
            domain: isDomainKind(data, id),
            allowed: [...required, ...unlessPublic, ...kind.ids("optionalPart")],
            clauses: kind.ids("statedBy").map(localName),
          },
        ];
      }),
    ),
    types: new Map(
      graph.all("DocumentType").map((type) => [
        type.value,
        {
          label: type.label,
          roles: type.ids("signedByRole"),
          parts: type.ids("mayTravelIn"),
          clauses: type.ids("statedBy").map(localName),
        },
      ]),
    ),
  };
}

export function readFigures(data: Store): Figure[] {
  return new Graph(data, DataFactory).all("Figure").map((figure) => ({
    id: figure.value,
    name: localName(figure.value),
    label: figure.label,
    caption: figure.text("caption") ?? "",
    flow: figure.id("drawsFlow") ?? "",
    ...optional("message", figure.id("drawsMessage")),
    cases: figure.list("drawsCases").map((one) => one.value),
    height: figure.number("height") ?? 0,
    demonstrates: figure.ids("demonstrates").map(localName),
    depictions: figure.list("depicts").map((one) => ({
      of: one.id("depictionOf") ?? "",
      ...optional("label", one.text(`${RDFS}label`)),
      ...optional("icon", one.text("icon")),
      ...optional("color", one.text("color")),
      ...optional("note", one.text("note")),
      ...optional("identifier", one.text("identifierText")),
      ...optional("x", one.number("atX")),
      ...optional("y", one.number("atY")),
      ...optional("width", one.number("boxWidth")),
      lines: one.text("words")?.split("\n") ?? [],
      beside: one.text("nameBeside") === "true",
      parts: new Map(
        one
          .things("partText")
          .map((part) => [part.id("messagePart") ?? "", part.text("words") ?? ""]),
      ),
    })),
    wordings: figure.things("wording").map((one) => ({
      property: localName(one.id("ofFact") ?? ""),
      from: one.id("arrowFrom") ?? "",
      to: one.id("arrowTo") ?? "",
      text: one.text("words") ?? "",
    })),
    leavesOut: figure.things("leavesOut").map((one) => ({
      ...optional("part", one.id("inPart")),
      property: localName(one.id("ofFact") ?? ""),
      from: one.id("arrowFrom") ?? "",
      to: one.id("arrowTo") ?? "",
    })),
    unsettled: figure.things("unsettled").map((one) => ({
      from: one.id("arrowFrom") ?? "",
      to: one.id("arrowTo") ?? "",
      text: one.text("words") ?? "",
      why: one.text(`${RDFS}comment`) ?? "",
    })),
  }));
}
