// AUTHORED-BY Claude Opus 5.6
/** A figure of one message: what it shows, what it may not show, and what it leaves out. */
import { checksOf } from "./checks.ts";
import { flowFacts, names, rowId, signatureId } from "./facts.ts";
import { type Fault, flowFaults, MANDATE_NAMES_AGENT } from "./flow-rules.ts";
import { type IconName, isIcon } from "./icons.ts";
import {
  type Depiction,
  type Entity,
  type Figure,
  type Flow,
  localName,
  type Rules,
} from "./read.ts";
import { type Layout, layoutScene, type SceneArrow, type SceneNode } from "./scene.ts";
import { layoutSequence } from "./sequence.ts";
import { isSignerColor, type Medium, type SignerColor, signerColors, svg } from "./svg.ts";

export interface DrawnFigure {
  /** A figure with a fault is not published. Its drawing helps to find a fault in the layout. */
  readonly faults: readonly Fault[];
  readonly svg?: Readonly<Record<Medium, string>>;
  readonly markdown?: string;
}

const ROLE_ICONS: Readonly<Record<string, IconName>> = {
  Principal: "user-round",
  Agent: "bot",
  Register: "library-big",
  Source: "landmark",
};
const TYPE_ICONS: Readonly<Record<string, IconName>> = {
  Mandate: "scroll-text",
  Approval: "circle-check",
  Credential: "id-card",
  Statement: "file-text",
  Offer: "file-text",
};

/** What a figure says about an entity, with the usual icon and a color where it says nothing. */
export interface Look {
  readonly icon: IconName;
  readonly color: SignerColor;
  readonly label: string;
}

function looks(figure: Figure, flow: Flow, faults: Fault[]): Map<string, Look> {
  const chosen = new Map(figure.depictions.map((one) => [one.of, one]));
  const signers = new Set([
    ...flow.documents.flatMap((one) => [one.issuer, ...one.canBeIssuedBy]),
    ...flow.steps.filter((step) => step.type === "Message").map((step) => step.from),
  ]);
  const taken = new Set(figure.depictions.flatMap((one) => (one.color ? [one.color] : [])));
  const free = signerColors.filter(
    (color) => !["grey", "ink"].includes(color) && !taken.has(color),
  );
  const found = new Map<string, Look>();
  for (const entity of flow.entities) {
    const one = chosen.get(entity.id);
    // An agent that the figure leaves out signs in the color of the party that it acts for.
    const usual = () =>
      chosen.has(entity.id) || !chosen.size
        ? (free.shift() ?? "")
        : chosen.get(entity.actsFor ?? "")?.color;
    const color = one?.color ?? (signers.has(entity.id) ? (usual() ?? "grey") : "grey");
    if (!isSignerColor(color))
      faults.push({
        what: `${entity.label} has the color "${color}", which the tool lacks`,
        clauses: [],
      });
    const role = entity.roles.map(localName).find((name) => ROLE_ICONS[name]);
    const icon = one?.icon ?? ROLE_ICONS[role ?? ""] ?? "globe";
    if (!isIcon(icon))
      faults.push({
        what: `${entity.label} has the icon "${icon}", which the tool lacks`,
        clauses: [],
      });
    found.set(entity.id, {
      icon: isIcon(icon) ? icon : "globe",
      color: isSignerColor(color) ? color : "grey",
      label: one?.label ?? entity.label,
    });
  }
  // The color says whose key signs, so two signers in one figure cannot share one.
  const shown = flow.entities.filter((one) => signers.has(one.id) && chosen.has(one.id));
  for (const [index, one] of shown.entries())
    for (const other of shown.slice(index + 1))
      if (found.get(one.id)?.color === found.get(other.id)?.color)
        faults.push({
          what: `${one.label} and ${other.label} both sign and have one color`,
          clauses: [],
        });
  return found;
}

/** Everything in a flow that a figure can show, by its address. */
function things(flow: Flow): Set<string> {
  return new Set([
    ...flow.entities.map((one) => one.id),
    ...flow.keys.keys(),
    ...flow.documents.map((one) => one.id),
    ...flow.steps.map((one) => one.id),
    ...flow.agreements.map((one) => one.id),
    ...flow.vocabularies.map((one) => one.id),
  ]);
}

interface Picture {
  readonly layout: Layout & { readonly width: number };
  readonly said: readonly string[];
  readonly omitted: readonly string[];
  readonly optional: boolean;
}

