// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { type Answer, answerTexts, sentText } from "./answers";
import { asked, type FormModel } from "./questions";

/** What starts a formula, unless it is a plain negative number, which is data. */
const FORMULA = String.raw`(?!-\d+(?:\.\d+)?\s*(?:$|[;\t\r\n]))[=+\-@|＝＋－＠]`;
const AT_START = new RegExp(String.raw`^(?=[\s\p{Cc}\p{Cf}]*${FORMULA})`, "u");
/** Some spreadsheets split on semicolons or tabs, and then a cell can start inside this one. */
const INSIDE = new RegExp(String.raw`(?<=[;\t\r\n][\s\p{Cc}\p{Cf}"]*)(?=${FORMULA})`, "gu");

/**
 * RFC 4180: always quote, double embedded quotes, and end records with CRLF. Answers are written by
 * anyone, so an apostrophe goes before anything that a spreadsheet would run as a formula.
 */
export function answersCsv(
  form: FormModel,
  answers: readonly Answer[],
  /** For our own Sheets, which never runs a cell of a CSV file and would show the apostrophe. */
  { asWritten = false }: { asWritten?: boolean } = {},
): string {
  const fields = asked(form);
  const cell = (value: string) => {
    const safe = asWritten ? value : value.replace(AT_START, "'").replace(INSIDE, "'");
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = [
    [
      "Sent",
      "Says they are (not checked)",
      ...fields.map((field) => field.label ?? "Question"),
    ].map(cell),
    ...answers.map(({ sent, sender, values }) => [
      cell(asWritten && sent ? sentText(sent) : (sent?.toISOString() ?? "")),
      cell(sender ?? ""),
      ...fields.map((field) => cell(answerTexts(field, values).join("; "))),
    ]),
  ];
  return `${rows.map((row) => row.join(",")).join("\r\n")}\r\n`;
}

/** A form's title as a file name, without an ending. */
export function fileName(title: string | undefined): string {
  const name = (title ?? "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60)
    .toLowerCase();
  return name || "form";
}
export const csvName = (form: FormModel) => `${fileName(form.label)}-answers.csv`;
