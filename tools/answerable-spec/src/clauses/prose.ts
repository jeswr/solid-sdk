// AUTHORED-BY Claude Opus 5.6

export interface ProseClause {
  id: string;
  section: string;
  text: string;
}

const idPattern = String.raw`[A-Z][\w-]*-\d+[a-z]?`;
/**
 * A heading of level 2 or 3, or a numbered bullet with everything indented under it. Blank
 * lines inside the bullet belong to it, so a table or a second paragraph is part of the clause.
 */
const line = new RegExp(
  String.raw`^#{2,3} (.+)$|^- \*\*(${idPattern})\.(.*(?:\n(?:[ \t]*\n)*[ \t]+\S[^\n]*)*)`,
  "gm",
);

/** The marker of a generated block, on a line of its own. It is no part of the text. */
const marker = /^[ \t]*<!-- \/?generated:.*-->\n/gm;

/** The numbered clauses of one document, in order. */
export function proseClauses(markdown: string): ProseClause[] {
  const clauses: ProseClause[] = [];
  let section = "";
  for (const [, heading, id, body] of markdown.replace(marker, "").matchAll(line)) {
    if (heading) section = heading;
    else if (id && body) clauses.push({ id, section, text: body.replace("**", "").trim() });
  }
  return clauses;
}

/** The title and the number of the draft, as the head of the document states them. */
export function heading(markdown: string): { title: string; version: string } {
  const title = /^# (.+)$/m.exec(markdown)?.[1];
  const version = /^Draft (\d+(?:\.\d+)*)/m.exec(markdown)?.[1];
  if (!title || !version) throw new Error("The document has no title or no draft number");
  return { title, version };
}

/**
 * The first keyword of the strongest BCP 14 family (MUST, then SHOULD, then MAY), keeping
 * NOT, or `informative` when the clause has no uppercase keyword.
 */
export function clauseLevel(text: string): string {
  const found = text.match(/\b(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY)\b/g) ?? [];
  for (const family of ["MUST", "SHOULD", "MAY"]) {
    const first = found.find((keyword) => keyword.startsWith(family));
    if (first) return first;
  }
  return "informative";
}

/**
 * The identifiers a text cites, as written. A range such as "MW-9 to MW-11" gives every
 * clause between its ends, in the order of `known`.
 */
export function citedClauses(text: string, known: readonly string[]): string[] {
  const id = String.raw`[A-Z]+(?:-[A-Z]+)*-\d+[a-z]?`;
  const cited = new Set(text.match(new RegExp(String.raw`\b${id}\b`, "g")) ?? []);
  for (const [, from = "", to = ""] of text.matchAll(
    new RegExp(String.raw`\b(${id}) to (${id})\b`, "g"),
  )) {
    const [low, high] = [split(from), split(to)];
    if (low.prefix !== high.prefix) continue;
    for (const item of known) {
      const { prefix, number } = split(item);
      if (prefix === low.prefix && number >= low.number && number <= high.number) cited.add(item);
    }
  }
  return [...cited];
}

export function split(id: string): { prefix: string; number: number } {
  const [, prefix = "", number = "0"] = /^(.*)-(\d+)[a-z]?$/.exec(id) ?? [];
  return { prefix, number: Number(number) };
}

/** Every value set in backticks. */
export const codeSpans = (text: string): string[] => [
  ...new Set([...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] as string)),
];
