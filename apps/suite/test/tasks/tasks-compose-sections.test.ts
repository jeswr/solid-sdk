// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { applyControls, preferTyped } from "../../src/apps/tasks/lib/compose/draft";
import {
  composeContext,
  projectPeople,
  taskSubmission,
} from "../../src/apps/tasks/lib/compose/planning";
import {
  type ChipId,
  type ComposeContext,
  parseQuickAdd,
} from "../../src/apps/tasks/lib/compose/quick-add";
import {
  acceptSuggestion,
  type SuggestToken,
  suggestionsFor,
  tokenAt,
} from "../../src/apps/tasks/lib/compose/suggest";

const home = "https://pod.test/home";
const work = "https://pod.test/work";
const ctx: ComposeContext = {
  now: new Date("2026-10-30T12:00:00Z"),
  tz: "UTC",
  projects: [
    { url: home, title: "Home" },
    { url: work, title: "Work" },
  ],
  labels: [],
  sections: [
    { id: "home#up", name: "Up", projectUrl: home },
    { id: "home#next", name: "Up next", projectUrl: home },
    { id: "work#friday", name: "Friday", projectUrl: work },
    { id: "work#blank", name: "", projectUrl: work },
  ],
  defaults: { projectUrl: home },
};
const parse = (text: string, extra: Partial<ComposeContext> = {}) =>
  parseQuickAdd(text, { ...ctx, ...extra });

describe("naming a section while adding a task", () => {
  it("takes the longest section name of the task's project, spaces included", () => {
    const result = parse("Buy paint /up next tomorrow");
    expect(result).toMatchObject({ title: "Buy paint", sectionId: "home#next" });
    expect(result.due?.allDay).toBe("2026-10-31");
    expect(result.chips.map((chip) => chip.label)).toContain("/Up next");
    expect(parse("Buy paint /Up").sectionId).toBe("home#up");
  });
  it("looks in the project the title names, and does not read a section as a date", () => {
    const result = parse("Report #Work /Friday");
    expect(result).toMatchObject({
      title: "Report",
      sectionId: "work#friday",
      project: { kind: "existing", url: work },
    });
    expect(result.due).toBeUndefined();
  });
  it("leaves other slashes in the title", () => {
    for (const text of ["Check /etc/hosts", "Tea and/or up", "Ask /upstairs", "Ask /Friday"])
      expect(parse(text).sectionId).toBeUndefined();
    expect(parse("Ask /upstairs").title).toBe("Ask /upstairs");
    expect(parse("Ask /up", { sections: undefined as never }).title).toBe("Ask /up");
  });
  it("puts a removed section back into the title", () => {
    const keepText = new Set<ChipId>(["section:4"]);
    expect(parse("Buy /up", { keepText })).toMatchObject({ title: "Buy /up" });
    expect(parse("Buy /up", { keepText }).sectionId).toBeUndefined();
  });
  it("does not use a section when a ticket number is all that names its project", () => {
    const projects = [...ctx.projects, { url: "https://pod.test/a", title: "A12" }];
    const sections = [{ id: "a#up", name: "Up", projectUrl: "https://pod.test/a" }];
    const result = parse("Fix #12 /up", { projects, sections });
    expect(result.sectionId).toBeUndefined();
    expect(result.title).toBe("Fix #12 /up");
  });
  it("keeps a typed section when its project is then chosen, and drops it for another", () => {
    const text = "Report /up";
    const parsed = parse(text);
    expect(applyControls(parsed, { projectUrl: home }, ctx, text).sectionId).toBe("home#up");
    expect(applyControls(parsed, { projectUrl: work }, ctx, text).sectionId).toBeUndefined();
  });
});

describe("section suggestions", () => {
  const at = (text: string) => tokenAt(text, text.length) as SuggestToken;
  const sections = ctx.sections?.filter((section) => section.projectUrl === home);
  it("lists the project's sections after a slash and writes the whole name", () => {
    const found = suggestionsFor(at("Buy /"), { ...ctx, sections } as never);
    expect(found.map((item) => item.label)).toEqual(["Up", "Up next"]);
    expect(acceptSuggestion("Buy /", at("Buy /"), found[1] as never).text).toBe("Buy /Up next ");
    expect(suggestionsFor(at("Buy /up"), { ...ctx, sections } as never)).toEqual([]);
    expect(suggestionsFor(at("Buy /"), { projects: [], labels: [] })).toEqual([]);
  });
});

