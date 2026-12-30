// AUTHORED-BY Claude Opus 5.6
/** A figure with a row for each case of a change of key, and what each binding rule gives. */
import { ACCEPTED, judge, type KeyCase, type Rule } from "../key-change/cases.ts";
import type { DrawnFigure } from "./figure.ts";
import type { Fault } from "./flow-rules.ts";
import type { Figure } from "./read.ts";
import { CANVAS_WIDTH } from "./scene.ts";
import { arrow, type Color, circle, icon, n, rect, svg, text } from "./svg.ts";
import { textWidth, wrap } from "./text.ts";

const TITLE = { size: 15.5, bold: true };
const BODY = { size: 13.5 };
const SMALL = { size: 13 };
const CODE = { size: 12 };
const LEADING = 17;
const [SENDER, RECEIVER, PUBLISHED, PROPOSED] = [312, 476, 586, 723];
const VERDICTS: readonly (readonly [Rule, number])[] = [
  ["published", PUBLISHED],
  ["proposed", PROPOSED],
];

interface AgentKey {
  readonly of: string;
  readonly from: number;
}

/** The keys that the agent itself signs with in these cases, whose they are and since when. */
function keysOfAgent(cases: readonly KeyCase[]): Map<string, AgentKey> {
  const keys = new Map<string, AgentKey>();
  for (const one of cases)
    for (const entry of one.view.entries)
      if (entry.of === one.signer && entry.key === one.key)
        keys.set(entry.key, { of: entry.of, from: entry.from });
  return keys;
}

const when = (time: number) =>
  `${new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}, ${new Date(time).toISOString().slice(11, 16)}`;

function verdict(one: KeyCase, rule: Rule, x: number, y: number): string {
  const result = one.stated(rule);
  const accepted = result === ACCEPTED;
  // What matters is whether somebody else gets in, so only that has a color of its own.
  const harm = accepted && one.signer !== one.mandate.agent;
  const color: Color = harm ? "magenta" : accepted ? "green" : "grey";
  const mark = accepted
    ? icon("check", { x, y }, 17, "ground", 3)
    : `<path d="M${n(x - 5)} ${n(y - 5)}l10 10m0 -10l-10 10" class="s-ground" fill="none" stroke-width="2.4" stroke-linecap="round"/>`;
  const words = accepted ? ["accepted"] : ["refused:", ...wrap(result, 130, CODE)];
  return (
    circle({ x, y }, 12, color, "ground", 0) +
    mark +
    words
      .map((line, at) =>
        text(x, y + 28 + at * 15, line, { ...(at ? CODE : SMALL), anchor: "middle" }),
      )
      .join("")
  );
}

