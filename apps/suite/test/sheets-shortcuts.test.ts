// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import {
  COLOUR_ROWS,
  colourName,
  readColour,
  recentColours,
  rememberColour,
} from "../src/apps/sheets/lib/colours";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import type { CellLook } from "../src/apps/sheets/lib/engine/bar";
import { ariaKeys, HELP_KEYS, keyText, pressed, SHORTCUTS } from "../src/apps/sheets/lib/shortcuts";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({ toast }));

const written = (digits: string) => `#${digits}`;

const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({
  key,
  code: "",
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...more,
});
const find = (keys: string) => {
  const found = SHORTCUTS.find((each) => each.keys === keys);
  if (!found) throw new Error(`Missing ${keys}`);
  return found;
};

it("knows its keys, on any keyboard and on a Mac", () => {
  const ctrl = { ctrlKey: true };
  expect(pressed("Mod+;", press(";", ctrl), false)).toBe(true);
  expect(pressed("Mod+;", press(";", ctrl), true)).toBe(false);
  expect(pressed("Mod+;", press(";", { metaKey: true }), true)).toBe(true);
  // Shift changes the character, and other languages keep it elsewhere: the key's place counts too.
  const time = press(":", { ...ctrl, shiftKey: true, code: "Semicolon" });
  expect(pressed("Mod+Shift+;", time, false)).toBe(true);
  expect(pressed("Mod+;", time, false)).toBe(false);
  // Command+Shift+4 takes a picture of a Mac's screen, so this one is Control there too.
  for (const mac of [false, true])
    expect(
      pressed("Ctrl+Shift+4", press("$", { ...ctrl, shiftKey: true, code: "Digit4" }), mac),
    ).toBe(true);
  expect(pressed("Mod+Alt+=", press("=", { ...ctrl, altKey: true }), false)).toBe(true);
  // Option changes the character on a Mac.
  const option = { metaKey: true, altKey: true };
  expect(pressed("Mod+Alt+-", press("–", { ...option, code: "Minus" }), true)).toBe(true);
  expect(pressed("Mod+Alt+=", press("≠", { ...option, code: "Equal" }), true)).toBe(true);
  expect(pressed("Mod+Alt+M", press("µ", { ...option, code: "Semicolon" }), true)).toBe(true);
  expect(pressed("Mod+Alt+M", press("’", { ...option, code: "KeyM" }), true)).toBe(true);
  expect(pressed("Mod+Alt+M", press("n", { ...option, code: "KeyN" }), true)).toBe(false);
  // On a Mac this one is Control, because Command+Space opens the computer's own search.
  expect(pressed("Ctrl+Space", press(" ", { ...ctrl, code: "Space" }), true)).toBe(true);
  expect(pressed(HELP_KEYS, press("?", ctrl), false)).toBe(false);
});

// Zooming out opened the list of shortcuts on a German keyboard, whose minus is where the British
// slash is, and Ctrl+M wrote today's date on a French one.
it("goes by what is written on the key, not where it is", () => {
  const ctrl = { ctrlKey: true };
  expect(pressed(HELP_KEYS, press("-", { ...ctrl, code: "Slash" }), false)).toBe(false);
  expect(pressed("Mod+;", press("m", { ...ctrl, code: "Semicolon" }), false)).toBe(false);
  const shifted = { ...ctrl, shiftKey: true };
  expect(pressed("Mod+Shift+;", press("Ö", { ...shifted, code: "Semicolon" }), false)).toBe(false);
  expect(pressed("Mod+Shift+V", press("V", { ...shifted, code: "KeyV" }), false)).toBe(true);
  expect(pressed("Mod+Shift+V", press("C", { ...shifted, code: "KeyC" }), false)).toBe(false);
  // German keyboards need Shift for a slash, a semicolon and an equals sign: the semicolon wrote
  // the time, and the others did nothing.
  expect(pressed(HELP_KEYS, press("/", { ...shifted, code: "Digit7" }), false)).toBe(true);
  expect(pressed("Mod+;", press(";", { ...shifted, code: "Comma" }), false)).toBe(true);
  expect(pressed("Mod+Shift+;", press(";", { ...shifted, code: "Comma" }), false)).toBe(false);
  const all = { ...shifted, altKey: true, code: "Digit0" };
  expect(pressed("Mod+Alt+=", press("=", all), false)).toBe(true);
});

// A German AltGr+ß, for a backslash, deleted the selected rows where AltGr arrives as Ctrl+Alt.
it("leaves a character written with AltGr alone", () => {
  const both = { ctrlKey: true, altKey: true };
  expect(pressed("Mod+Alt+-", press("\\", { ...both, code: "Minus" }), false)).toBe(false);
  expect(pressed("Mod+Alt+=", press("]", { ...both, code: "Equal" }), false)).toBe(false);
  const held = { ...both, getModifierState: (name: string) => name === "AltGraph" };
  expect(pressed("Mod+Alt+-", press("-", held), false)).toBe(false);
  // Firefox calls a Mac's Option key AltGraph.
  const option = { ...held, ctrlKey: false, metaKey: true };
  expect(pressed("Mod+Alt+-", press("–", option), true)).toBe(true);
});

