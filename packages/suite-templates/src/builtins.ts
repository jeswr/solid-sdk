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
    .filter((line) => line && !/^\|[ |-]+\|$/.test(line))
    .map((line) =>
      line
        .replace(/^#+ /, "")
        .replace(/^- \[ \] /, "☐ ")
        .replace(/^- /, "• ")
        .replace(/^\| | \|$/g, "")
        .replaceAll(" | ", " · ")
        .replaceAll("**", ""),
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
    `# Meeting notes

**Date:** Day, month and time

**Place:** Room or link

## Attendees

- Name
- Name

## Agenda

1. What has changed since last time
2. The main topic
3. Anything else

## Notes

What was said, in a few lines for each topic.

## Decisions

- What was agreed, and why

## Action items

| Who | What | By when |
| --- | --- | --- |
| Name | Next step | Date |
| Name | Next step | Date |
`,
  ),
  markdown(
    "docs",
    "docs-project-plan",
    "Project plan",
    "Work",
    "The aim, the steps, the dates and what could go wrong.",
    `# Project plan

One sentence that says what this project will change, and for whom.

## Goals

- What will be true when it is done
- How you will know it worked

## What it leaves out

- Something people may expect that this project won't do

## Timeline

| Step | Who | Finished by |
| --- | --- | --- |
| Plan and agree | Name | Date |
| Make the first version | Name | Date |
| Try it out and improve | Name | Date |
| Finish | Name | Date |

## Risks

| What could go wrong | What you will do about it |
| --- | --- |
| Risk | Plan |

## First steps

- [ ] Agree the goals
- [ ] Ask everyone who needs to help
- [ ] Set a date to look at progress
`,
  ),
  markdown(
    "docs",
    "docs-letter",
    "Letter",
    "Personal",
    "A greeting, your message and a closing.",
    `# Your name

Your address · Your phone or email

Date

Recipient's name

Recipient's address

Dear recipient,

**About: what this letter is about**

Say in one or two sentences why you are writing.

Give the details that the reader needs: dates, amounts and what has happened so far.

Say what you would like to happen next, and how to reach you.

Kind regards,

Your name
`,
  ),
  markdown(
    "docs",
    "docs-cv",
    "CV",
    "Personal",
    "Your experience, education and skills on one page.",
    `# Your name

Email · Phone · Town

## Profile

Two or three lines about what you do well and what you are looking for.

## Experience

### Job title, organisation

Month and year to today

- Something you achieved, with a number if you have one
- Something you were responsible for

### Job title, organisation

Month and year to month and year

- Something you achieved

## Education

### Qualification, school or university

Year to year

## Skills

- Skill
- Language and level

## References

Available on request.
`,
  ),
  markdown(
    "docs",
    "docs-report",
    "Report",
    "Work",
    "Findings and recommendations, with the summary first.",
    `# Report

**Author:** Name

**Date:** Day and month

## Summary

The main finding and what you recommend, for people who read nothing else.

## Background

Why this was looked into, and the question it answers.

## What we did

How the information was gathered, and from whom.

## Findings

### First finding

What you found, and how you know.

| Measure | Before | Now |
| --- | --- | --- |
| Name | Number | Number |

### Second finding

What you found, and how you know.

## Recommendations

1. What should happen, who should do it and by when
2. What should happen, who should do it and by when

## Sources

- Title, author and date
`,
  ),
  markdown(
    "docs",
    "docs-weekly-update",
    "Weekly update",
    "Work",
    "What got done, what is next and where you need help.",
    `# Weekly update

**Week of:** Date

## In short

One or two sentences on how the week went.

## Done

- Something finished
- Something finished

## Next week

- [ ] The most important thing
- [ ] The next thing

## Where help is needed

- What is stuck, and who could help

## Numbers

| Measure | Last week | This week |
| --- | --- | --- |
| Name | Number | Number |
`,
  ),
  markdown(
    "docs",
    "docs-event-plan",
    "Event plan",
    "Planning",
    "Guests, tasks, costs and the running order of the day.",
    `# Event plan

**What:** Name of the event

**When:** Date and time

**Where:** Place

## Guests

| Name | Coming? | Needs |
| --- | --- | --- |
| Name | Yes | Food or access needs |

## To do

- [ ] Book the place
- [ ] Send the invitations
- [ ] Order food and drink
- [ ] Ask people to help on the day

## Running order

| Time | What | Who |
| --- | --- | --- |
| 10:00 | Set up | Name |
| 12:00 | Guests arrive | Name |
| 15:00 | Clear away | Everyone |

## Costs

| Item | Planned | Paid |
| --- | --- | --- |
| Place | Amount | Amount |
| Food | Amount | Amount |
`,
  ),
  markdown(
    "docs",
    "docs-recipe",
    "Recipe",
    "Personal",
    "Ingredients, method and notes for next time.",
    `# Recipe

**Serves:** 4

**Takes:** 20 minutes to prepare, 40 minutes to cook

## Ingredients

- 200 g first ingredient
- 2 tablespoons second ingredient
- A pinch of salt

## Method

1. Heat the oven to 180 °C.
2. Mix the ingredients.
3. Bake until golden, then leave to cool.

## Notes

What you changed, and what to try next time.
`,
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