describe("giving a task to someone while adding it", () => {
  const me = "https://me.test/#me";
  const ben = "https://ben.test/#me";
  const bea = "https://bea.test/#me";
  const names: Record<string, string> = { [me]: "You", [ben]: "Ben Okafor", [bea]: "Ben Adler" };
  const project = (url: string, groupMembers: string[]) =>
    ({ url, tracker: { title: "Home", labels: [], sections: [], groupMembers } }) as never;
  const people = projectPeople(project(home, [me, ben]), (id) => names[id] as string, me);
  const shared = { people };

  it("knows full names, first names only one person has, and me", () => {
    expect(people.map((person) => person.name)).toEqual(["You", "me", "Ben Okafor", "Ben"]);
    const both = projectPeople(project(home, [me, ben, bea]), (id) => names[id] as string, me);
    expect(both.map((person) => person.name)).toEqual(["You", "me", "Ben Okafor", "Ben Adler"]);
    expect(projectPeople(project(home, [me]), String, me)).toEqual([]);
    const context = (name?: (id: string) => string) =>
      composeContext([project(home, [me, ben])], undefined, ctx.now, "UTC", "en-GB", name, me);
    expect(context().people).toEqual([]);
    expect(context(String).people).toHaveLength(3);
  });
  it("reads the name in the title, and leaves sums and phone numbers alone", () => {
    const result = parse("Mow lawn +ben tomorrow /up", shared);
    expect(result).toMatchObject({ title: "Mow lawn", assignee: ben, sectionId: "home#up" });
    expect(result.chips.map((chip) => chip.label)).toContain("+Ben Okafor");
    expect(parse("Mow lawn +me", shared).assignee).toBe(me);
    expect(parse("Ring +44 20", shared)).toMatchObject({ title: "Ring +44 20" });
    expect(parse("Mow #Work +ben", shared).assignee).toBeUndefined();
    const keepText = new Set<ChipId>(["assignee:4"]);
    expect(parse("Mow +ben", { ...shared, keepText }).title).toBe("Mow +ben");
  });
  it("lets the button choose, clears it, and drops who the chosen project is not shared with", () => {
    const with_ = { ...ctx, ...shared };
    const text = "Mow +ben";
    const parsed = parse(text, shared);
    const chips = (controls: Parameters<typeof applyControls>[1]) =>
      applyControls(parsed, controls, with_, text);
    expect(chips({ assignee: me })).toMatchObject({ assignee: me, title: "Mow" });
    expect(chips({ assignee: null }).assignee).toBeUndefined();
    expect(chips({ projectUrl: home }).assignee).toBe(ben);
    expect(chips({ projectUrl: work }).assignee).toBeUndefined();
    expect(chips({ projectUrl: work }).chips.map((chip) => chip.kind)).not.toContain("assignee");
    expect(
      applyControls(
        { ...parsed, project: { kind: "create", name: "New" } },
        { assignee: ben },
        with_,
      ).assignee,
    ).toBeUndefined();
    expect(preferTyped({ assignee: me }, parse("Mow", shared), parsed).assignee).toBeUndefined();
  });
  it("is saved only for a member of the project", () => {
    const result = parse("Mow +ben", shared);
    expect(taskSubmission(result, project(home, [me, ben])).assignee).toBe(ben);
    expect(taskSubmission(result, project(home, [me])).assignee).toBeUndefined();
  });
  it("suggests each person once, by full name", () => {
    const token = tokenAt("Mow +", 5) as SuggestToken;
    const found = suggestionsFor(token, { projects: [], labels: [], people });
    expect(found.map((item) => item.insert)).toEqual(["+You", "+Ben Okafor"]);
    expect(suggestionsFor(token, { projects: [], labels: [] })).toEqual([]);
    expect(suggestionsFor(tokenAt("Mow +ben", 8) as SuggestToken, { ...ctx, people })).toEqual([]);
  });
});
