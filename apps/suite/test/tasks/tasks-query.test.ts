// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  filterTasks,
  parseFilterQuery,
  serializeFilterQuery,
  unwritten,
  writeFilter,
} from "../../src/apps/tasks/lib/views/filter-query";
import { MAX_QUERY, parseQuery, quoteName } from "../../src/apps/tasks/lib/views/query";
import { queryProjects } from "../../src/apps/tasks/lib/views/query-projects";
import { webId } from "./pod";
import { view } from "./tasks-views-fixtures";

// A Sunday.
const now = new Date("2026-10-25T12:00:00Z");
const home = "https://pod.test/home.ttl";
const work = "https://pod.test/work.ttl";
const projects = [
  { url: home, title: "Home", labels: [{ id: `${home}#rent`, name: "Bills" }] },
  {
    url: work,
    title: "Work & travel",
    labels: [
      { id: `${work}#bills`, name: "bILLS" },
      { id: `${work}#wait`, name: "waiting for reply" },
    ],
    sections: [{ id: `${work}#next`, name: "Up next" }],
  },
];
const tasks = [
  view("Rent", {
    projectUrl: home,
    priority: 1,
    labelIds: [`${home}#rent`],
    assignee: webId,
    allDay: "2026-10-25",
    recurring: true,
  }),
  view("Expenses", {
    projectUrl: work,
    priority: 2,
    labelIds: [`${work}#bills`],
    allDay: "2026-10-24",
    sectionId: `${work}#next`,
  }),
  view("Train", {
    projectUrl: work,
    labelIds: [`${work}#wait`],
    allDay: "2026-10-26",
    assignee: "https://other.test/#me",
  }),
  view("Later", { projectUrl: home, priority: 3, due: new Date("2026-11-01T09:00:00Z") }),
  view("Undated", { projectUrl: work, parentId: `${work}#parent` }),
  view("Closed", { projectUrl: home, state: "closed", allDay: "2026-10-25" }),
];
const match = (text: string) => {
  expect(parseQuery(text).error).toBeUndefined();
  return filterTasks(tasks, { v: 2, text }, projects, now, webId).map((task) => task.title);
};

