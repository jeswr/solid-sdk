// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { preferTyped } from "../../src/apps/tasks/lib/compose/draft";
import { parseQuickAdd } from "../../src/apps/tasks/lib/compose/quick-add";
import {
  acceptSuggestion,
  anticipates,
  type SuggestToken,
  suggestionsFor,
  tokenAt,
} from "../../src/apps/tasks/lib/compose/suggest";
import {
  draftKey,
  readDraft,
  readOffers,
  writeDraft,
} from "../../src/apps/tasks/state/session-draft";

const ctx = {
  projects: [
    { url: "u:home", title: "Home" },
    { url: "u:trip", title: "Lisbon weekend" },
    { url: "u:show", title: "Show home" },
  ],
  labels: ["bills", "on hold"],
};
const at = (text: string) => tokenAt(text, text.length) as SuggestToken;
const labels = (text: string) => suggestionsFor(at(text), ctx).map((item) => item.label);

describe("suggestions while typing a task", () => {
  it("finds the token before the caret only at the end of a word", () => {
    expect(at("Pay #Ho")).toEqual({ marker: "#", query: "Ho", start: 4, end: 7 });
    expect(tokenAt("Pay #Home now", 7)).toBeUndefined();
    expect(tokenAt("mail me@example", 15)).toBeUndefined();
    expect(tokenAt("Pay rent", 8)).toBeUndefined();
  });
  it("puts names that start with the query first and stops once a name is complete", () => {
    expect(labels("x #ho")).toEqual(["Home", "Show home"]);
    expect(labels("x #home")).toEqual([]);
    expect(labels("x @")).toEqual(["bills", "on hold"]);
    expect(labels("x @bills")).toEqual([]);
    expect(labels("x #zzz")).toEqual([]);
  });
  it("offers priorities and reminders for !, and leaves a finished priority alone", () => {
    expect(labels("x !")).toHaveLength(7);
    expect(labels("x !hour")).toEqual(["Remind 1 hour before"]);
    expect(labels("x !2")).toEqual([]);
  });
  it("lets Enter take only a name that starts with what was typed", () => {
    const takes = (text: string) => {
      const [first] = suggestionsFor(at(text), ctx);
      return first && anticipates(at(text), first);
    };
    expect(takes("x #ho")).toBe(true);
    expect(takes("x #week")).toBe(false);
    expect(takes("x @on")).toBe(true);
    expect(takes("x @")).toBe(false);
    expect(takes("x !")).toBe(false);
    expect(takes("x !p")).toBe(true);
    expect(takes("x !30")).toBe(true);
    expect(takes("x !hour")).toBe(false);
  });
  it("replaces the token, or takes it out when the name has a space", () => {
    const [home] = suggestionsFor(at("Pay #ho"), ctx);
    expect(acceptSuggestion("Pay #ho", at("Pay #ho"), home as never)).toEqual({
      text: "Pay #Home ",
      caret: 10,
    });
    const token = tokenAt("Pack #lis today", 9) as SuggestToken;
    const [trip] = suggestionsFor(token, ctx);
    expect(trip).toMatchObject({ projectUrl: "u:trip" });
    expect(acceptSuggestion("Pack #lis today", token, trip as never)).toEqual({
      text: "Pack today",
      caret: 5,
    });
    expect(suggestionsFor(at("x @on"), ctx)[0]).toMatchObject({ labelName: "on hold" });
    expect(suggestionsFor(at("x @bi"), ctx)[0]).toMatchObject({ insert: "@bills" });
  });
});

describe("typed words and earlier button choices", () => {
  const parse = (text: string) =>
    parseQuickAdd(text, {
      now: new Date("2026-11-02T10:00:00Z"),
      tz: "UTC",
      projects: ctx.projects,
      labels: ctx.labels,
    });
  it("lets a newly typed date, priority, project or reminder replace the button's", () => {
    const chosen = {
      due: null,
      priority: 1 as const,
      projectUrl: "u:trip",
      reminders: [{ offset: "-PT1H" }],
    };
    expect(
      preferTyped(chosen, parse("Pay"), parse("Pay tomorrow 5pm p2 #Home !30 minutes before")),
    ).toEqual({});
    expect(preferTyped(chosen, parse("Pay"), parse("Pay rent"))).toEqual(chosen);
    // The word was already there when the button was used, so the button still wins.
    expect(preferTyped({ priority: 1 }, parse("Pay p2"), parse("Pay rent p2"))).toEqual({
      priority: 1,
    });
  });
  it("carries labels typed or deleted into the chosen set", () => {
    expect(
      preferTyped({ labels: ["bills", "home"] }, parse("Pay @bills"), parse("Pay @urgent")),
    ).toEqual({ labels: ["home", "urgent"] });
  });
});

describe("drafts kept for a reload", () => {
  afterEach(() => vi.unstubAllGlobals());
  function storage(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial));
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    return values;
  }
  it("keeps text per account and place, and drops an empty draft", () => {
    const values = storage();
    const key = draftKey("https://a.example/#me", "quick-add");
    expect(key).not.toBe(draftKey(undefined, "quick-add"));
    writeDraft(key, { title: "Pay", description: "" });
    expect(readDraft(key)).toEqual({ title: "Pay", description: "" });
    writeDraft(key, { title: " ", description: "" });
    expect(values.size).toBe(0);
    expect(readDraft(key)).toEqual({});
  });
  it("ignores damaged values and blocked storage", () => {
    storage({ bad: "{", odd: '{"title":3,"description":"x"}', none: "null" });
    expect(readDraft("bad")).toEqual({});
    expect(readDraft("odd")).toEqual({ description: "x" });
    writeDraft("cut", { offers: "[" });
    writeDraft("object", { offers: "{}" });
    writeDraft("mixed", { offers: '["Mine",3]' });
    expect(["cut", "object", "mixed", "none"].map(readOffers)).toEqual([[], [], ["Mine"], []]);
    expect(readDraft("none")).toEqual({});
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => writeDraft("k", { title: "x" })).not.toThrow();
  });
});
