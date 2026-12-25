// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { applyControls, preferTyped } from "../../src/apps/tasks/lib/compose/draft";
import {
  composeContext,
  planPaste,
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
  anticipates,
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
  it("keeps to its own project when a ticket number is all that names another", () => {
    const projects = [...ctx.projects, { url: "https://pod.test/a", title: "A12" }];
    const sections = [
      ...(ctx.sections ?? []),
      { id: "a#up", name: "Up", projectUrl: "https://pod.test/a" },
    ];
    const result = parse("Fix #12 /up", { projects, sections });
    expect(result.sectionId).toBe("home#up");
    expect(result.title).toBe("Fix #12");
    // A project still to be made has no sections.
    expect(parse("Fix #Zebra /up")).toMatchObject({ title: "Fix /up" });
  });
  it("looks in the project chosen beside the title, and leaves other names in the title", () => {
    expect(parse("Report /friday", { projectUrl: work })).toMatchObject({
      title: "Report",
      sectionId: "work#friday",
    });
    // Choosing another project used to delete the words without a trace.
    expect(parse("Report /up", { projectUrl: work }).title).toBe("Report /up");
  });
  it("keeps the section a form was opened in when a typed one is taken out", () => {
    const defaults = { projectUrl: home, sectionId: "home#next", sectionName: "Up next" };
    expect(parse("/up buy", { defaults }).sectionId).toBe("home#up");
    const keepText = new Set<ChipId>(["section:0"]);
    expect(parse("/up buy", { defaults, keepText })).toMatchObject({
      title: "/up buy",
      sectionId: "home#next",
    });
  });
  it("leaves # and / alone in sub-tasks, typed or pasted", () => {
    const defaults = { projectUrl: home, sectionId: "home#next" };
    expect(parse("Call #Work /up", { subtask: true, defaults })).toMatchObject({
      title: "Call #Work /up",
      project: { kind: "existing", url: home },
      sectionId: "home#next",
    });
    const [parent, child] = planPaste("Plant #Work /Friday\n  #garden soil", { ...ctx, defaults });
    expect(parent?.result).toMatchObject({ title: "Plant", sectionId: "work#friday" });
    expect(child?.result).toMatchObject({ title: "#garden soil", sectionId: "work#friday" });
    const today = { date: ctx.now, allDay: "2026-10-30" };
    const made = planPaste("Plant #Zebra\n  soil /up", { ...ctx, defaults: { due: today } });
    expect(made[1]?.result).toMatchObject({ title: "soil /up", due: today });
    expect(made[1]?.result.project).toBeUndefined();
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
  const shared = { people: (url: string) => (url === home ? people : []) };

  it("knows full names, first names only one person has, and me", () => {
    expect(people.map((person) => person.name)).toEqual(["You", "me", "Ben Okafor", "Ben"]);
    const both = projectPeople(project(home, [me, ben, bea]), (id) => names[id] as string, me);
    expect(both.map((person) => person.name)).toEqual(["You", "me", "Ben Okafor", "Ben Adler"]);
    // First names are compared the way they are read, whatever their case.
    const cased = projectPeople(
      project(home, [me, ben, bea]),
      (id) => ({ [me]: "You", [ben]: "ben Okafor", [bea]: "Ben Adler" })[id] as string,
      me,
    );
    expect(cased.map((person) => person.name)).not.toContain("ben");
    expect(projectPeople(project(home, [me]), String, me)).toEqual([]);
    const context = (name?: (id: string) => string) =>
      composeContext([project(home, [me, ben])], undefined, ctx.now, "UTC", "en-GB", name, me);
    expect(context().people).toBeUndefined();
    expect(context(String).people?.(home)).toHaveLength(3);
    expect(context(String).people?.(work)).toEqual([]);
  });
  it("never reads a name that could be someone else, and offers those to pick instead", () => {
    // This used to give the task, and send its title, to whoever came first in the list.
    const kim = "https://pods.test/kim/profile/card#me";
    const kym = "https://pods.test/kym/profile/card#me";
    const eve = "https://eve.test/#me";
    const called: Record<string, string> = { [me]: "You", [kim]: "Kim", [kym]: "Kim", [eve]: "Me" };
    const twins = projectPeople(
      project(home, [eve, kim, kym, me]),
      (id) => called[id] as string,
      me,
    );
    const with_ = { people: () => twins };
    expect(parse("Mow +kim", with_)).toMatchObject({ title: "Mow +kim" });
    expect(parse("Mow +kim", with_).assignee).toBeUndefined();
    expect(parse("Mow +me", with_).assignee).toBe(me);
    const found = suggestionsFor(tokenAt("Mow +kim", 8) as SuggestToken, {
      projects: [],
      labels: [],
      people: twins,
    });
    expect(found.map(({ label, insert, assignee }) => ({ label, insert, assignee }))).toEqual([
      { label: "Kim (pods.test/kim)", insert: undefined, assignee: kim },
      { label: "Kim (pods.test/kym)", insert: undefined, assignee: kym },
    ]);
  });
  it("asks which one is meant when one person's name is another's first name", () => {
    const team = projectPeople(
      project(home, [me, ben, bea]),
      (id) => ({ [me]: "You", [ben]: "Ben", [bea]: "Ben Adler" })[id] as string,
      me,
    );
    expect(parse("Mow +ben", { people: () => team }).assignee).toBeUndefined();
    expect(parse("Mow +ben adler", { people: () => team }).assignee).toBe(bea);
    const token = tokenAt("Mow +be", 7) as SuggestToken;
    const [first] = suggestionsFor(token, { projects: [], labels: [], people: team });
    // Enter must not take one of them unasked.
    expect(first).toMatchObject({ assignee: ben });
    expect(anticipates(token, first as never)).toBe(false);
  });
  it("reads names before a comma or a full stop", () => {
    expect(parse("Mow +ben, then rake /up.", shared)).toMatchObject({
      title: "Mow , then rake .",
      assignee: ben,
      sectionId: "home#up",
    });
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
    expect(
      suggestionsFor(tokenAt("Mow +ben", 8) as SuggestToken, { ...ctx, people } as never),
    ).toEqual([]);
  });
});
