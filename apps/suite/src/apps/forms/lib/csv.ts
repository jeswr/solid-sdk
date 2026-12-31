// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { type Answer, answerTexts } from "./answers";
import { asked, cellsOf, type FormModel } from "./questions";
import { assessment } from "./quiz";

/** What starts a formula, unless it is a plain negative number, which is data. */
const FORMULA = String.raw`(?!-\d+(?:\.\d+)?\s*(?:$|[;\t\r\n]))[=+\-@|＝＋－＠]`;
const AT_START = new RegExp(String.raw`^(?=[\s\p{Cc}\p{Cf}]*${FORMULA})`, "u");
/** Some spreadsheets split on semicolons or tabs, and then a cell can start inside this one. */
const INSIDE = new RegExp(String.raw`(?<=[;\t\r\n][\s\p{Cc}\p{Cf}"]*)(?=${FORMULA})`, "gu");

/** A time that reads well and still sorts, such as 2026-05-01 14:30. */
const localTime = (at: Date) =>
  new Date(at.getTime() - at.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");

/**
 * RFC 4180: always quote, double embedded quotes, and end records with CRLF. Answers are written by
 * anyone, so an apostrophe goes before anything that a spreadsheet would run as a formula.
 */
export function answersCsv(
  form: FormModel,
  answers: readonly Answer[],
  /** For Sheets, which keeps every cell as text and never runs one that it is given. */
  { forSheets = false } = {},
): string {
  const fields = asked(form).flatMap(cellsOf);
  const results = answers.map(({ values }) => assessment(form, values));
  const marked = results.some(Boolean);
  const cell = (value: string) => {
    const safe = forSheets ? value : value.replace(AT_START, "'").replace(INSIDE, "'");
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = [
    [
      "Sent",
      "Says they are (not checked)",
      ...(marked ? ["Marks", "Out of"] : []),
      ...fields.map((field) => field.label ?? "Question"),
    ].map(cell),
    ...answers.map(({ sent, sender, values, files }, index) => [
      cell(sent ? (forSheets ? localTime(sent) : sent.toISOString()) : ""),
      cell(sender ?? ""),
      ...(marked
        ? [results[index]].flatMap((all) =>
            all && !all.pending
              ? [cell(String(all.got)), cell(String(all.of))]
              : [cell(""), cell("")],
          )
        : []),
      ...fields.map((field) => cell(answerTexts(field, values, files, true).join("; "))),
    ]),
  ];
  return `${rows.map((row) => row.join(",")).join("\r\n")}\r\n`;
}

/** A file name from the form's title. */
export function csvName(form: FormModel): string {
  const name = (form.label ?? "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60)
    .toLowerCase();
  return `${name || "form"}-answers.csv`;
}