describe("filters written as text", () => {
  it.each([
    ["all", ["Rent", "Expenses", "Train", "Later", "Undated"]],
    ["View all", ["Rent", "Expenses", "Train", "Later", "Undated"]],
    ["today", ["Rent"]],
    ["Tomorrow", ["Train"]],
    ["yesterday", ["Expenses"]],
    ["overdue", ["Expenses"]],
    ["od", ["Expenses"]],
    ["no date", ["Undated"]],
    ["recurring", ["Rent"]],
    ["no priority", ["Train", "Undated"]],
    ["no labels", ["Later", "Undated"]],
    ["no section", ["Rent", "Train", "Later", "Undated"]],
    ["subtask", ["Undated"]],
    ["assigned", ["Rent", "Train"]],
    ["assigned to: me", ["Rent"]],
    ["assigned to others", ["Train"]],
    ["unassigned", ["Expenses", "Later", "Undated"]],
    ["p1", ["Rent"]],
    ["priority 3", ["Later"]],
    ["7 days", ["Rent", "Train"]],
    ["next 8  days", ["Rent", "Train", "Later"]],
    ["search: Expen", ["Expenses"]],
    ["@bills", ["Rent", "Expenses"]],
    ["@wait*", ["Train"]],
    ["#home", ["Rent", "Later"]],
    ["#Work \\& travel", ["Expenses", "Train", "Undated"]],
    ["/up next", ["Expenses"]],
    ["/nowhere", []],
    ["due before: 26 October 2026", ["Rent", "Expenses"]],
    ["after 26 October 2026", ["Later"]],
    ["26 October 2026", ["Train"]],
    ["due before: 2026-10-26", ["Rent", "Expenses"]],
    ["due before: 2026-10-26 9am", ["Rent", "Expenses"]],
    ["due: 1 November 2026 9am", ["Later"]],
  ])("reads %s", (text, titles) => expect(match(text)).toEqual(titles));

  it("matches names with a star anywhere, and never the same letters twice", () => {
    expect(match("@*for*")).toEqual(["Train"]);
    expect(match("@w*for*reply")).toEqual(["Train"]);
    expect(match("@w*nothing*y")).toEqual([]);
    expect(match("@x*")).toEqual([]);
    // "bills" has two l's, so three can't match.
    expect(match("@bil*lls")).toEqual([]);
  });

  it("joins conditions: not before and, and before or, with brackets first", () => {
    expect(match("today | overdue & p2")).toEqual(["Rent", "Expenses"]);
    expect(match("(today | overdue) & p2")).toEqual(["Expenses"]);
    expect(match("!no date & !@bills")).toEqual(["Train", "Later"]);
    expect(match("!(today | overdue)")).toEqual(["Train", "Later", "Undated"]);
    expect(match("search: a!b | today")).toEqual(["Rent"]);
  });

  it.each([
    ["", "Write what to look for"],
    ["today &", "missing at the end"],
    ["| today", 'missing before "|"'],
    ["(today", "not closed"],
    ["today)", "closing bracket too many"],
    ["today (p1)", "Join conditions"],
    ["@", "label name after @"],
    ["#", "project name after #"],
    ["/ ", "section name after /"],
    ["milk", 'search: milk"'],
    ["due before: whenever", '"whenever" is not a date'],
    ["every friday", "doesn't know"],
    // These used to match everything due that day, whatever else they said.
    ["tomorrow #Work", "Join conditions"],
    ["tomorrow @nope", "Join conditions"],
    ["friday p1", "Join conditions"],
    ["due before: friday @x", '"friday @x" is not a date'],
    // March to some readers, April to others.
    ["due before: 3/4/2027", "Write the month"],
    ["due before: 3-4-2027", "Write the month"],
    ["due before: 3.4.2027", "Write the month"],
    ["C\\* x", 'know "C* x"'],
    [`search: ${"x".repeat(MAX_QUERY)}`, "under 500"],
  ])("says what is wrong with %j", (text, error) => {
    expect(parseQuery(text).error).toContain(error);
    expect(filterTasks(tasks, { v: 2, text }, projects, now, webId)).toEqual([]);
  });

  it("is stored as version 2, which releases that only know the choices skip", () => {
    const payload = serializeFilterQuery({ v: 2, text: "today & p1" });
    expect(payload).toBe('{"v":2,"text":"today & p1"}');
    expect(parseFilterQuery(payload)).toEqual({ v: 2, text: "today & p1" });
    expect(parseFilterQuery('{"v":2,"text":"today &"}')).toBeUndefined();
    expect(parseFilterQuery('{"v":2,"text":4}')).toBeUndefined();
  });

  it("turns ticked choices into text that finds the same tasks", () => {
    expect(quoteName("a & (b)")).toBe("a \\& \\(b\\)");
    const query = {
      v: 1 as const,
      projects: [home, work, "https://gone.test/p.ttl"],
      labels: ["Bills"],
      priorities: [1 as const, 2 as const],
      due: "today" as const,
      assignedToMe: true,
      text: " rent ",
    };
    const text = writeFilter(query, projects);
    expect(text).toBe(
      "(#Home | #Work \\& travel) & @Bills & (p1 | p2) & today & assigned to me & search: rent",
    );
    expect(match(text)).toEqual(["Rent"]);
    expect(writeFilter({ v: 1, due: "next7" }, projects)).toBe("7 days");
    expect(writeFilter({ v: 1, due: "none" }, projects)).toBe("no date");
    expect(writeFilter({ v: 1, due: "overdue" }, projects)).toBe("overdue");
    expect(writeFilter({ v: 1 }, projects)).toBe("");
  });

  it("says which choices text can't hold", () => {
    const gone = ["https://gone.test/p.ttl", "https://gone.test/q.ttl"];
    expect(unwritten({ v: 1, projects: [home, ...gone.slice(1)] }, projects)).toEqual([
      "1 project not open now",
    ]);
    expect(unwritten({ v: 1, projects: gone, includeCompleted: true }, projects)).toEqual([
      "2 projects not open now",
      "completed tasks",
    ]);
    expect(unwritten({ v: 1 }, projects)).toEqual([]);
  });

  it("finds names with a star or outer spaces of their own", () => {
    const named = (title: string) => [{ url: home, title, labels: [] }];
    const found = (text: string, title: string) =>
      filterTasks(tasks, { v: 2, text }, named(title), now, webId).length > 0;
    expect(quoteName("C* x")).toBe("C\\* x");
    expect(found("#C\\* x", "C* x")).toBe(true);
    expect(found("#C\\* x", "Cat x")).toBe(false);
    expect(found("#C* x", "Cat x")).toBe(true);
    expect(found("#Padded", " Padded ")).toBe(true);
    expect(found("#Pad*", " Padded ")).toBe(true);
  });

  it("knows each stored project by name", () => {
    const tracker = { labels: [], sections: [] };
    expect(
      queryProjects([{ url: home, tracker }] as unknown as Parameters<typeof queryProjects>[0]),
    ).toEqual([{ url: home, title: "Project", labels: [], sections: [] }]);
  });
});
