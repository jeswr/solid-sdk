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
  expect(
    pressed("Mod+Shift+4", press("$", { ...ctrl, shiftKey: true, code: "Digit4" }), false),
  ).toBe(true);
  expect(pressed("Mod+Alt+=", press("=", { ...ctrl, altKey: true }), false)).toBe(true);
  expect(pressed("Mod+Alt+-", press("–", { ...ctrl, altKey: true, code: "Minus" }), false)).toBe(
    true,
  );
  // On a Mac this one is Control, because Command+Space opens the computer's own search.
  expect(pressed("Ctrl+Space", press(" ", { ...ctrl, code: "Space" }), true)).toBe(true);
  expect(pressed(HELP_KEYS, press("?", ctrl), false)).toBe(false);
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

it("does what each says", () => {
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
  for (const { run } of SHORTCUTS) run?.(engine as unknown as SheetEngine);
  expect(engine.run.mock.calls.map(([action]) => action)).toEqual([
    "pasteValues",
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

  look = { rows: 3, columns: 2 };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenLastCalledWith({ kind: "insertRows", side: "above", count: 3 });
  look = { rows: 1000, columns: 2, whole: "columns" };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenLastCalledWith({ kind: "insertColumns", side: "left", count: 2 });
  run("Mod+Alt+-");
  expect(engine.run).toHaveBeenLastCalledWith("deleteColumns");
  look = { whole: "sheet" };
  run("Mod+Alt+=");
  expect(engine.change).toHaveBeenCalledTimes(2);
});

afterEach(() => vi.unstubAllGlobals());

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
