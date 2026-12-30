// AUTHORED-BY Claude Opus 5.6
import { citedClauses } from "../clauses/prose.ts";

/** The words that open the evidence column. */
const STATUS = { Shown: "Shown", Partly: "PartlyShown", "By design": "ByDesign" } as const;

export interface Row {
  /** The entries of the published list, or none for a requirement that this work adds. */
  risks: string[];
  /** The name of the risk, or of the added requirement. */
  title: string | undefined;
  statement: string;
  clauses: string[];
  evidence?: Evidence;
}
export interface Evidence {
  status: string | undefined;
  /** The events cited, as `<run>#<number>`. */
  events: string[];
  /** Everything in backticks: runs, reason codes, checks and configurations. */
  names: string[];
  /** The outcomes named, as the trace spells them. */
  outcomes: string[];
}

const cells = (line: string) =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

/** The rows below the one table with this header. */
function table(markdown: string, header: string): string[][] {
  const [, below, ...more] = markdown.split(`\n${header}\n`);
  if (below === undefined || more.length)
    throw new Error(`Not one table with the header ${header}`);
  const lines = below.split("\n");
  const end = lines.findIndex((line) => !line.startsWith("|"));
  return lines.slice(1, end).map(cells);
}

/**
 * The events that a text cites, each with the run named last before it. `runs` tells the name of a
 * run from a reason code or a configuration.
 */
export function citedEvents(text: string, runs: ReadonlySet<string>): string[] {
  const events: string[] = [];
  let run = "?";
  const numbers = String.raw`\d+(?:(?:, | and | to )\d+)*`;
  for (const [, name, list] of text.matchAll(
    new RegExp(String.raw`\`([^\`]+)\`|\bevents? (${numbers})`, "gi"),
  )) {
    if (name && runs.has(name)) run = name;
    for (const [, from, to] of (list ?? "").matchAll(/(\d+)(?: to (\d+))?/g))
      for (let seq = Number(from); seq <= Number(to ?? from); seq++) events.push(`${run}#${seq}`);
  }
  return events;
}

/** The three tables of the requirements document that name clauses. */
export function requirementRows(
  markdown: string,
  known: readonly string[],
  runs: ReadonlySet<string>,
): Row[] {
  const titles = new Map<string, string>();
  const claims = table(markdown, "| Risk | Claim | Requirements | Evidence |").map(
    ([risk = "", statement = "", clauses = "", evidence = ""]): Row => {
      const [, id = "", name] = /^(ASI\d+)(?: (.+))?$/.exec(risk) ?? [];
      if (name) titles.set(id, name);
      const word = Object.entries(STATUS).find(([start]) => evidence.startsWith(start));
      return {
        risks: [id],
        title: titles.get(id),
        statement,
        clauses: citedClauses(clauses, known),
        evidence: {
          status: word?.[1],
          events: citedEvents(evidence, runs),
          names: [...evidence.matchAll(/`([^`]+)`/g)].map(([, name = ""]) => name),
          outcomes: [...evidence.matchAll(/\boutcome (stop|refuse|ask for more)\b/g)].map(
            ([, outcome = ""]) => outcome.replace("ask for more", "ask-more"),
          ),
        },
      };
    },
  );
  // This table names its clauses in brackets at the end of the answer.
  const threats = table(markdown, "| Threat | Answer |").map(([threat = "", answer = ""]): Row => {
    const [, ids = "", title] = /^(T\d+(?:, T\d+)*) (.+)$/.exec(threat) ?? [];
    return {
      risks: ids.split(", "),
      title,
      statement: answer,
      clauses: citedClauses(answer, known),
    };
  });
  const added = table(markdown, "| Added | What it says | Where |").map(
    ([title, statement = "", clauses = ""]): Row => ({
      risks: [],
      title,
      statement,
      clauses: citedClauses(clauses, known),
    }),
  );
  return [...claims, ...threats, ...added];
}
