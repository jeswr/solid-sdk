// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
export const TEMPLATE_APPS = ["docs", "sheets", "notes", "tasks"] as const;
export type TemplateApp = (typeof TEMPLATE_APPS)[number];
export type TemplateContent =
  | { format: "markdown"; markdown: string }
  /** Sheets makes the workbook itself, from the template's id, so its dates start from today. */
  | { format: "workbook" }
  | { format: "tasks"; sections: readonly { name: string; titles: readonly string[] }[] };
export interface BuiltinTemplate {
  id: string;
  name: string;
  description: string;
  app: TemplateApp;
  category: string;
  previewText: string;
  source: "builtin";
  content: TemplateContent;
}
/** What the page will say, line by line, without the Markdown it is written in. */
function pageText(markdown: string): string {
  return markdown
    .split("\n")
    .filter(Boolean)
    .map((line) =>
      line
        .replace(/^#+ /, "")
        .replace(/^- \[ \] /, "☐ ")
        .replace(/^- /, "• "),
    )
    .join("\n");
}
function markdown(
  app: "docs" | "notes",
  id: string,
  name: string,
  category: string,
  description: string,
  body: string,
): BuiltinTemplate {
  return {
    id,
    name,
    app,
    category,
    description,
    previewText: pageText(body),
    source: "builtin",
    content: { format: "markdown", markdown: body },
  };
}
function workbook(
  id: string,
  name: string,
  category: string,
  description: string,
  rows: string[][],
): BuiltinTemplate {
  return {
    id,
    name,
    app: "sheets",
    category,
    description,
    previewText: rows.map((row) => row.join(" · ")).join("\n"),
    source: "builtin",
    content: { format: "workbook" },
  };
}
function tasks(
  id: string,
  name: string,
  sections: { name: string; titles: string[] }[],
): BuiltinTemplate {
  return {
    id,
    name,
    app: "tasks",
    category: "Planning",
    description: `Plan with ${name.toLowerCase()}.`,
    previewText: sections
      .map((section) => `${section.name}: ${section.titles.join(", ")}`)
      .join("\n"),
    source: "builtin",
    content: { format: "tasks", sections },
  };
}
export const BUILTIN_TEMPLATES: readonly BuiltinTemplate[] = [
  markdown(
    "docs",
    "docs-meeting-notes",
    "Meeting notes",
    "Work",
    "Who came, what you covered and what happens next.",
    "# Meeting notes\n\n## Attendees\n\nAdd attendees here.\n\n## Agenda\n\n- Updates\n- Discussion\n\n## Action items\n\n- Owner and next step\n",
  ),
  markdown(
    "docs",
    "docs-project-brief",
    "Project brief",
    "Work",
    "The aim, the goals and the dates on one page.",
    "# Project brief\n\n## Overview\n\nDescribe the project.\n\n## Goals\n\n- Define success\n\n## Timeline\n\nAdd milestones.\n",
  ),
  markdown(
    "docs",
    "docs-letter",
    "Letter",
    "Personal",
    "A greeting, your message and a closing.",
    "# Letter\n\nYour name\n\nDate\n\nDear recipient,\n\nWrite your message here.\n\nKind regards,\n\nYour name\n",
  ),
  markdown(
    "docs",
    "docs-resume",
    "Resume",
    "Personal",
    "Your experience, education and skills.",
    "# Your name\n\nEmail and phone\n\n## Experience\n\n### Role and organisation\n\n- Describe an achievement\n\n## Education\n\nQualification and institution\n\n## Skills\n\n- Add a skill\n",
  ),
  workbook(
    "sheets-budget",
    "Monthly budget",
    "Personal",
    "What comes in, what goes out and what is left over.",
    [
      ["Left over", "825.00", "886.00"],
      ["Category", "Type", "Planned", "Actual"],
      ["Salary", "Income", "2,800.00", "2,800.00"],
      ["Housing", "Expense", "950.00", "950.00"],
      ["Food", "Expense", "320.00", "285.00"],
    ],
  ),
  workbook(
    "sheets-todo",
    "To-do list",
    "Personal",
    "Tasks with a status, a priority and a due date.",
    [
      ["Task", "Status", "Priority"],
      ["Book the dentist", "Done", "High"],
      ["Renew the insurance", "Doing", "High"],
      ["Sort the photos", "To do", "Low"],
    ],
  ),
  workbook(
    "sheets-invoice",
    "Invoice",
    "Work",
    "A bill that works out its amounts, tax and total.",
    [
      ["Item", "Quantity", "Unit price", "Amount"],
      ["Service, by the hour", "8", "45.00", "360.00"],
      ["Materials", "1", "120.00", "120.00"],
      ["Total", "576.00"],
    ],
  ),
  workbook(
    "sheets-weekly-schedule",
    "Weekly schedule",
    "Planning",
    "The hours of one week, from the day you choose.",
    [
      ["Time", "Monday", "Tuesday", "Wednesday"],
      ["12:00", "Lunch", "Lunch", "Lunch"],
    ],
  ),
  workbook(
    "sheets-project-tracker",
    "Project tracker",
    "Planning",
    "Who does what, by when, and how far along it is.",
    [
      ["Task", "Status", "Progress"],
      ["Agree what to do", "Done", "100%"],
      ["First draft", "In progress", "60%"],
      ["Ask for comments", "Not started", "0%"],
    ],
  ),
  markdown(
    "notes",
    "notes-checklist",
    "Checklist",
    "Personal",
    "Three boxes to tick, ready to rename.",
    "# Checklist\n\n- [ ] First item\n- [ ] Second item\n- [ ] Third item\n",
  ),
  markdown(
    "notes",
    "notes-journal",
    "Journal entry",
    "Personal",
    "Prompts for today, gratitude and tomorrow.",
    "# Journal entry\n\n## Today\n\nWhat happened today?\n\n## Gratitude\n\nWhat are you grateful for?\n\n## Tomorrow\n\nWhat would you like to do next?\n",
  ),
  tasks("tasks-project-plan", "Project plan", [
    { name: "Plan", titles: ["Define the goal", "Agree on scope"] },
    { name: "Do", titles: ["Build the first version", "Review with the team"] },
    { name: "Finish", titles: ["Launch", "Reflect on lessons learned"] },
  ]),
  tasks(
    "tasks-weekly-planner",
    "Weekly planner",
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((name) => ({
      name,
      titles: [`Choose ${name}'s priority`],
    })),
  ),
];
export function builtinsForApp(app: TemplateApp): readonly BuiltinTemplate[] {
  return BUILTIN_TEMPLATES.filter((template) => template.app === app);
}
