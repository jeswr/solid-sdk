// AUTHORED-BY Claude Opus 5.6
import { byNumber, neighbours, printIds, ranges } from "../ids.ts";
import type { Block } from "../model.ts";
import { SPECS } from "../names.ts";
import {
  type AnswerCase,
  byId,
  type ConfiguredAnswer,
  type Entry,
  type Threat,
  type ThreatGraph,
} from "./model.ts";

export const ARCHITECTURE = `${SPECS}/07-threat-model.md`;
/** The order in which the tables name the documents that clauses come from. */
export const FAMILIES = [
  ...["CORE-D", "CORE-M", "CORE-E", "CORE-S", "CORE-R", "CORE-IN", "CORE-OUT", "CORE-L"],
  ...["BL", "CORE-C", "CORE-K", "CORE-X", "MW", "TR", "SM", "UNS", "UC", "DER", "DA", "RL", "TF"],
  ...["TA", "AU", "AY", "AC", "ID", "CM"],
];

export const table = (head: string[], rows: string[][]) =>
  [
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((cells) => `| ${cells.join(" | ")} |`),
  ].join("\n");

const ids = (entries: Entry[]) => entries.map(({ id }) => id);
const sorted = (entries: Entry[]) => ids([...entries].sort(byId));
const code = (name: string) => `\`${name}\``;
const assumptionRanges = (entries: Entry[]) => ranges(sorted(entries), neighbours()).join(", ");

/** "Prevented against ADV-3. Assumed (ASM-11) against ADV-7" */
export const answerText = (cases: AnswerCase[]) =>
  cases
    .map(({ answer, otherwise, qualification, restsOn }) => {
      const word = otherwise ? `Otherwise ${answer.label.toLowerCase()}` : answer.label;
      const assumed = restsOn.length ? ` (${sorted(restsOn).join(", ")})` : "";
      const gap = qualification && !qualification.startsWith(",") ? " " : "";
      return word + assumed + gap + qualification;
    })
    .join(". ");

const runCell = ({ runs, runText }: ConfiguredAnswer) =>
  runText ??
  (runs
    .map(({ trace, differsBy }) =>
      [code(trace), ...differsBy.map(({ label }) => `† (${code(label)})`)].join(" "),
    )
    .join(", ") ||
    "None");