function messageScene(
  figure: Figure,
  flow: Flow,
  rules: Rules,
  look: ReadonlyMap<string, Look>,
  faults: Fault[],
): Picture | undefined {
  const step = flow.steps.find((one) => one.id === figure.message);
  if (step?.type !== "Message") {
    faults.push({ what: "the message that it draws is not a message of its flow", clauses: [] });
    return undefined;
  }
  const unsigned = !step.from && !step.signingKey;
  const self = step.from && step.from === step.to;
  const audience = step.unrestricted ? " for anyone" : self ? " to self" : "";
  const shown = new Map(figure.depictions.map((one) => [one.of, one]));
  if (!shown.has(step.id)) {
    faults.push({ what: "it does not place the message that it draws", clauses: [] });
    return undefined;
  }
  const entity = (id: string | undefined): Entity | undefined =>
    flow.entities.find((one) => one.id === id);
  /** An agent that the figure leaves out is drawn as the party that it acts for. */
  const standsFor = (id: string) => {
    if (shown.has(id)) return id;
    const actsFor = entity(id)?.actsFor;
    return actsFor && shown.has(actsFor) ? actsFor : undefined;
  };
  const colorOf = (id: string | undefined): SignerColor =>
    look.get((id && standsFor(id)) ?? id ?? "")?.color ?? "grey";

  // A document in the message needs its signer in the figure, or nobody can see who answers for it.
  for (const document of flow.documents)
    if (shown.has(document.id) && !(document.issuer && standsFor(document.issuer)))
      faults.push({
        what: `it shows "${document.label}" and not who signed it`,
        clauses: ["CORE-M-6"],
      });

  const nodes: SceneNode[] = [];
  for (const one of figure.depictions) {
    const at = { x: one.x ?? 0, y: one.y ?? 0 };
    if (one.x === undefined || one.y === undefined)
      faults.push({ what: `it does not say where ${localName(one.of)} stands`, clauses: [] });
    const own = entity(one.of);
    const found = look.get(one.of);
    const document = flow.documents.find((item) => item.id === one.of);
    const pick = (usual: IconName): IconName => {
      if (one.icon && !isIcon(one.icon))
        faults.push({ what: `it has the icon "${one.icon}", which the tool lacks`, clauses: [] });
      return one.icon && isIcon(one.icon) ? one.icon : usual;
    };
    const label = one.label;
    if (own && found) {
      if (one.identifier && !own.identifiers.some((iri) => matches(iri, one.identifier as string)))
        faults.push({
          what: `it shows ${own.label} as "${one.identifier}", which is none of the identifiers in the flow`,
          clauses: ["ID-1"],
        });
      nodes.push({
        type: "party",
        id: one.of,
        at,
        icon: found.icon,
        color: found.color,
        label: found.label,
        beside: one.beside,
        ...(one.note && { note: one.note }),
        ...(one.identifier && { identifier: one.identifier }),
      });
    } else if (flow.keys.has(one.of)) {
      const owner = flow.entities.find((item) => item.keys.includes(one.of));
      nodes.push({
        type: "key",
        id: one.of,
        at,
        icon: "key-round",
        color: colorOf(owner?.id),
        label: label ?? flow.keys.get(one.of) ?? "",
      });
    } else if (document) {
      nodes.push({
        type: "document",
        id: one.of,
        at,
        icon: pick(TYPE_ICONS[localName(document.type ?? "")] ?? "file-text"),
        color: colorOf(document.issuer),
        label: label ?? document.label,
        lines: one.lines,
        width: one.width ?? 180,
        sealed: true,
      });
    } else if (one.of === step.id) {
      nodes.push(messageNode(one, at));
    } else if (things(flow).has(one.of)) {
      const plain = [...flow.agreements, ...flow.vocabularies].find((item) => item.id === one.of);
      nodes.push({
        type: "party",
        id: one.of,
        at,
        icon: pick(flow.agreements.some((item) => item.id === one.of) ? "handshake" : "book-open"),
        color: flow.agreements.some((item) => item.id === one.of) ? "ink" : "grey",
        label: label ?? plain?.label ?? "",
        beside: one.beside,
        ...(one.note && { note: one.note }),
      });
    }
  }

  function messageNode(one: Depiction, at: { x: number; y: number }): SceneNode {
    const present = new Set(step?.parts.map((part) => part.part));
    const order = [...rules.parts]
      .filter(([id]) => one.parts.has(id) || present.has(id))
      .sort(([, a], [, b]) => a.order - b.order);
    for (const [id, part] of order)
      if (present.has(id) && !one.parts.has(id))
        faults.push({
          what: `it leaves out the part "${part.label}" of the message`,
          clauses: ["CORE-M-1"],
        });
      else if (!present.has(id) && !/^None\b/.test(one.parts.get(id) ?? ""))
        faults.push({
          what: `it shows a part "${part.label}" that the message lacks`,
          clauses: ["CORE-M-4"],
        });
    const sender = look.get(step?.from ?? "");
    return {
      type: "message",
      id: one.of,
      at,
      icon: "mail",
      color: sender?.color ?? "grey",
      label: one.label ?? step?.label ?? "",
      width: one.width ?? 218,
      rows: order.map(([id, part]) => ({
        id: rowId(one.of, id),
        name:
          localName(id) === "header" ? `Header${audience}` : part.label.replace(" and quality", ""),
        text: one.parts.get(id) ?? "",
      })),
      signature: {
        id: signatureId(one.of),
        icon: unsigned ? "globe" : "pen-line",
        text: unsigned
          ? "Unsigned public request"
          : `Signed by ${(sender?.label ?? "nobody").replace(/^The /, "the ")}`,
      },
    };
  }

  const drawable = new Set(
    nodes.flatMap((node) =>
      node.type === "message"
        ? [node.id, node.signature.id, ...node.rows.map((row) => row.id)]
        : [node.id],
    ),
  );
  const words = names(flow, rules);
  const arrows: SceneArrow[] = [];
  const said: string[] = [];
  if (unsigned) said.push(`This is an unsigned public request${audience}`);
  else if (step.unrestricted) said.push("This message is for anyone");
  else if (self) said.push("The sender addresses this message to itself");
  const omitted: string[] = [];
  const usedWordings = new Set<unknown>();
  const usedOmissions = new Set<unknown>();
  let optional = false;
  for (const fact of flowFacts(flow)) {
    const sentence = `${words.get(fact.from)} ${fact.verb} ${words.get(fact.to)}`;
    const same = (one: { property: string; from: string; to: string }) =>
      one.property === fact.property && one.from === fact.from && one.to === fact.to;
    // One omission can name a whole message. It then covers each part that the document goes into.
    const left = figure.leavesOut.filter((one) =>
      same({
        ...one,
        to: one.part
          ? rowId(one.to, one.part)
          : fact.to.startsWith(`${one.to} `)
            ? fact.to
            : one.to,
      }),
    );
    for (const one of left) usedOmissions.add(one);
    // A key that is not shown signs as the party that holds it.
    const holder = (id: string) =>
      flow.keys.has(id) && !shown.has(id)
        ? standsFor(flow.entities.find((one) => one.keys.includes(id))?.id ?? "")
        : undefined;
    const from = drawable.has(fact.from) ? fact.from : (holder(fact.from) ?? standsFor(fact.from));
    const to = drawable.has(fact.to) ? fact.to : standsFor(fact.to);
    if (left.length || !from || !to || from === to) {
      omitted.push(sentence);
      continue;
    }
    const wording = figure.wordings.find(same);
    if (wording) usedWordings.add(wording);
    const viaAgent =
      (fact.property === "recipient" && to !== fact.to) ||
      (fact.property === "key" && from !== fact.from);
    const usual = !viaAgent
      ? fact.label
      : fact.property === "key"
        ? "its agent\ncontrols"
        : `${fact.label},\nvia its agent`;
    arrows.push({
      from,
      to,
      label: wording?.text ?? usual,
      color: fact.by ? colorOf(fact.by) : "grey",
      kind: fact.optional ? "alternative" : "fact",
      ...(fact.strong && { strong: true }),
    });
    said.push(sentence);
    optional ||= !!fact.optional;
  }
  for (const one of figure.wordings)
    if (!usedWordings.has(one))
      faults.push({
        what: `it has words for an arrow "${one.property}" from ${localName(one.from)} to ${localName(one.to)}, and the flow states no such thing`,
        clauses: [],
      });
  for (const one of figure.leavesOut)
    if (!usedOmissions.has(one))
      faults.push({
        what: `it leaves out "${one.property}" from ${localName(one.from)} to ${localName(one.to)}, and the flow states no such thing`,
        clauses: [],
      });
  for (const one of figure.unsettled) {
    if (!drawable.has(one.from) || !drawable.has(one.to) || !one.why) {
      faults.push({
        what: "it has an arrow outside the specifications without two ends and a reason",
        clauses: [],
      });
      continue;
    }
    arrows.push({ from: one.from, to: one.to, label: one.text, color: "ink", kind: "outside" });
    said.push(
      `The specifications leave open, for ${words.get(one.from)} and ${words.get(one.to)}: ${one.text.replaceAll("\n", " ")}`,
    );
  }
  // A thing of the flow that is missing is named, except what a message of its own would show.
  for (const id of things(flow))
    if (!shown.has(id) && !flow.steps.some((one) => one.id === id))
      omitted.push(`${words.get(id)}`);
  // Finding the way for the arrows takes most of the time, and a faulty figure isn't published.
  if (faults.length) return undefined;
  const layout = layoutScene(nodes, arrows, figure.height);
  return { layout: { ...layout, width: 800 }, said, omitted, optional };
}

