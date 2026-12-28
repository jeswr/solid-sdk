// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import {
  filterTasks,
  parseFilterQuery,
  serializeFilterQuery,
  unwritten,
  writeFilter,
} from "../../src/apps/tasks/lib/views/filter-query";
import { addExample, MAX_QUERY, parseQuery, quoteName } from "../../src/apps/tasks/lib/views/query";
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
    created: new Date("2026-10-25T08:00:00Z"),
  }),
  view("Expenses", {
    projectUrl: work,
    priority: 2,
    labelIds: [`${work}#bills`],
    allDay: "2026-10-24",
    sectionId: `${work}#next`,
    created: new Date("2026-09-01T08:00:00Z"),
  }),
  view("Train", {
    projectUrl: work,
    labelIds: [`${work}#wait`],
    allDay: "2026-10-26",
    assignee: "https://other.test/#me",
    created: new Date("2026-10-23T08:00:00Z"),
  }),
  view("Later", {
    projectUrl: home,
    priority: 3,
    due: new Date("2026-11-01T09:00:00Z"),
    created: new Date("2025-12-25T09:00:00Z"),
  }),
  view("Undated", { projectUrl: work, parentId: `${work}#parent`, created: undefined }),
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
    ["no time", ["Rent", "Expenses", "Train", "Undated"]],
    ["!no time", ["Later"]],
    ["!/*", ["Rent", "Train", "Later", "Undated"]],
    ["next 7 days", ["Rent", "Train"]],
    ["date: yesterday", ["Expenses"]],
    ["date before: next Monday", ["Rent", "Expenses"]],
    ["date after: +0 days", ["Train", "Later"]],
    ["due after: +1 week", []],
    ["due before: 1 day ago", []],
    ["due before: 2 weeks ago", []],
    ["created: today", ["Rent"]],
    // The last Friday, not the next one.
    ["created: Friday", ["Train"]],
    ["created on: 25 December", ["Later"]],
    ["created before: -30 days", ["Expenses", "Later"]],
    ["created before: 30 days ago", ["Expenses", "Later"]],
    ["created before:-30 days", ["Expenses", "Later"]],
    ["created   before  :   -30 DAYS", ["Expenses", "Later"]],
    ["date before:2026-10-26", ["Rent", "Expenses"]],
    ["assigned   to :me", ["Rent"]],
    ["assigned to:others", ["Train"]],
    ["created after: 1 September 2026", ["Rent", "Train"]],
    ["created: tomorrow", []],
    ["assigned to: https://other.test/#me", ["Train"]],
    ["assigned to: Mira", []],
    ["##Home", ["Rent", "Later"]],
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
    ["##", "project name after ##."],
    ["created before: whenever", '"whenever" is not a date'],
    ["created before:", "Write a date after"],
    ["date:", "Write a date after"],
    ["assigned to:", "Write a name after"],
    ["assigned to", "Write a name after"],
    ["completed", 'doesn\'t know "completed"'],
    ["assigned by: me", "doesn't know"],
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
    expect(parseFilterQuery('{"v":2,"text":"all","projects":[]}')).toBeUndefined();
  });

  it.each([
    ["", "no time"],
    ["p1 & ", "p1 & no time"],
    ["p1 |", "p1 | no time"],
    ["p1 & !", "p1 & !no time"],
    ["(", "(no time"],
    ["(p1 | p2)", "(p1 | p2) & no time"],
    ["p1 | p2", "(p1 | p2) & no time"],
    ["#R\\&", "#R\\& & no time"],
    ["#A\\|B", "#A\\|B & no time"],
  ])("adds a word after %j without replacing the draft or duplicating an operator", (draft, expected) => {
    expect(addExample(draft, "no time")).toBe(expected);
  });

  it("matches whole creation days across the end of British Summer Time", () => {
    // 9 October to 8 November is 30 calendar days, including a 25-hour day.
    const clock = new Date(2026, 10, 8, 23, 45);
    const rows = [
      view("Earlier", { created: new Date(2026, 9, 8, 23, 59) }),
      view("Start", { created: new Date(2026, 9, 9, 0, 0) }),
      view("End", { created: new Date(2026, 9, 9, 23, 59) }),
      view("Later", { created: new Date(2026, 9, 10, 0, 0) }),
      view("Missing", { created: undefined }),
      view("Unreadable", { created: new Date(Number.NaN) }),
    ];
    const created = (text: string) =>
      filterTasks(rows, { v: 2, text }, projects, clock, webId).map((task) => task.title);
    expect(created("created before: -30 days")).toEqual(["Earlier"]);
    expect(created("created on: 30 days ago")).toEqual(["Start", "End"]);
    expect(created("created after: -30 days")).toEqual(["Later"]);
  });

  it("uses the last leap day when a creation date has no year", () => {
    const rows = [
      view("Leap", { created: new Date(2024, 1, 29) }),
      view("Ordinary", { created: new Date(2025, 2, 1) }),
    ];
    expect(filterTasks(rows, { v: 2, text: "created: 29 February" }, projects, now, webId)).toEqual(
      [rows[0]],
    );
    const leap = view("Next leap", { allDay: "2028-02-29" });
    for (const from of [new Date(2024, 2, 1), now, new Date(2028, 1, 29)])
      expect(filterTasks([leap], { v: 2, text: "date: Feb 29" }, projects, from, webId)).toEqual([
        leap,
      ]);
    expect(() =>
      filterTasks([leap], { v: 2, text: "date: Feb 29" }, projects, new Date(Number.NaN), webId),
    ).toThrow("Invalid date.");
  });

  it("negates a whole example, including its second condition", () => {
    expect(addExample("p1 & !", "#Work & no date")).toBe("p1 & !(#Work & no date)");
  });

  it("does not confuse midnight with an all-day task, or match closed tasks", () => {
    const rows = [
      view("Midnight", { due: new Date(2026, 9, 25, 0) }),
      view("All day", { due: new Date(2026, 9, 25, 0), allDay: "2026-10-25" }),
      view("Later", { due: undefined }),
      view("Done", { state: "closed", due: undefined }),
    ];
    expect(filterTasks(rows, { v: 2, text: "no time" }, projects, now, webId)).toEqual(
      rows.slice(1, 3),
    );
    expect(filterTasks(rows, { v: 2, text: "!no time" }, projects, now, webId)).toEqual([rows[0]]);
  });

  it("keeps sections local to a project when two trackers use the same identifier", () => {
    const id = `${work}#next`;
    const rows = [home, work].map((url) => view(url, { projectUrl: url, sectionId: id }));
    expect(filterTasks(rows, { v: 2, text: "/Up next" }, projects, now, webId)).toEqual([rows[1]]);
  });

  it("matches an assignee address exactly, preserving the path and fragment", () => {
    const address = "https://pod.test/People#Alice";
    const rows = [address, "https://pod.test/people#Alice", "https://pod.test/People#alice"].map(
      (assignee) => view(assignee, { assignee }),
    );
    const nameOf = vi.fn(() => "Alice");
    for (const prefix of ["assigned to: ", "Assigned   TO:", "assigned to "]) {
      expect(
        filterTasks(rows, { v: 2, text: prefix + address }, projects, now, webId, nameOf),
      ).toEqual([rows[0]]);
    }
    expect(nameOf).not.toHaveBeenCalled();
  });

  it("looks up each person once, and only for a filter that needs a name", () => {
    const mira = "https://other.test/#me";
    const nameOf = vi.fn(() => "Mira  Patel");
    const rows = ["Train", "Bus"].map((title) => view(title, { assignee: mira }));
    for (const text of ["no time", "assigned to: me", "assigned to others", `assigned to:${mira}`])
      expect(parseQuery(text).usesNames).toBe(false);
    expect(
      filterTasks(rows, { v: 2, text: `assigned to:${mira}` }, projects, now, webId, nameOf),
    ).toEqual(rows);
    expect(nameOf).not.toHaveBeenCalled();
    const text = "no time & assigned   TO:MIRA Patel";
    expect(parseQuery(text).usesNames).toBe(true);
    expect(filterTasks(rows, { v: 2, text }, projects, now, webId, nameOf)).toEqual(rows);
    expect(nameOf).toHaveBeenCalledExactlyOnceWith(mira);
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

  it("finds people by first name, full name or a star, and nobody for a task without one", () => {
    const found = (text: string) =>
      filterTasks(tasks, { v: 2, text }, projects, now, webId, (id) =>
        id === webId ? "You" : " Mira Patel ",
      ).map((task) => task.title);
    for (const name of ["mira", "Mira Patel", "MIR*"])
      expect(found(`assigned to: ${name}`)).toEqual(["Train"]);
    expect(found("assigned to Patel")).toEqual([]);
    expect(found("assigned to: me | assigned to: mira")).toEqual(["Rent", "Train"]);
  });

  it("finds a project with everything inside it after ##, even when parents go in a circle", () => {
    const at = (name: string) => `https://pod.test/${name}.ttl`;
    const nested = [
      { url: at("bath"), title: "Bathroom", labels: [], parent: at("house") },
      { url: at("house"), title: "House", labels: [], parent: at("life") },
      { url: at("life"), title: "Life", labels: [] },
      { url: at("hash"), title: "#Life", labels: [] },
      { url: at("a"), title: "A", labels: [], parent: at("b") },
      { url: at("b"), title: "B", labels: [], parent: at("a") },
    ];
    const rows = nested.map(({ url, title }) => view(title, { projectUrl: url }));
    const found = (text: string) =>
      filterTasks(rows, { v: 2, text }, nested, now, webId).map((task) => task.title);
    expect(found("#Life")).toEqual(["Life"]);
    // A project really called "#Life" was found this way before ## meant sub-projects.
    expect(found("##Life")).toEqual(["Bathroom", "House", "Life", "#Life"]);
    expect(found("##house & !#house")).toEqual(["Bathroom"]);
    expect(found("##A")).toEqual(["A", "B"]);
    const literal = writeFilter({ v: 1, projects: [at("hash")] }, nested);
    expect(literal).toBe("# #Life");
    expect(found(literal)).toEqual(["#Life"]);
  });

  it("knows which project each one is inside", () => {
    const tracker = (id: string, parent?: string) => ({ id, parent, labels: [], sections: [] });
    const list = [
      { url: home, tracker: tracker(`${home}#this`) },
      { url: work, tracker: tracker(`${work}#this`, `${home}#this`) },
    ] as unknown as Parameters<typeof queryProjects>[0];
    expect(queryProjects(list).map((project) => project.parent)).toEqual([undefined, home]);
  });

  it("knows each stored project by name", () => {
    const tracker = { labels: [], sections: [] };
    expect(
      queryProjects([{ url: home, tracker }] as unknown as Parameters<typeof queryProjects>[0]),
    ).toEqual([{ url: home, title: "Project", labels: [], sections: [] }]);
  });
});
