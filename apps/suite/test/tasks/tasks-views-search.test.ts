// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { createTracker } from "../../src/apps/tasks/lib/model/tracker";
import {
  archivedFamily,
  archivedParent,
  archivedProjects,
} from "../../src/apps/tasks/lib/views/archived";
import { filterTasks } from "../../src/apps/tasks/lib/views/filter-query";
import { productivityStats } from "../../src/apps/tasks/lib/views/productivity";
import { matchesText, searchTasks, searchTerms } from "../../src/apps/tasks/lib/views/search";
import { now, storage, webId } from "./pod";
import { project, view } from "./tasks-views-fixtures";

describe("in-view search", () => {
  const tasks = [
    view("Pay café rent", { description: "Standing order\nhttps://bank.example" }),
    view("Call plumber"),
    view("Book flights", { description: undefined }),
  ];
  it("splits, folds case and accents, and drops blank terms", () => {
    expect(searchTerms("  Café   RENT ")).toEqual(["cafe", "rent"]);
    expect(searchTerms(" \t ")).toEqual([]);
  });
  it("needs every term in the name or the description", () => {
    expect(matchesText(tasks[0] as never, "cafe rent")).toBe(true);
    expect(matchesText(tasks[0] as never, "standing ORDER")).toBe(true);
    expect(matchesText(tasks[0] as never, "rent plumber")).toBe(false);
    expect(matchesText(tasks[2] as never, "")).toBe(true);
    expect(searchTasks(tasks, "plum").map((task) => task.title)).toEqual(["Call plumber"]);
    expect(searchTasks(tasks, "flights")).toHaveLength(1);
    expect(searchTasks(tasks, "nothing")).toEqual([]);
    expect(searchTasks(tasks, "  ")).toBe(tasks);
  });
});

describe("saved filter text (behaviour change, see README)", () => {
  it("matches every word in any order, ignoring case and accents, not one phrase", () => {
    const rows = [view("Rent: pay later"), view("Café run"), view("Pay bills")];
    const titles = (text: string) =>
      filterTasks(rows, { v: 1, text }, [], now, webId).map((task) => task.title);
    expect(titles("pay rent")).toEqual(["Rent: pay later"]);
    expect(titles("CAFE")).toEqual(["Café run"]);
    expect(titles("pay")).toEqual(["Rent: pay later", "Pay bills"]);
  });
});

describe("archived projects", () => {
  it("lists archived, non-Issues projects newest first, then by name", () => {
    const home = project("Home");
    const work = project("Work");
    const garden = project("Garden");
    const open = project("Open");
    const untitledA = project("Zed");
    const untitledB = project("Abc");
    const issuesUrl = `${storage}issue-tracker/bugs.ttl`;
    const issues = {
      url: issuesUrl,
      etag: '"1"',
      ...createTracker(issuesUrl, "Bugs", `${storage}issue-tracker/bugs/`, [webId], now),
    };
    home.tracker.archivedAt = new Date("2026-10-01T00:00:00Z");
    work.tracker.archivedAt = new Date("2026-10-20T00:00:00Z");
    garden.tracker.archivedAt = new Date("2026-10-01T00:00:00Z");
    untitledA.tracker.archivedAt = new Date("2026-09-01T00:00:00Z");
    untitledB.tracker.archivedAt = new Date("2026-09-01T00:00:00Z");
    untitledA.tracker.title = undefined;
    issues.tracker.archivedAt = now;
    expect(
      archivedProjects([home, open, work, issues, garden, untitledA, untitledB]).map(
        (item) => item.tracker.title,
      ),
    ).toEqual(["Work", "Garden", "Home", undefined, "Abc"]);
    untitledB.tracker.title = undefined;
    expect(archivedProjects([untitledB, untitledA])).toHaveLength(2);
  });
});

