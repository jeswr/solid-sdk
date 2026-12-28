// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it } from "vitest";
import { parseTaskImport } from "../../src/apps/tasks/lib/import/file";

const csv = "TYPE,CONTENT,DATE\ntask,Local,2026-07-01T15:30:00";
const json = '{"kind":"tasks#taskLists","items":[]}';
const parse = (text: string, name = "", type = "") =>
  parseTaskImport(text, { name, type, timeZone: "Europe/London" });

describe("task import format detection", () => {
  it.each([
    ["Tasks.JSON", "application/json", json],
    ["export", "APPLICATION/JSON; charset=utf-8", json],
    ["wrong.csv", "text/csv", `\uFEFF  ${json}`],
    ["unknown", "", json],
  ])("recognises Google JSON from metadata or content: %s", (name, type, text) => {
    expect(parse(text, name, type)).toEqual({ kind: "google", projects: [] });
  });
  it.each([
    ["Work.CSV", "text/csv"],
    ["Work", "text/csv"],
    ["wrong.json", "application/json"],
    ["unknown", ""],
  ])("recognises CSV and preserves the browser time zone: %s", (name, type) => {
    const result = parse(csv, name, type);
    expect(result.kind).toBe("todoist");
    expect(result.projects[0]?.name).toBe(name.replace(/\.csv$/i, ""));
    expect(result.projects[0]?.tasks[0]?.due?.dateTime).toBe("2026-07-01T14:30:00.000Z");
  });
  it.each([
    ["Tasks.json", ""],
    ["export", "application/json"],
    ["unknown", ""],
  ])("reports malformed JSON safely: %s", (name, type) => {
    expect(() => parse('{"SECRET":', name, type)).toThrow("INVALID_JSON");
  });
  it("uses JSON metadata for an invalid non-object document", () => {
    expect(() => parse("null", "Tasks.json")).toThrow("INVALID_DATA");
    expect(() => parse("null", "export", "application/json")).toThrow("INVALID_DATA");
    expect(() => parse("[]")).toThrow("INVALID_DATA");
  });
  it("uses CSV metadata for invalid CSV and rejects unsupported input", () => {
    expect(() => parse("invalid", "Work.csv")).toThrow("INVALID_CSV");
    expect(() => parse("invalid", "export", "text/csv")).toThrow("INVALID_CSV");
    expect(() => parse("invalid", "notes.txt", "text/plain")).toThrow(
      "Unsupported task import file",
    );
  });
});