/** "LEI 7H6..." stands for an address that ends with the same number, whatever the scheme. */
function matches(iri: string, printed: string): boolean {
  const number = printed.split(" ").at(-1) ?? "";
  return iri === printed || iri.toLowerCase().endsWith(`:${number.toLowerCase()}`);
}

export function drawFigure(
  figure: Figure,
  flows: ReadonlyMap<string, Flow>,
  rules: Rules,
  orderFaults: (flow: string) => readonly Fault[],
): DrawnFigure {
  const flow = flows.get(figure.flow);
  if (!flow) return { faults: [{ what: "it draws a flow that no graph describes", clauses: [] }] };
  const faults: Fault[] = [...flowFaults(flow, rules), ...orderFaults(flow.id)];
  const known = things(flow);
  const twice = new Set<string>();
  for (const one of figure.depictions) {
    if (!known.has(one.of))
      faults.push({ what: `it shows ${localName(one.of)}, which is not in the flow`, clauses: [] });
    if (twice.has(one.of))
      faults.push({ what: `it shows ${localName(one.of)} twice`, clauses: [] });
    twice.add(one.of);
  }
  const look = looks(figure, flow, faults);
  const picture = figure.message
    ? messageScene(figure, flow, rules, look, faults)
    : layoutSequence(figure, flow, rules, look, faults);
  if (picture)
    faults.push(
      ...picture.layout.problems.map((what) => ({ what: `layout: ${what}`, clauses: [] })),
    );
  if (!picture) return { faults };
  const description = `${picture.said.join(". ")}.`;
  const caption = captionOf(figure, flow, picture);
  const whole = { ...picture.layout, title: figure.label, description };
  return {
    faults,
    svg: { screen: svg(whole, "screen"), print: svg(whole, "print") },
    markdown: pageOf(figure, flow, caption, picture),
  };
}

