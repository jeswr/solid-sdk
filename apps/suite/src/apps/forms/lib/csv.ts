// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { type Answer, answerTexts } from "./answers";
import { asked, type FormModel } from "./questions";

/**
 * RFC 4180: always quote, double embedded quotes, and end records with CRLF. Answers are written by
 * anyone, so a cell that a spreadsheet would run as a formula starts with an apostrophe.
 */
export function answersCsv(form: FormModel, answers: readonly Answer[]): string {
  const fields = asked(form);
  const cell = (value: string) => {
    const safe = /^[\s\p{Cc}\p{Cf}]*[=+\-@|＝＋－＠]/u.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  // A plain negative number is data, not a formula.
  const answer = (text: string) => (/^-?\d+(\.\d+)?$/.test(text) ? `"${text}"` : cell(text));
  const rows = [
    [
      "Sent",
      "Says they are (not checked)",
      ...fields.map((field) => field.label ?? "Question"),
    ].map(cell),
    ...answers.map(({ sent, sender, values }) => [
      cell(sent?.toISOString() ?? ""),
      cell(sender ?? ""),
      ...fields.map((field) => answer(answerTexts(field, values).join("; "))),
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
