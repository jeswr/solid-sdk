// AUTHORED-BY Codex GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import type { Direction, Prose, ProseClause, Semantics } from "./load.js";

const code = (value: string) => `\`${value}\``;
const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
function table(head: string[], body: string[][]) {
  return [row(head), row(head.map(() => "---")), ...body.map(row)].join("\n");
}

export function renderTables(model: Semantics) {
  function order(direction: Direction) {
    return model.gates[direction].order
      .map((id, index) => {
        const item = model.checks.find((c) => c.id === id);
        if (!item) throw new Error(`Unregistered check ${id}`);
        return `${index + 1}. **${item.name}** (${code(id)})${item.question ? ` ${item.question}` : ""}`;
      })
      .join("\n");
  }
  return {
    inbound: order("inbound"),
    outbound: order("outbound"),
    verdicts: table(
      ["Verdict", "Meaning"],
      model.verdicts.map((v) => {
        const directions = Object.entries(model.gates).filter(([, gate]) =>
          gate.verdicts.includes(v.id),
        );
        const name = directions[0]?.[0] ?? "";
        const prefix =
          directions.length === 1 ? `${name.charAt(0).toUpperCase()}${name.slice(1)} only. ` : "";
        return [
          code(v.id),
          prefix + v.meaning.replace(/^(Inbound|Outbound) only\. /, "").replace(/\.$/, ""),
        ];
      }),
    ),
    outcomes: table(
      ["Gate", "Name", "`outcome`", "`verdict` on the decision", "Hold", "Allowed by"],
      Object.entries(model.gates).flatMap(([name, gate]) =>
        gate.rows.map((row) => [
          `${name.charAt(0).toUpperCase()}${name.slice(1)}`,
          row.name,
          code(row.outcome),
          code(model.outcomes.find((o) => o.id === row.outcome)?.verdict ?? ""),
          row.hold ? "yes" : "no",
          `${row.allowedBy.join(", ")}${row.only ? " only" : ""}`,
        ]),
      ),
    ),
    reasons: table(
      ["Group", "Codes"],
      model.groups.map((g) => [g.name, g.codes.map(code).join(", ")]),
    ),
    clauses: table(
      ["Clause", "Document", "Section", "Keyword", "Formalisation"],
      model.clauses.map((c) => [code(c.id), `<${c.document}>`, c.section, c.level, c.status]),
    ),
  };
}
type Tables = ReturnType<typeof renderTables>;
export function renderMarkdown(tables: Tables) {
  return `${[
    "<!-- AUTHORED-BY Codex GPT-6.3 Astra -->",
    ...Object.entries(tables).map(
      ([title, body]) => `## ${title[0]?.toUpperCase()}${title.slice(1)}\n\n${body}`,
    ),
  ].join("\n\n")}\n`;
}

function rows(text: string, header: string) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith(header));
  if (start === -1) throw new Error(`No table headed ${header}`);
  const result: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    result.push(
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  }
  return result;
}
const codes = (text = "") =>
  [...text.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1])
    .sort()
    .join(", ");
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

/** Compare the rendered Markdown, not a second view of the model. Only the check
 * tables have normative row order. Outcomes compare gate, name, code and decision
 * verdict with the outcome table of §5.1 (version 0.2). */
export function compareTables(tables: Tables, prose: Prose, clauses: ProseClause[]) {
  const [core, decision] = prose.map((p) => p.source);
  if (!core || !decision) throw new Error("Both specifications are required");
  const differences: Record<keyof Tables, string[]> = {
    inbound: [],
    outbound: [],
    verdicts: [],
    outcomes: [],
    reasons: [],
    clauses: [],
  };
  function compare(name: keyof Tables, source: string[], rendered: string[]) {
    const unused = [...rendered];
    for (const entry of source) {
      const index = unused.indexOf(entry);
      if (index < 0) differences[name].push(`prose only: ${entry}`);
      else unused.splice(index, 1);
    }
    for (const entry of unused) differences[name].push(`generated only: ${entry}`);
    if (name === "inbound" || name === "outbound") {
      const names = (rows: string[]) => rows.map((r) => r.split(" — ")[0]).join(" / ");
      if (names(source) !== names(rendered))
        differences[name].push(`order: ${names(source)} -> ${names(rendered)}`);
    }
  }
  for (const [direction, title] of [
    ["inbound", "### 5.2"],
    ["outbound", "### 5.3"],
  ] as const) {
    const source = rows(decision.slice(decision.indexOf(title)), "| # | Check |").map(
      ([, name, q]) => `${name} — ${q}`,
    );
    const rendered = tables[direction].split("\n").map((line) => {
      const match = line.match(/^\d+\. \*\*(.+?)\*\* \(`[^`]+`\) ?(.*)$/);
      return match ? [match[1], match[2]].filter(Boolean).join(" — ") : line;
    });
    compare(direction, source, rendered);
  }
  const verdictRows = (text: string) => rows(text, "| Verdict |").map((cells) => cells.join(" | "));
  compare("verdicts", verdictRows(decision), verdictRows(tables.verdicts));
  const outcomeRows = (text: string) =>
    rows(text, "| Gate | Name |").map((cells) => normalize(cells.slice(0, 4).join(" | ")));
  compare("outcomes", outcomeRows(decision), outcomeRows(tables.outcomes));
  const groups = (text: string) =>
    rows(text, "| Group |").map(([name, items]) => `${name} ${codes(items)}`);
  compare("reasons", groups(core), groups(tables.reasons));
  compare(
    "clauses",
    clauses.map((c) => `${code(c.id)} <${c.document}> ${c.section}`),
    rows(tables.clauses, "| Clause |").map((cells) => cells.slice(0, 3).join(" ")),
  );
  return differences;
}