it("recognises shortcut keys on non-Latin layouts without intercepting AltGr", () => {
  const ctrl = { ctrlKey: true };
  expect(pressed(HELP_KEYS, press("ю", { ...ctrl, code: "Slash" }), false)).toBe(true);
  expect(pressed("Mod+Shift+V", press("М", { ...ctrl, shiftKey: true, code: "KeyV" }), false)).toBe(
    true,
  );
  expect(pressed("Mod+;", press("ж", { ...ctrl, code: "Semicolon" }), false)).toBe(true);
  expect(pressed("Mod+;", press("ж", { ...ctrl, code: "KeyZ" }), false)).toBe(false);
  expect(pressed("Mod+Alt+-", press("ч", { ...ctrl, altKey: true, code: "Minus" }), false)).toBe(
    false,
  );
});
it("writes keys as the person's keyboard does", () => {
  expect(keyText("Mod+Shift+V", false)).toBe("Ctrl+Shift+V");
  expect(keyText("Mod+Shift+V", true)).toBe("⇧⌘V");
  expect(ariaKeys("Mod+Shift+V", false)).toBe("Control+Shift+V");
  expect(ariaKeys("Mod+Shift+V", true)).toBe("Meta+Shift+V");
  expect(ariaKeys("Ctrl+Space", true)).toBe("Control+Space");
  const keys = SHORTCUTS.map(({ keys, group }) => `${group} ${keys}`);
  expect(new Set(keys).size).toBe(keys.length);
});

it("does what each says", async () => {
  let look: Partial<CellLook> | undefined;
  const engine = {
    look: () => look,
    run: vi.fn(),
    change: vi.fn(),
    insertNow: vi.fn(),
    stepSheet: vi.fn(),
    selectWhole: vi.fn(),
    setNumberFormat: vi.fn(),
  };
  const run = (keys: string) => find(keys).run?.(engine as unknown as SheetEngine);
  for (const { run } of SHORTCUTS) await run?.(engine as unknown as SheetEngine);
  expect(engine.run.mock.calls.map(([action]) => action)).toEqual([
    "pasteValues",
    "alignLeft",
    "alignCentre",
    "alignRight",
    "clearFormatting",
    "deleteRows",
  ]);
  expect(engine.insertNow.mock.calls).toEqual([["date"], ["time"]]);
  expect(engine.stepSheet.mock.calls).toEqual([[1], [-1]]);
  expect(engine.selectWhole.mock.calls).toEqual([["columns"], ["rows"]]);
  expect(engine.setNumberFormat).toHaveBeenCalledTimes(6);
  expect(engine.setNumberFormat).toHaveBeenLastCalledWith("0.00E+00");
  // Nothing is on screen yet, so there is nothing to insert beside.
  expect(engine.change).not.toHaveBeenCalled();

  look = { rows: 3, columns: 2, groups: 1 };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenLastCalledWith({ kind: "insertRows", side: "above", count: 3 });
  look = { rows: 1000, columns: 2, whole: "columns", groups: 1 };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenLastCalledWith({ kind: "insertColumns", side: "left", count: 2 });
  run("Mod+Alt+-");
  expect(engine.run).toHaveBeenLastCalledWith("deleteColumns");
  look = { whole: "sheet" };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenCalledTimes(2);
  // The engine inserts beside one group of cells only, and used to do nothing without a word.
  look = { rows: 3, columns: 2, groups: 2 };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenCalledTimes(2);
  expect(toast).toHaveBeenCalledWith("Select one group of cells to insert rows or columns.");
});

// The key did nothing at all where the menu explained.
it("says why values were not pasted, in words that fit", async () => {
  const run = vi.fn(async () => false);
  await find("Mod+Shift+V").run?.({ run } as unknown as SheetEngine);
  expect(toast.error).toHaveBeenCalledWith(
    "Your browser didn't let Sheets read what you copied. Press Ctrl+V to paste all of it, formatting included.",
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  toast.mockClear();
  toast.error.mockClear();
});

it("reads a colour as people write it and gives it a name", () => {
  expect(readColour(written("ABC"))).toBe(written("aabbcc"));
  expect(readColour("1a2B3c")).toBe(written("1a2b3c"));
  expect(readColour(`${"rgb"}(1, 2, 300)`)).toBe(written("0102ff"));
  expect(readColour("blue-ish")).toBeUndefined();
  expect(readColour(undefined)).toBeUndefined();
  expect(colourName(written("d92d20"))).toBe("Red");
  expect(colourName(written("000000"))).toBe("Black");
  expect(colourName(written("123456"))).toBe(written("123456"));
  const all = COLOUR_ROWS.flat();
  expect(new Set(all.map(({ value }) => value)).size).toBe(all.length);
  expect(new Set(all.map(({ name }) => name)).size).toBe(all.length);
});

it("remembers the last ten colours on this device, and manages without a store", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
  expect(recentColours()).toEqual([]);
  for (let index = 0; index < 12; index++)
    rememberColour(written(`0000${String(index).padStart(2, "0")}`));
  rememberColour(written("000005"));
  expect(recentColours()).toHaveLength(10);
  expect(recentColours().slice(0, 2)).toEqual([written("000005"), written("000011")]);
  store.set("suite:sheets:colours", '{"a":1}');
  expect(recentColours()).toEqual([]);
  store.set("suite:sheets:colours", "not json");
  expect(recentColours()).toEqual([]);
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("closed");
    },
    setItem: () => {
      throw new Error("closed");
    },
  });
  expect(() => rememberColour(written("000000"))).not.toThrow();
});