function captionOf(figure: Figure, flow: Flow, picture: Picture): string {
  return [
    figure.caption,
    "The color of a document shows whose key signs it, and the color of an arrow shows who acts.",
    picture.optional &&
      "The dashed arrows show a second possible issuer of the mandate: an identity provider checks the person and issues it with its own key, on their instruction (profile mandate-credential).",
    figure.unsettled.length && "A dotted arrow asks what the specifications do not settle yet.",
    flow.laterRules.includes(MANDATE_NAMES_AGENT) &&
      "The mandate names the agent by its identifier, as in version 0.2 of the profile, which is accepted and not yet in the registry. Version 0.1 names its key.",
    flow.invented && `The scenario is invented. ${flow.invented}`,
  ]
    .filter(Boolean)
    .join(" ");
}

function configurationOf(flow: Flow): string {
  if (flow.configuration) return `<${flow.configuration}>`;
  if (!flow.profiles.length) return "None named.";
  return `None that is published. The flow uses these profiles together, which is proposed: ${flow.profiles.map((id) => `<${id}>`).join(", ")}.`;
}

const bullets = (lines: readonly string[]) => lines.map((line) => `- ${line}`);

function pageOf(figure: Figure, flow: Flow, caption: string, picture: Picture): string {
  const omitted = [...new Set(picture.omitted)];
  return `${[
    "<!-- Generated by tools/answerable-spec. Do not edit. -->",
    `# ${figure.label}`,
    "",
    `![${figure.label}](${figure.name}.svg)`,
    "",
    `**Caption.** ${caption}`,
    "",
    `**Clauses.** ${figure.demonstrates.join(", ") || "None named."}`,
    "",
    `**Configuration.** ${configurationOf(flow)}`,
    "",
    checksOf(figure.demonstrates),
    "",
    "## The figure in words",
    "",
    ...bullets(picture.said),
    "",
    "## Some of what the figure leaves out",
    "",
    ...(omitted.length ? bullets(omitted) : ["Nothing that the flow states."]),
  ].join("\n")}\n`;
}
