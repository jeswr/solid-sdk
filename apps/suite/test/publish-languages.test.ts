// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { languages, ownLanguage } from "../src/apps/publish/lib/languages";

it("lists languages by name, with the ones already in use", () => {
  const list = languages(["fr-CA", "cy", "en-a"], "en-GB");
  const names = list.map(({ name }) => name);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en-GB")));
  expect(list).toContainEqual({ code: "cy", name: "Welsh" });
  expect(list).toContainEqual({ code: "fr-CA", name: "Canadian French" });
  expect(list.filter(({ code }) => code === "cy")).toHaveLength(1);
  // An old setting that names nothing can still be shown, and replaced.
  expect(list).toContainEqual({ code: "en-a", name: "en-a" });
});
it("starts with the language of the device, when it names one", () => {
  expect(ownLanguage("nl-be")).toBe("nl-BE");
  expect(ownLanguage("not a language")).toBe("en-GB");
  expect(ownLanguage("")).toBe("en-GB");
  vi.stubGlobal("navigator", { language: "cy" });
  expect(ownLanguage()).toBe("cy");
  vi.stubGlobal("navigator", undefined);
  expect(ownLanguage()).toBe("en-GB");
  vi.unstubAllGlobals();
});