export function drawCases(figure: Figure, all: readonly KeyCase[]): DrawnFigure {
  const faults: Fault[] = [];
  const fault = (what: string) => faults.push({ what, clauses: [] });
  const cases = figure.cases.flatMap((id) => {
    const found = all.find((one) => one.value === id);
    if (!found) fault(`it shows the case ${id}, which no graph describes`);
    return found ? [found] : [];
  });
  for (const one of cases)
    for (const [rule] of VERDICTS)
      if (judge(one, rule) !== one.stated(rule))
        fault(
          `"${one.label}" states ${one.stated(rule)}, and the ${rule} rule gives another result`,
        );
  const isHonest = (one: KeyCase) => one.signer === one.mandate.agent;
  const keys = keysOfAgent(all.filter(isHonest));
  const first = [...keys.values()].sort((a, b) => a.from - b.from)[0];
  // The agent may get a second key more than once. This figure is about the one that it shows.
  const next = [...keysOfAgent(cases.filter(isHonest)).values()].filter(
    (key) => first && key.from > first.from,
  );
  const change = next[0]?.from;
  const keyName = (key: string) => {
    const known = keys.get(key);
    return !known ? "other key" : known.from === first?.from ? "old key" : "new key";
  };
  if (next.length !== 1) fault(`it shows ${next.length} new keys of the agent, and not one`);
  if (new Set(cases).size !== cases.length) fault("it shows a case twice");
  if (faults.length || change === undefined) return { faults };

  const problems: string[] = [];
  let y = 92;
  let body =
    text(20, 26, "What happens", TITLE) +
    text((SENDER + RECEIVER) / 2, 26, "What is sent", { ...TITLE, anchor: "middle" }) +
    text(PUBLISHED, 26, "Version 0.1", { ...TITLE, anchor: "middle" }) +
    text(PROPOSED, 26, "Version 0.2", { ...TITLE, anchor: "middle" }) +
    text(PUBLISHED, 44, "names the key", { ...SMALL, anchor: "middle", color: "grey" }) +
    text(PROPOSED, 44, "names the agent", { ...SMALL, anchor: "middle", color: "grey" });
  const said: string[] = [];
  // The line goes where every case below it comes after the change.
  const after = cases.findLastIndex((one) => one.received < change) + 1;
  for (const [index, one] of cases.entries()) {
    if (index === after && index > 0) {
      const what = next[0]?.of === first?.of ? "changes its key" : "gets a new key and identifier";
      const words = `The agent ${what}: ${when(change)}`;
      const half = textWidth(words, SMALL) / 2 + 12;
      const middle = CANVAS_WIDTH / 2;
      body +=
        `<path d="M14 ${n(y - 26)}H${n(middle - half)}M${n(middle + half)} ${n(y - 26)}H786" class="s-purple" fill="none" stroke-width="1.6" stroke-dasharray="7 5"/>` +
        text(middle, y - 21.5, words, { ...SMALL, bold: true, color: "purple", anchor: "middle" });
      said.push(`${words}.`);
      y += 24;
    }
    const honest = isHonest(one);
    const color: Color = honest ? "purple" : "orange";
    const who = honest ? "agent" : "not the agent";
    const titles = wrap(one.label, 262, TITLE);
    const lines = wrap(one.comment, 244, BODY);
    const under = y + 20 + (titles.length - 1) * 18;
    const at = y + 8;
    const key = keyName(one.key);
    const pill = textWidth(key, { size: 13, bold: true }) + 34;
    const middle = (SENDER + RECEIVER) / 2 + 2;
    body +=
      titles.map((line, row) => text(20, y + row * 18, line, TITLE)).join("") +
      lines.map((line, row) => text(20, under + row * LEADING, line, BODY)).join("") +
      circle({ x: SENDER, y: at }, 20, "paper", color, 2.1) +
      icon(honest ? "bot" : "user-round", { x: SENDER, y: at }, 22, color) +
      text(SENDER, at + 36, who, { ...SMALL, anchor: "middle" }) +
      arrow(
        [
          { x: SENDER + 24, y: at },
          { x: RECEIVER - 22, y: at },
        ],
        color,
        "fact",
        2.2,
      ) +
      rect({ x: middle - pill / 2, y: at - 12, w: pill, h: 24 }, 12, color) +
      icon("key-round", { x: middle - pill / 2 + 15, y: at }, 13, "ground", 2.2) +
      text(middle - pill / 2 + 25, at + 4.5, key, { size: 13, bold: true, color: "ground" }) +
      circle({ x: RECEIVER, y: at }, 17, "paper", "ink", 1.8) +
      icon("server", { x: RECEIVER, y: at }, 18, "ink") +
      text(RECEIVER, at + 36, "receiver", { ...SMALL, anchor: "middle" }) +
      VERDICTS.map(([rule, x]) => verdict(one, rule, x, at)).join("");
    if (pill > RECEIVER - SENDER - 60) problems.push(`"${key}" is wider than its arrow`);
    const outcome = (rule: Rule) =>
      one.stated(rule) === ACCEPTED ? "accepted" : `refused with ${one.stated(rule)}`;
    said.push(
      `${one.label}: ${one.comment} It is signed with the ${key}. Version 0.1: ${outcome("published")}. Version 0.2: ${outcome("proposed")}.`,
    );
    const height = Math.max(under - y + lines.length * LEADING, 74);
    y += height + 12;
    if (index < cases.length - 1 && index + 1 !== after)
      body += `<path d="M14 ${n(y - 14)}H786" class="s-line" fill="none" stroke-width="1"/>`;
    y += 14;
  }
  faults.push(...problems.map((what) => ({ what: `layout: ${what}`, clauses: [] })));
  const whole = {
    body,
    width: CANVAS_WIDTH,
    height: y - 14,
    title: figure.label,
    description: said.join(" "),
  };
  const others = cases.some(
    (one) => one.stated("proposed") === ACCEPTED && one.signer !== one.mandate.agent,
  );
  const caption = [
    figure.caption,
    "Version 0.2 of the rule was accepted on 30 December 2026, and the registry does not describe it yet.",
    others && "Magenta marks a message that is accepted and does not come from the agent.",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    faults,
    svg: { screen: svg(whole, "screen"), print: svg(whole, "print") },
    markdown: `${[
      "<!-- Generated by tools/answerable-spec. Do not edit. -->",
      `# ${figure.label}`,
      "",
      `![${figure.label}](${figure.name}.svg)`,
      "",
      `**Caption.** ${caption}`,
      "",
      `**Clauses.** ${figure.demonstrates.join(", ") || "None named."}`,
      "",
      "## The figure in words",
      "",
      ...said.map((line) => `- ${line}`),
      "",
      "## What the figure leaves out",
      "",
      "- What each receiver knows about the keys, and what the status of the mandate says",
      `- ${all.length - cases.length} other cases, in the [table of all cases](../../key-change/README.md)`,
    ].join("\n")}\n`,
  };
}
