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

interface Chip {
  readonly label: string;
  readonly color: Color;
}

export function layoutSequence(
  figure: Figure,
  flow: Flow,
  _rules: Rules,
  look: ReadonlyMap<string, Look>,
  faults: Fault[],
) {
  // The figure's own order counts. Without one, entities stand in the order in which they act.
  const chosen = figure.depictions.filter((one) => look.has(one.of));
  const acting = flow.steps
    .flatMap((step) => [step.from, step.to])
    .filter((id) => id !== undefined);
  const columns = [...new Set([...chosen.map((one) => one.of), ...(chosen.length ? [] : acting)])];
  for (const id of new Set(acting))
    if (!columns.includes(id))
      faults.push({
        what: `it leaves out ${look.get(id)?.label ?? localName(id)}, who takes part in a step`,
        clauses: ["CORE-M-10"],
      });
  const documents = new Map(flow.documents.map((one) => [one.id, one]));
  const notes = new Map(figure.depictions.map((one) => [one.of, one]));
  const problems: string[] = [];
  const spacing = CANVAS_WIDTH / Math.max(columns.length, 1);
  const x = new Map(columns.map((id, index) => [id, spacing * (index + 0.5)]));

  let head = "";
  for (const id of columns) {
    const at = { x: x.get(id) ?? 0, y: 30 };
    const one = look.get(id) as Look;
    head +=
      circle(at, 24, "paper", one.color, 2.2) +
      icon(one.icon, at, 26, one.color) +
      text(at.x, 71, one.label, { size: 15.5, bold: true, anchor: "middle" });
    if (textWidth(one.label, { size: 15.5, bold: true }) > spacing - 10)
      problems.push(`the name "${one.label}" is wider than its column`);
  }

  const chipsOf = (step: Step): Chip[] =>
    [
      ...new Set([
        ...step.parts.flatMap((part) => part.carries),
        ...step.produces,
        ...step.reliesOn,
        ...step.presents,
      ]),
    ].flatMap((id) => {
      const document = documents.get(id);
      if (!document) return [];
      // An approval is for one step, and the number says which.
      const action = document.references.find((one) => one.property === "namesAction")?.target;
      const place = flow.steps.findIndex((one) => one.id === action) + 1;
      return [
        {
          label: `${notes.get(id)?.label ?? document.label}${place ? ` for ${place}` : ""}`,
          color: look.get(document.issuer ?? "")?.color ?? ("grey" as const),
        },
      ];
    });
  const chipWidth = (chip: Chip) => textWidth(chip.label, { size: 13 }) + 32;

  let y = HEAD + 14;
  let rows = "";
  const strips: Rect[] = [];
  const said: string[] = [];
  for (const [index, step] of flow.steps.entries()) {
    const from = x.get(step.from ?? "");
    const to = x.get(step.to ?? "") ?? from;
    if (from === undefined || to === undefined) continue;
    const color = look.get(step.from ?? "")?.color ?? "grey";
    const kind = step.type === "Message" ? localName(step.kind ?? "") : "";
    const chips = chipsOf(step);
    const row = chips.reduce((sum, chip) => sum + chipWidth(chip) + 8, -8);
    const self = from === to;
    const room = self
      ? 2 * Math.min(from, CANVAS_WIDTH - from, spacing) - 8
      : Math.abs(to - from) - 46;
    const words = notes.get(step.id)?.label ?? step.label;
    const lead = kind ? `${kind}: ` : "";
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
      if (box.x < 2 || box.x + box.w > CANVAS_WIDTH - 2)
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
    const who = look.get(step.from ?? "")?.label;
    const other = look.get(step.to ?? "")?.label;
    const verb = {
      Message: `sends ${kind} to`,
      ApprovalRequest: "asks",
      Approval: step.approved ? "approves for" : "says no to",
      Lookup: "asks",
      Action: "acts",
    }[step.type ?? "Action"];
    said.push(
      `${number}. ${who} ${verb}${self ? "" : ` ${other}`}: ${words}${chips.length ? ` (${step.type === "Approval" ? "signs" : "with"} ${chips.map((chip) => chip.label).join(", ")})` : ""}`.replace(
        /\.(?=$| \()/,
        "",
      ),
    );
  }
  const height = y + 4;
  const lifelines = columns
    .map(
      (id) =>
        `<path d="M${n(x.get(id) ?? 0)} ${n(HEAD - 8)}V${n(height - 10)}" class="s-line" fill="none" stroke-width="1.5"/>`,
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

function mark(number: string, x: number, y: number, color: Color): string {
  return (
    circle({ x, y }, 11, color, "ground", 2) +
    text(x, y + 4.5, number, { size: 13, bold: true, color: "ground", anchor: "middle" })
  );
}