/** The tables that the threat graphs give. `clauses` is every clause that the documents print. */
export function renderTables(graph: ThreatGraph, clauses: ReadonlySet<string>): Block[] {
  const { threats, guarantees, boundaries, layerChoices, choices } = graph;
  const follows = neighbours(clauses);
  const order = choices.map(({ value }) => value);
  const choiceNames = new Map(choices.map(({ value, label }) => [value, label]));
  const at = (id: string, head: string[], rows: string[][], file = ARCHITECTURE): Block => ({
    file,
    id,
    text: table(head, rows),
  });
  const carriedBy = (threat: Threat) =>
    [
      threat.printedOrder
        ? ranges(threat.printedOrder, follows).join(", ")
        : printIds(threat.clauses, FAMILIES, clauses).replaceAll(";", ","),
      ...threat.profiles.map(({ label }) => code(label)).sort(),
    ]
      .filter(Boolean)
      .join(", ") || "No clause";
  const failing = (assumption: Entry) => {
    const failed = guarantees.filter(({ restsOn }) =>
      restsOn.some(({ value }) => value === assumption.value),
    );
    return failed.length === guarantees.length ? "All" : ids(failed).join(", ");
  };

  const blocks = [
    at(
      "assets",
      ["Asset", "What a loss looks like"],
      graph.assets.map((asset) => [asset.label, asset.loss]),
    ),
    at(
      "boundaries",
      ["Id", "Boundary", "What crosses it"],
      boundaries.map((boundary) => [boundary.id, boundary.label, boundary.crossing]),
    ),
    at(
      "adversaries",
      ["Id", "Adversary", "What they can do", "In the base model"],
      graph.adversaries.map((a) => [a.id, a.label, a.ability, a.inBaseModel]),
    ),
    at(
      "assumptions",
      ["Id", "Assumption", "Fails if it does not hold", "Ways to make it hold"],
      graph.assumptions.map((a) => [
        a.id,
        `**${a.label}.** ${a.statement}`,
        failing(a) + a.failureNote,
        a.waysToHold,
      ]),
    ),
    at(
      "guarantees",
      ["Id", "Guarantee", "Carried by", "Rests on", "Tested by"],
      guarantees.map((g) => [
        g.id,
        `**${g.label}.** ${g.statement}`,
        printIds(g.clauses, FAMILIES, clauses),
        g.parts
          .map(({ label, restsOn, note }) =>
            [`${label}:`, assumptionRanges(restsOn), ...(note ? [note] : [])].join(" "),
          )
          .join(". ") || assumptionRanges(g.restsOn),
        g.testedBy,
      ]),
    ),
    at(
      "threat-answers",
      ["Answer", "Meaning"],
      graph.answers.map(({ label, meaning }) => [label, meaning]),
    ),
    ...boundaries.map((boundary) =>
      at(
        `threats-${boundary.id.toLowerCase()}`,
        ["Id", "Threat", "Adversary", "Answer", "Varies with", "Carried by", "What remains"],
        threats
          .filter((threat) => threat.boundary.value === boundary.value)
          .map((threat) => [
            threat.id,
            threat.label,
            sorted(threat.adversaries).join(", "),
            answerText(threat.cases),
            [...threat.variesWith]
              .sort((a, b) => order.indexOf(a) - order.indexOf(b))
              .map((choice) => choiceNames.get(choice))
              .join(", ") || "Fixed",
            carriedBy(threat),
            threat.remains,
          ]),
      ),
    ),
    at(
      "threats-by-layer",
      ["Layer", "What the choice decides", "How profiles differ", "Threats"],
      layerChoices.map((choice) => [
        choice.label,
        choice.decides,
        choice.differ,
        ids(threats.filter(({ variesWith }) => variesWith.includes(choice.value))).join(", "),
      ]),
    ),
    at(
      "threat-deployments",
      ["Deployment", "What changes", "Assumptions to look at first"],
      graph.deployments.map(({ label, changes, lookFirst }) => [label, changes, lookFirst]),
    ),
    at(
      "threat-lists",
      ["List entry", "Threats here"],
      graph.listEntries.map(({ value, id, label }) => [
        [id, label].filter(Boolean).join(" "),
        ranges(ids(threats.filter(({ listedAs }) => listedAs.includes(value))), neighbours()).join(
          ", ",
        ),
      ]),
    ),
  ];

  for (const { file, configuration, answers, trust, weaknesses } of graph.configurations) {
    const path = `${SPECS}/${file}`;
    const selected = new Set(graph.selected(configuration));
    const crossing = (...crossed: string[]) =>
      answers
        .filter(({ threat }) => crossed.includes(threat.boundary.id))
        .map((answer) => [
          `${answer.threat.id} ${answer.label}`,
          answerText(answer.cases),
          answer.mechanism,
          answer.remains,
          runCell(answer),
        ]);
    const head = ["Threat", "Answer", "How", "What remains", "Run"];
    blocks.push(
      at(
        "configuration-trust",
        ["Layer", "Profile", "What is trusted", "What is not needed"],
        layerChoices.flatMap(({ layer, label }) =>
          trust
            .filter(({ version }) => version.profile.layer === layer && selected.has(version.value))
            .map((entry) => [
              label,
              code(entry.version.profile.label),
              entry.trusted,
              entry.notNeeded,
            ]),
        ),
        path,
      ),
      at("configuration-arrives", head, crossing("B1", "B2"), path),
      at("configuration-leaves", head, crossing("B3"), path),
      at("configuration-people-keys-record", head, crossing("B4", "B5", "B6"), path),
      at(
        "configuration-weaknesses",
        ["Weakness", "Threats", "What to change", "What it costs"],
        weaknesses.map((weakness) => [
          weakness.label,
          weakness.threats
            .map(({ id }) => id)
            .sort(byNumber)
            .join(", "),
          weakness.change,
          weakness.cost,
        ]),
        path,
      ),
    );
  }
  return blocks;
}
