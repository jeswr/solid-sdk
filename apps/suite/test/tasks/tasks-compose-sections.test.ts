// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { applyControls } from "../../src/apps/tasks/lib/compose/draft";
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
