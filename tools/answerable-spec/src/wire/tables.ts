// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import { ANS, NS, RDFS, SKOS } from "../names.ts";

const UNITS: Record<string, string> = { H: "hours", M: "minutes" };

/** 65536 prints as 65,536 and PT24H as 24 hours. */
function amount(value: string): string {
  const [, length, unit] = /^PT(\d+)([HM])$/.exec(value) ?? [];
  if (length && unit) return `${length} ${UNITS[unit]}`;
  if (/^\d+$/.test(value)) return Number(value).toLocaleString("en-US");
  throw new Error(`No way to print the limit ${value}`);
}

/** The two tables of the wire format as the document prints them, inside a list item. */
export function wireTables(data: Store) {
  const lists = data.extractLists();
  const one = (subject: string, property: string) => {
    const [value, ...rest] = data.getObjects(subject, property, null);
    if (!value || rest.length) throw new Error(`${subject} needs exactly one ${property}`);
    return value.value;
  };
  const code = (reason: string) => `\`${one(reason, `${SKOS}notation`)}\``;
  const list = (subject: string, property: string) =>
    (lists[one(subject, property)] ?? []).map((term) => term.value);
  const codes = (limit: string) =>
    data.getObjects(limit, `${ANS}reasonOrder`, null).length
      ? list(limit, `${ANS}reasonOrder`).map(code).join(" or ")
      : code(one(limit, `${ANS}replyReason`));
  const table = (name: string, header: string[], cells: (row: string) => string[]) => {
    const rows = list(`${NS}table/${name}`, `${ANS}rows`).map(cells);
    const lines = [header, header.map(() => "---"), ...rows];
    return {
      name,
      text: lines
        .map((line, index) => (index === 1 ? `  |${line.join("|")}|` : `  | ${line.join(" | ")} |`))
        .join("\n"),
    };
  };
  return [
    table("limits", ["What is limited", "Limit", "Code"], (limit) => [
      one(limit, `${ANS}limitsWhat`),
      amount(one(limit, `${ANS}atMost`)),
      codes(limit),
    ]),
    table("signature-types", ["What is signed", "`typ`"], (type) => [
      one(type, `${RDFS}label`),
      `\`${one(type, `${SKOS}notation`)}\``,
    ]),
  ];
}