describe("archived families", () => {
  it("finds archived sub-projects in the same collection, parents first", () => {
    const home = project("Home");
    const garden = project("Garden");
    const shed = project("Shed");
    const other = project("Other");
    const elsewhereUrl = "https://elsewhere.example/tasks/projects/x.ttl";
    const elsewhere = {
      url: elsewhereUrl,
      etag: '"1"',
      ...createTracker(
        elsewhereUrl,
        "X",
        "https://elsewhere.example/tasks/projects/x/",
        [webId],
        now,
      ),
    };
    garden.tracker.parent = home.tracker.id;
    shed.tracker.parent = garden.tracker.id;
    elsewhere.tracker.parent = home.tracker.id;
    const archived = [shed, other, garden, home, elsewhere];
    expect(archivedFamily(archived, home).map((item) => item.tracker.title)).toEqual([
      "Home",
      "Garden",
      "Shed",
    ]);
    expect(archivedParent(archived, shed)).toBe(garden);
    expect(archivedParent(archived, home)).toBeUndefined();
    expect(archivedParent(archived, elsewhere)).toBeUndefined();
    expect(archivedFamily(archived, other)).toEqual([other]);
    // A project naming itself as parent is not its own parent.
    other.tracker.parent = other.tracker.id;
    expect(archivedParent(archived, other)).toBeUndefined();
  });
  it("leaves out a sub-project archived at another time (review N3)", () => {
    const home = project("Home");
    const garden = project("Garden");
    const shed = project("Shed");
    const attic = project("Attic");
    garden.tracker.parent = home.tracker.id;
    shed.tracker.parent = garden.tracker.id;
    attic.tracker.parent = home.tracker.id;
    const together = new Date("2026-11-02T10:00:00.000Z");
    home.tracker.archivedAt = together;
    garden.tracker.archivedAt = new Date(together);
    // Archived on its own the day before, as was the Attic.
    shed.tracker.archivedAt = new Date("2026-11-01T10:00:00.000Z");
    attic.tracker.archivedAt = new Date("2026-11-01T09:00:00.000Z");
    const archived = [shed, attic, garden, home];
    expect(archivedFamily(archived, home).map((item) => item.tracker.title)).toEqual([
      "Home",
      "Garden",
    ]);
    expect(archivedFamily(archived, shed)).toEqual([shed]);
  });
});

describe("productivity stats", () => {
  const at = (iso: string, overrides = {}) =>
    view(iso, { state: "closed", completedAt: new Date(iso), ...overrides });
  it("counts today, this week, the streak, the last days and projects", () => {
    // now is Sunday 25 Oct 2026, 12:00 UTC (13:00 in London).
    const views = [
      at("2026-10-25T09:00:00Z"),
      at("2026-10-25T10:00:00Z", { projectUrl: "b", projectTitle: "" }),
      at("2026-10-24T09:00:00Z"),
      at("2026-10-23T09:00:00Z"),
      at("2026-10-20T09:00:00Z"),
      at("2026-10-26T09:00:00Z"),
      view("Open"),
      view("Closed without a date", { state: "closed" }),
    ];
    const stats = productivityStats(views, now, "monday");
    expect(stats).toMatchObject({ today: 2, thisWeek: 5, streak: 3, busiest: 2 });
    const open = (allDay: string) => view(allDay, { allDay });
    expect(
      productivityStats(
        [
          ...["2026-10-20", "2026-10-25", "2026-10-26", "2026-10-31", "2026-11-01"].map(open),
          view("No date"),
          at("2026-10-12T09:00:00Z"),
          at("2026-10-18T09:00:00Z"),
          at("2026-10-11T09:00:00Z"),
        ],
        now,
        "monday",
      ),
    ).toMatchObject({ dueToday: 2, dueNext: 2, lastWeekByNow: 2 });
    expect(stats.days.map((day) => day.count)).toEqual([0, 1, 0, 0, 1, 1, 2]);
    expect(stats.days.at(-1)?.dayKey).toBe("2026-10-25");
    expect(stats.projects.map((item) => [item.title, item.count])).toEqual([
      ["Home", 4],
      ["Project", 1],
    ]);
    // A Sunday week start puts only today in this week.
    expect(productivityStats(views, now, "sunday").thisWeek).toBe(2);
  });
  it("keeps yesterday's streak before today's first completion and handles no data", () => {
    const stats = productivityStats(
      [at("2026-10-24T09:00:00Z"), at("2026-10-23T09:00:00Z")],
      now,
      "monday",
      3,
    );
    expect(stats).toMatchObject({ today: 0, streak: 2, busiest: 1 });
    expect(stats.days).toHaveLength(3);
    expect(productivityStats([], now, "monday")).toMatchObject({
      today: 0,
      thisWeek: 0,
      streak: 0,
      busiest: 0,
      projects: [],
    });
  });
  it("orders projects with equal counts by name", () => {
    const stats = productivityStats(
      [
        at("2026-10-25T09:00:00Z", { projectUrl: "z", projectTitle: "Zoo" }),
        at("2026-10-25T09:00:00Z", { projectUrl: "a", projectTitle: "Art" }),
      ],
      now,
      "monday",
    );
    expect(stats.projects.map((item) => item.title)).toEqual(["Art", "Zoo"]);
  });
});
