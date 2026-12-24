// AUTHORED-BY Claude Opus 5.6
// What the import dialog says about a file: what was left out, and how much there is room for.
import "./drive-ui-dom";

import { gzipSync, strToU8, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { ImportDialog } from "../src/apps/recipes/components/import-dialog";
import { act, click, h, mount } from "./drive-ui-dom";

const paprika = (name: string) =>
  gzipSync(strToU8(JSON.stringify({ name, ingredients: "1 egg", directions: "Boil" })));
const text = () => document.body.textContent ?? "";
const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (item) => item.textContent === name,
  ) as HTMLButtonElement;
let view: Awaited<ReturnType<typeof mount>> | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
});
async function choose(entries: Record<string, Uint8Array>, room: number) {
  const onImport = vi.fn();
  const onSave = vi.fn(async () => undefined);
  view = await mount(
    h(ImportDialog, {
      offline: false,
      box: [],
      room,
      onClose: vi.fn(),
      onImport,
      onSave,
      onAdded: vi.fn(),
    }),
  );
  const input = document.querySelector<HTMLInputElement>("input[type=file]") as HTMLInputElement;
  Object.defineProperty(input, "files", {
    value: [new File([zipSync(entries) as BlobPart], "export.paprikarecipes")],
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    if (!text().includes("in this file") && !onImport.mock.calls.length)
      throw new Error("Still reading the file");
  });
  return { onImport, onSave };
}
const three = {
  "a.paprikarecipe": paprika("Soup"),
  "b.paprikarecipe": paprika("Egg"),
  "c.paprikarecipe": paprika("Toast"),
};

it("picks what there is room for, and adds nothing beyond that", async () => {
  await choose(three, 2);
  expect(text()).toContain("Your recipes have room for 2 more.");
  expect(button("Add 2 recipes").disabled).toBe(false);
  await click(document.querySelector("#import-all") as Element);
  expect(text()).toContain("Choose 1 fewer.");
  expect(button("Add 3 recipes").disabled).toBe(true);
});
it("says nothing about room when everything fits", async () => {
  await choose(three, 3);
  expect(text()).not.toContain("room");
  expect(button("Add 3 recipes").disabled).toBe(false);
});
it("says so when there is no room at all, also for one recipe", async () => {
  const { onImport } = await choose({ "a.paprikarecipe": paprika("Soup") }, 0);
  expect(onImport).not.toHaveBeenCalled();
  expect(text()).toContain("1 recipe in this file.");
  expect(text()).toContain("at the limit of 2,000 files");
  expect(button("Add 0 recipes").disabled).toBe(true);
});
it("says what was left out when only one recipe could be read", async () => {
  const { onImport } = await choose(
    { ...three, "b.paprikarecipe": strToU8("x"), "c.paprikarecipe": strToU8("x") },
    9,
  );
  expect(onImport).not.toHaveBeenCalled();
  expect(text()).toContain("1 recipe in this file. 2 couldn't be read.");
});
it("opens the only recipe in a file to check", async () => {
  const { onImport } = await choose({ "a.paprikarecipe": paprika("Soup") }, 9);
  expect(onImport).toHaveBeenCalledOnce();
});
