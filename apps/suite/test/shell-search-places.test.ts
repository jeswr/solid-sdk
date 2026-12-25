// AUTHORED-BY Claude Opus 5.6
import { createSuiteI18n } from "@jeswr/suite-i18n";
import { describe, expect, it } from "vitest";
import { appRegistry, createLinks } from "../src/shell/lib/registry";
import { findPlaces, searchCreates, searchPlaces } from "../src/shell/lib/search-places";
import { emptySearchMessage } from "../src/shell/lib/search-results";

const places = (locale = "en") => searchPlaces(createSuiteI18n(locale).t, appRegistry);
const found = (query: string, locale?: string, limit?: number) =>
  findPlaces(places(locale), query, limit).map(({ id }) => id);

describe("apps and settings as search results", () => {
  it("knows every app and page of Settings, each with words of its own", () => {
    const all = places();
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
    expect(all.every(({ words, href }) => words && href.startsWith("/"))).toBe(true);
    expect(all.filter(({ app }) => app)).toHaveLength(appRegistry.length);
  });

  it.each([
    ["money", ["app:money"]],
    ["export", ["settings:export"]],
    ["dark mode", ["settings:appearance"]],
    ["language", ["settings:appearance"]],
    ["download my data", ["settings:export"]],
    ["preferences", ["settings"]],
    ["spreadsheet", ["app:sheets"]],
    // Named so first, then by what it does.
    ["notif", ["notifications", "settings:notifications"]],
    ["Calendar", ["app:calendar", "settings:calendar"]],
    // A short word of what a place does must be whole.
    ["tea", []],
    ["ai", ["app:agent", "settings:assistants"]],
    // One letter, or none, says nothing yet.
    ["m", []],
    [" ", []],
    ["lisbon harbour", []],
  ])("%j finds %j", (query, ids) => expect(found(query)).toEqual(ids));

  it("finds a name in the person's language, with or without its accents, and in English", () => {
    expect(found("Finanzen", "de")[0]).toBe("app:money");
    expect(found("money", "de")[0]).toBe("app:money");
    const [health] = places("fr").filter(({ id }) => id === "app:health");
    const [translated] = health?.names ?? [""];
    const plain = translated.normalize("NFD").replace(/\p{M}/gu, "");
    expect(plain).not.toBe(translated);
    expect(found(plain, "fr")).toContain("app:health");
    expect(found(translated, "fr")).toContain("app:health");
  });

  it.each([
    ["new presentation", ["create:slides.new"]],
    ["compose", ["create:mail.new"]],
    ["create folder", ["create:drive.folder"]],
    ["lisbon", []],
  ])("finds what %j makes", (query, ids) =>
    expect(findPlaces(searchCreates(createLinks), query).map(({ id }) => id)).toEqual(ids));

  it("lists a few at most", () => {
    expect(found("no", "en", 1)).toHaveLength(1);
  });

  it("claims only that the storage has nothing when a place was found", () => {
    expect(emptySearchMessage("export", {}, true)).toBe("Nothing in your storage matches “export”");
    expect(emptySearchMessage("export", { partial: true }, true)).toContain("in the part of");
  });
});