describe("a project exported from Todoist", () => {
  const now = new Date("2026-12-24T17:00:00Z");
  const header =
    "TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE,DURATION,DURATION_UNIT,DEADLINE,DEADLINE_LANG";
  const row = (title: string, date = "", { author = "Avery (123)", lang = "en" } = {}) =>
    `task,${title},,4,1,${author},,"${date}",${lang},Europe/London,None,None,,`;
  const read = (...rows: string[]) => {
    const project = parseTaskImport([header, ...rows].join("\n"), {
      name: "Home.csv",
      type: "text/csv",
      timeZone: "Europe/London",
      now,
    }).projects[0];
    if (!project) throw new Error("Missing project");
    return project;
  };
  // Every date and repeat used to arrive as text in the description, on a task with neither.
  it.each([
    ["27 Dec", "2026-12-27", undefined],
    ["Dec 27", "2026-12-27", undefined],
    // Overdue: Todoist leaves the current year out, so this is not next November.
    ["3 Nov", "2026-11-03", undefined],
    ["Jan 3 2027", "2027-01-03", undefined],
    ["3 Jan 2027 14:00", "2027-01-03T14:00:00.000Z", undefined],
    // A fixed date with a time, as it was typed into Todoist.
    ["2027-01-02 09:00", "2027-01-02T09:00:00.000Z", undefined],
    ["every day", "2026-12-24", { frequency: "DAILY", interval: 1 }],
    ["every day at 9am", "2026-12-25T09:00:00.000Z", { frequency: "DAILY", interval: 1 }],
    ["ev mon, fri", "2026-12-25", { byDay: ["Monday", "Friday"] }],
    ["each tuesday", "2026-12-29", { byDay: ["Tuesday"] }],
    ["every workday", "2026-12-24", { frequency: "WEEKLY" }],
    ["every 3rd friday", "2027-01-15", { bySetPos: 3 }],
    ["every quarter", "2026-12-24", { frequency: "MONTHLY", interval: 3 }],
    ["every 1", "2027-01-01", { byMonthDay: 1 }],
    ["every 12", "2027-01-12", { byMonthDay: 12 }],
    ["every 23", "2027-01-23", { byMonthDay: 23 }],
    ["every 27 jan", "2027-01-27", { frequency: "YEARLY" }],
    ["every Jan 27", "2027-01-27", { frequency: "YEARLY" }],
  ])("reads the date %s", (text, due, recurrence) => {
    const { tasks, warnings } = read(row("Task", text));
    const task = tasks[0];
    expect(task?.due?.kind === "date" ? task.due.date : task?.due?.dateTime).toBe(due);
    if (recurrence) expect(task?.recurrence).toMatchObject(recurrence);
    else expect(task).not.toHaveProperty("recurrence");
    expect(task).not.toHaveProperty("dueText");
    expect(warnings).toEqual([]);
  });
  // In a zone ahead of UTC, 1 January at nine was read as already past on New Year's Eve in UTC.
  it.each([
    ["Pacific/Auckland", "1 Jan 09:00", "2025-12-31T20:00:00.000Z"],
    ["Pacific/Auckland", "Jan 1st, 9am", "2025-12-31T20:00:00.000Z"],
    ["America/Los_Angeles", "31 Dec 23:00", "2027-01-01T07:00:00.000Z"],
  ])("reads a date without its year in this year, in %s", (timeZone, text, due) => {
    const { projects } = parseTaskImport(
      `TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE\ntask,Call,,4,1,,,"${text}",en,${timeZone}\n`,
      { name: "Work.csv", type: "text/csv", timeZone, now },
    );
    expect(projects[0]?.tasks[0]?.due).toMatchObject({ dateTime: due });
  });
  it.each([
    ["tomorrow", "en"],
    ["every 27 foo", "en"],
    ["every 45", "en"],
    ["31 Feb", "en"],
    // One date that cannot be read used to refuse the whole file.
    ["2027-02-31", "en"],
    ["2027-02-31 09:00", "en"],
    ["every 31 feb", "en"],
    ["every day starting 3 Jan", "en"],
    ["jeden Tag", "de"],
    ["27 Dec", "nl"],
  ])("keeps %s (%s) as text rather than guess", (text, lang) => {
    const { tasks, warnings } = read(row("Task", text, { lang }));
    expect(tasks[0]).toMatchObject({ dueText: text });
    expect(tasks[0]).not.toHaveProperty("due");
    expect(warnings).toEqual([{ code: "UNPARSED_DATE", line: 2 }]);
  });
  it("says when a repeat counted from completion changes", () => {
    const { tasks, warnings } = read(row("Water plants", "every! 3 days"));
    expect(tasks[0]).toMatchObject({
      dueText: "every! 3 days",
      due: { date: "2026-12-24" },
      recurrence: { frequency: "DAILY", interval: 3 },
    });
    expect(warnings).toEqual([{ code: "REPEAT_FROM_COMPLETION", line: 2 }]);
  });
  // Each task's description used to end with "Author: Avery (123)" and "Date language: en".
  it("leaves out a name and language that say the same on every task", () => {
    const alone = read(row("One"), "note,Remember,,,,Avery (123),,,,,,,,", row("Two", "27 Dec"));
    expect(alone.tasks.map(({ author, dateLang }) => author + dateLang)).toEqual(["", ""]);
    expect(alone.tasks[0]?.comments[0]?.author).toBe("");
    const shared = read(row("One"), row("Two", "", { author: "Blake (456)" }));
    expect(shared.tasks.map(({ author }) => author)).toEqual(["Avery (123)", "Blake (456)"]);
    const owned = read(row("One", "", { author: "https://avery.example/#me" }));
    expect(owned.tasks[0]?.author).toBe("https://avery.example/#me");
  });
});
