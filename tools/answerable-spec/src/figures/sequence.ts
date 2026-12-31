// AUTHORED-BY Claude Opus 5.6
/** The sequence layout: a column for each entity and a row for each step, placed without help. */
import type { Look } from "./figure.ts";
import type { Fault } from "./flow-rules.ts";
import { type Figure, type Flow, localName, type Rules, type Step } from "./read.ts";
import type { Rect } from "./route.ts";
import { CANVAS_WIDTH, type Layout } from "./scene.ts";
import { arrow, type Color, circle, icon, n, rect, seal, text } from "./svg.ts";
import { textWidth, wrap } from "./text.ts";

const LABEL = 14;
const LEADING = 17;
const HEAD = 88;
const CHIP = 24;
const NAME = { size: 15.5, bold: true };
const NAME_LEADING = 18;
const NAME_WIDTH = 105;
/** The narrowest arrow that a label fits above. */
const SHORTEST_LABEL = 172;

interface Chip {
  readonly signer: string;
  readonly label: string;
  readonly color: Color;
}

export function layoutSequence(
  figure: Figure,
  flow: Flow,
  _rules: Rules,
  actors: ReadonlyMap<string, Look>,
  faults: Fault[],
) {
  // These columns indicate the form of the message. Neither names an actor of the flow.
  const request = Symbol();
  const anyone = Symbol();
  const look = new Map<string | symbol, Look>(actors);
  look.set(request, { label: "Unsigned public request", icon: "globe", color: "grey" });
  look.set(anyone, { label: "Anyone", icon: "globe", color: "grey" });
  const start = (step: Step) => step.from ?? (step.type === "Message" ? request : undefined);
  const end = (step: Step) => step.to ?? (step.unrestricted ? anyone : undefined);
  // The figure's own order counts. Without one, entities stand in the order in which they act.
  const chosen = figure.depictions.filter((one) => look.has(one.of));
  const acting = flow.steps
    .flatMap((step) => [start(step), end(step)])
    .filter((id) => id !== undefined);
  const columns = [
    ...new Set([
      ...chosen.map((one) => one.of),
      ...acting.filter((id) => !chosen.length || typeof id === "symbol"),
    ]),
  ];
  for (const id of new Set(acting))
    if (typeof id === "string" && !columns.includes(id))
      faults.push({
        what: `it leaves out ${look.get(id)?.label ?? localName(id)}, who takes part in a step`,
        clauses: ["CORE-M-10"],
      });
  const documents = new Map(flow.documents.map((one) => [one.id, one]));
  const notes = new Map(figure.depictions.map((one) => [one.of, one]));
  const problems: string[] = [];
  const chipsOf = (step: Step): Chip[] =>
    [
      ...new Set([
        ...step.parts.flatMap((part) => part.carries),
        ...step.produces,
        // What a message only relies on stays with its sender.
        ...(step.type === "Message" ? [] : step.reliesOn),
        ...step.presents,
      ]),
    ].flatMap((id) => {
      const document = documents.get(id);
      if (!document) return [];
      // The numbers say which steps an approval is for.
      const place = document.references
        .filter((one) => one.property === "namesAction")
        .map(({ target }) => flow.steps.findIndex((one) => one.id === target) + 1)
        .filter((at) => at > 0)
        .sort((a, b) => a - b)
        .join(", ");
      return [
        {
          signer: look.get(document.issuer ?? "")?.label ?? "nobody",
          label: `${notes.get(id)?.label ?? document.label}${place ? ` for ${place}` : ""}`,
          color: look.get(document.issuer ?? "")?.color ?? ("grey" as const),
        },
      ];
    });
  const chipWidth = (chip: Chip) => textWidth(chip.label, { size: 13 }) + 32;
  const rowWidth = (chips: readonly Chip[]) =>
    chips.reduce((sum, chip) => sum + chipWidth(chip) + 8, -8);

  const names = columns.map((id) => wrap(look.get(id)?.label ?? "", NAME_WIDTH, NAME));
  const halves = names.map((lines) => Math.max(...lines.map((line) => textWidth(line, NAME))) / 2);
  const needs = flow.steps.map((step) => ({
    ends: [start(step), end(step)].map((id) => columns.indexOf(id ?? "")),
    width: Math.max(rowWidth(chipsOf(step)) + 18, SHORTEST_LABEL),
  }));
  const places = placeColumns(halves, needs);
  if (!places) problems.push("the columns need more room than the figure has");
  const x = new Map(columns.map((id, at) => [id, places?.[at] ?? 0]));
  const top = HEAD + Math.max(...names.map((lines) => lines.length - 1), 0) * NAME_LEADING;

  let head = "";
  for (const [index, id] of columns.entries()) {
    const at = { x: x.get(id) ?? 0, y: 30 };
    const one = look.get(id) as Look;
    head += circle(at, 24, "paper", one.color, 2.2) + icon(one.icon, at, 26, one.color);
    for (const [row, line] of (names[index] ?? []).entries())
      head += text(at.x, 71 + row * NAME_LEADING, line, { ...NAME, anchor: "middle" });
  }

  let y = top + 14;
  let rows = "";
  const strips: Rect[] = [];
  const said: string[] = [];
  for (const [index, step] of flow.steps.entries()) {
    const from = x.get(start(step) ?? "");
    const to = x.get(end(step) ?? "") ?? from;
    if (from === undefined || to === undefined) continue;
    const color = look.get(step.from ?? "")?.color ?? "grey";
    const kind = step.type === "Message" ? localName(step.kind ?? "") : "";
    const chips = chipsOf(step);
    const row = rowWidth(chips);
    const self = from === to;
    const room = self ? 2 * Math.min(from, CANVAS_WIDTH - from) - 60 : Math.abs(to - from) - 46;
    const words = notes.get(step.id)?.label ?? step.label;
    const lead = kind ? `${kind}${self ? " to self" : ""}: ` : "";
    const lines = wrap(`${lead}${words}`, Math.max(room, 150), { size: LABEL });
    const center = self ? from : (from + to) / 2;
    const left = Math.min(from, to);
    const number = String(index + 1);

    if (self) {
      const width = Math.max(
        ...lines.map((line) => textWidth(line, { size: LABEL }) + 44),
        chips.length ? row + 20 : 0,
      );
      const box = {
        x: center - width / 2,
        y,
        w: width,
        h: lines.length * LEADING + 14 + (chips.length ? CHIP + 6 : 0),
      };
      if (places && (box.x < 2 || box.x + box.w > CANVAS_WIDTH - 2))
        problems.push(`step ${number} is too wide`);
      rows += rect(box, 7, "paper", color, 1.9);
      rows += mark(number, box.x, y + 14, color);
      for (const [at, line] of lines.entries())
        rows += text(center + 4, y + 20 + at * LEADING, line, { size: LABEL, anchor: "middle" });
      if (chips.length) rows += strip(chips, center - row / 2, y + box.h - CHIP - 6);
      strips.push(box);
      y += box.h + 20;
    } else {
      for (const [at, line] of lines.entries()) {
        const start = at === 0 && lead ? lead.trim() : "";
        const whole = textWidth(line, { size: LABEL });
        if (whole > Math.max(room, 150)) problems.push(`"${line}" is wider than its arrow`);
        if (start) {
          const rest = line.slice(start.length + 1);
          const width = textWidth(start, { size: LABEL, bold: true }) + 4;
          const begin = center - (width + textWidth(rest, { size: LABEL })) / 2 + 6;
          rows += text(begin, y + 12, start, { size: LABEL, bold: true, halo: true });
          rows += text(begin + width, y + 12, rest, { size: LABEL, halo: true });
        } else
          rows += text(center + (at === 0 ? 6 : 0), y + 12 + at * LEADING, line, {
            size: LABEL,
            anchor: "middle",
            halo: true,
          });
      }
      const line = y + lines.length * LEADING + 4;
      const toward = Math.sign(to - from);
      rows += arrow(
        [
          { x: from + 13 * toward, y: line },
          { x: to - 4 * toward, y: line },
        ],
        color,
        "fact",
        2.2,
      );
      rows += mark(number, from, line, color);
      strips.push({ x: left, y, w: Math.abs(to - from), h: line - y });
      y = line + 8;
      if (chips.length) {
        if (row > Math.abs(to - from) - 16)
          problems.push(`the documents of step ${number} need more room`);
        rows += strip(chips, center - row / 2, y);
        y += CHIP;
      }
      y += 20;
    }
    const who = look.get(start(step) ?? "")?.label;
    const other = look.get(step.to ?? "")?.label;
    const audience = step.unrestricted ? "for anyone" : self ? "to itself" : `to ${other}`;
    const verb = {
      Message: step.from ? `sends ${kind} ${audience}` : `(${kind}) ${audience}`,
      ApprovalRequest: "asks",
      Approval: step.approved ? "approves for" : "says no to",
      ApprovalCancellation: "ends the question to",
      Lookup: "asks",
      Action: "acts",
    }[step.type ?? "Action"];
    said.push(
      `${number}. ${who} ${verb}${self || step.type === "Message" ? "" : ` ${other}`}: ${words}${chips.length ? ` (with ${chips.map((chip) => `${chip.label}, signed by ${chip.signer}`).join("; ")})` : ""}`.replace(
        /\.(?=$| \()/,
        "",
      ),
    );
  }
  const height = y + 4;
  const lifelines = columns
    .map(
      (id) =>
        `<path d="M${n(x.get(id) ?? 0)} ${n(top - 8)}V${n(height - 10)}" class="s-line" fill="none" stroke-width="1.5"/>`,
    )
    .join("");
  const layout: Layout = { body: [lifelines, head, rows].join("\n"), height, problems };
  const shownKeys = new Set(columns);
  const omitted = [
    ...flow.entities.filter((one) => !shownKeys.has(one.id)).map((one) => one.label),
    ...(flow.steps.some((step) => step.type === "Message")
      ? ["Which part of a message each document travels in"]
      : []),
    "The keys, and what each document names",
  ];
  return { layout: { ...layout, width: CANVAS_WIDTH }, said, omitted, optional: false };

  function strip(chips: readonly Chip[], start: number, top: number): string {
    let at = start;
    let body = "";
    for (const chip of chips) {
      const width = chipWidth(chip);
      body +=
        rect({ x: at, y: top, w: width, h: CHIP }, 5, "paper", chip.color, 1.5) +
        text(at + 9, top + 16.5, chip.label, { size: 13 }) +
        seal({ x: at + width - 12, y: top + CHIP / 2 }, chip.color, 8);
      at += width + 8;
    }
    return body;
  }
}

/**
 * The middle of each column. The gaps are even, except where a name or the documents of a step need
 * more. Nothing comes back when it all doesn't fit.
 */
function placeColumns(
  halves: readonly number[],
  needs: readonly { readonly ends: readonly number[]; readonly width: number }[],
): number[] | undefined {
  // One gap before each column and one after the last.
  const least = [...halves, halves.at(-1) ?? 0].map((half, at) =>
    at === 0 || at === halves.length ? half + 6 : half + (halves[at - 1] ?? 0) + 12,
  );
  const grow = (from: number, to: number, width: number) => {
    const inside = least.slice(from, to);
    const missing = (width - inside.reduce((a, b) => a + b, 0)) / inside.length;
    if (missing > 0) for (let at = from; at < to; at++) least[at] = (least[at] ?? 0) + missing;
  };
  for (const { ends, width } of needs) {
    const [from = 0, to = 0] = [Math.min(...ends), Math.max(...ends)];
    if (from >= 0 && from !== to) grow(from + 1, to + 1, width);
  }
  const gaps = (share: number) =>
    least.map((width, at) => Math.max(width, at % halves.length === 0 ? share / 2 : share));
  const total = (share: number) => gaps(share).reduce((a, b) => a + b, 0);
  if (total(0) > CANVAS_WIDTH) return undefined;
  let [low, high] = [0, CANVAS_WIDTH];
  for (let turn = 0; turn < 40; turn++) {
    const middle = (low + high) / 2;
    if (total(middle) > CANVAS_WIDTH) high = middle;
    else low = middle;
  }
  let at = 0;
  return gaps(low)
    .slice(0, -1)
    .map((width) => (at += width));
}

function mark(number: string, x: number, y: number, color: Color): string {
  return (
    circle({ x, y }, 11, color, "ground", 2) +
    text(x, y + 4.5, number, { size: 13, bold: true, color: "ground", anchor: "middle" })
  );
}
