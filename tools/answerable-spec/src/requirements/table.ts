// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { strictCitations } from "../clauses/prose.ts";
import { NS } from "../names.ts";

const STATUS = { Shown: "Shown", Partly: "PartlyShown", "By design": "ByDesign" } as const;
const TOP = `${NS}threat-list/owasp-agentic-2026/`;
const EARLIER = `${NS}threat-list/owasp-agentic-threats/`;

export interface Row {
  type: "RiskClaim" | "AddedRequirement";
  risks: string[];
  title: string | undefined;
  statement: string;
  citations?: string;
  clauses: string[];
  evidence?: Evidence;
}

interface Citation {
  events: string[];
  reason?: string;
  outcome?: string;
  verdict?: string;
  sameAction: boolean;
}

export interface Evidence {
  text: string;
  status: string | undefined;
  runs: string[];
  citations: Citation[];
}

/** Document 50 uses one physical line per row with both outer pipes. */
function cells(line: string) {
  if (!line.startsWith("|") || !line.endsWith("|")) throw new Error(`Incomplete row: ${line}`);
  return line
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

function table(markdown: string, header: string): string[][] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.indexOf(header);
  if (start === -1 || lines.lastIndexOf(header) !== start)
    throw new Error(`Not one table with the header ${header}`);
  const width = cells(header).length;
  const read = (line: string) => {
    const row = cells(line);
    if (row.length !== width) throw new Error(`Expected ${width} columns: ${line}`);
    return row;
  };
  if (!read(lines[start + 1] ?? "").every((cell) => /^:?-{3,}:?$/.test(cell)))
    throw new Error(`Expected a separator under ${header}`);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(read(line));
  }
  return rows;
}

/** A transport comparison names its scenario once, followed by the transports and baseline. */
function wholeRuns(text: string) {
  const [, scenario, names] =
    /`([^`]+)` has traces under the (.+?) transports beside the baseline/.exec(text) ?? [];
  if (!scenario || !names) return [];
  const runs = names
    .split(/, | and /)
    .map((name) => `${scenario}--transport-${name.toLowerCase()}`);
  return [...runs, `${scenario}--baseline`];
}

function eventList(run: string, list: string, seen: Set<string>) {
  const events: string[] = [];
  for (const item of list.split(/, | and /)) {
    const [first = "", last = first] = item.split(" to ");
    const low = Number(first),
      high = Number(last);
    if (
      !Number.isSafeInteger(low) ||
      !Number.isSafeInteger(high) ||
      high < low ||
      high - low > 10000
    )
      throw new Error(`Invalid events: ${list}`);
    for (let seq = low; seq <= high; seq++) {
      const key = `${run}#${seq}`;
      if (seen.has(key)) throw new Error(`Repeated event ${key}`);
      seen.add(key);
      events.push(key);
    }
  }
  return events;
}

/** Parentheses qualify the preceding list only. A new scenario always replaces the last one. */
function eventCitations(text: string, runs: ReadonlySet<string>): Citation[] {
  const result: Citation[] = [];
  const seen = new Set<string>();
  let run = "?";
  let previousReason: string | undefined;
  const pairs = text.indexOf("equal action digests");
  const pattern =
    /`([^`]+)`|\bevents? (\d+(?: to \d+)?(?:(?:, | and )\d+(?: to \d+)?)*)(?: \(([^)]*)\))?/gi;
  for (const match of text.matchAll(pattern)) {
    const [, name, list, detail = ""] = match;
    if (name) {
      run = runs.has(name) ? name : "?";
      continue;
    }
    if (!list) continue;
    const tail = text.slice(match.index + match[0].length);
    // A list ends at a sentence boundary or when the prose resumes.
    if (
      !/^(?:[.:;]?$|[.,:;]?\s+[A-Za-z])/.test(tail) ||
      /^[.,:;]?\s+(?:(?:to|or|through)\b|and\s*(?:\d|$))/i.test(tail)
    )
      throw new Error(`Incomplete events at ${match[0]}`);
    const events = eventList(run, list, seen);
    const reason = detail.includes("the same reason")
      ? previousReason
      : /`([^`]+)`/.exec(detail)?.[1];
    previousReason = reason;
    const outcome = /\boutcome (ask for more|ask principal|[\w-]+)/
      .exec(detail)?.[1]
      ?.replace("ask for more", "ask-more")
      .replace("ask principal", "ask-principal");
    const verdict = /\bfails?\b/.test(detail)
      ? "fail"
      : /\bpasses\b/.test(detail)
        ? "pass"
        : undefined;
    const sameAction =
      pairs !== -1 && match.index > pairs && !text.slice(pairs, match.index).includes(".");
    if (sameAction && events.length !== 2) throw new Error(`Expected a pair of events: ${list}`);
    result.push({ events, reason, outcome, verdict, sameAction });
  }
  return result;
}

export function citedEvents(text: string, runs: ReadonlySet<string>) {
  return eventCitations(text, runs).flatMap(({ events }) => events);
}

export function requirementRows(
  markdown: string,
  known: readonly string[],
  runs: ReadonlySet<string>,
): Row[] {
  const titles = new Map<string, string>();
  const claims = table(markdown, "| Risk | Claim | Requirements | Evidence |").map(
    ([risk = "", statement = "", citations = "", text = ""]): Row => {
      const [, id = "", name] = /^(ASI\d+)(?: (.+))?$/.exec(risk) ?? [];
      if (name) titles.set(id, name);
      const word = Object.entries(STATUS).find(
        ([start]) =>
          text === start || text.startsWith(`${start}:`) || text.startsWith(`${start} under `),
      );
      return {
        type: "RiskClaim",
        risks: [TOP + id],
        title: titles.get(id),
        statement,
        citations,
        clauses: strictCitations(`${citations} ${text}`, known),
        evidence: {
          text,
          status: word?.[1],
          runs: wholeRuns(text),
          citations: eventCitations(text, runs),
        },
      };
    },
  );
  const threats = table(markdown, "| Threat | Answer |").map(([threat = "", answer = ""]): Row => {
    const [, ids = "", title] = /^(T\d+(?:, T\d+)*) (.+)$/.exec(threat) ?? [];
    return {
      type: "RiskClaim",
      risks: ids.split(", ").map((id) => EARLIER + id),
      title,
      statement: answer,
      clauses: strictCitations(answer, known),
    };
  });
  const added = table(markdown, "| Added | What it says | Where |").map(
    ([title, statement = "", citations = ""]): Row => ({
      type: "AddedRequirement",
      risks: [],
      title,
      statement,
      citations,
      clauses: strictCitations(citations, known),
    }),
  );
  return [...claims, ...threats, ...added];
}
