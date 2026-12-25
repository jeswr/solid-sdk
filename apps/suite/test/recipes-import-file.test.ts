// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";

import type { RecipeData } from "@jeswr/solid-recipe";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  mealieFile,
  melaCollection,
  melaRecipe,
  nextcloudCollection,
  PHOTO,
  paprikaCollection,
  paprikaFile,
  recipeKeeperCollection,
  schemaRecipe,
  tandoorCollection,
} from "../e2e/recipes-import-files";
import {
  type Collection,
  IMPORT_LIMITS,
  type ReadOptions,
  readCollection,
} from "../src/apps/recipes/lib/import-file";
import { knownAlready } from "../src/apps/recipes/lib/import-match";
import { listZip } from "../src/apps/recipes/lib/import-zip";

vi.stubGlobal("DOMParser", (window as unknown as { DOMParser: typeof DOMParser }).DOMParser);

const file = (content: Uint8Array | string, name: string) =>
  new File([content as Uint8Array<ArrayBuffer> | string], name);
const read = (content: Uint8Array | string, name: string, options?: ReadOptions) =>
  readCollection([file(content, name)], options);
const photos = ({ items }: Collection) =>
  Promise.all(
    items.map(async ({ picture }) =>
      picture ? Buffer.from(await (await picture()).arrayBuffer()).toString("base64") : undefined,
    ),
  );
const names = ({ items }: Collection) => items.map(({ data }) => data.name);

describe("files from other recipe apps", () => {
  it("reads a Paprika collection, and names the files in it that are broken", async () => {
    const shares: number[] = [];
    const found = await read(
      paprikaCollection([{ name: "Plain bread" }, { name: "Pie", photo_data: PHOTO }], ["Torn"]),
      "All.paprikarecipes",
      { onProgress: (share) => shares.push(share) },
    );
    expect(names(found)).toEqual(["Plain bread", "Pie"]);
    expect(found.items[0]?.data.instructions).toEqual(["Mix.", "Bake for 20 minutes."]);
    expect(await photos(found)).toEqual([undefined, PHOTO]);
    expect(found.unread).toEqual([
      { name: "Torn", problem: "It may be damaged. Export it again and try that." },
    ]);
    expect(shares).toEqual([1 / 3, 2 / 3, 1, 1]);
  });
  it("reads single recipe files of Paprika and Mela, chosen together", async () => {
    const found = await readCollection([
      file(paprikaFile({ name: "Pie", photo_data: PHOTO }), "Pie.paprikarecipe"),
      file(JSON.stringify(melaRecipe("Lemon rice")), "Lemon rice.melarecipe"),
      file("{", "Half.melarecipe"),
    ]);
    expect(names(found)).toEqual(["Pie", "Lemon rice"]);
    expect(await photos(found)).toEqual([PHOTO, PHOTO]);
    expect(found.unread).toEqual([
      { name: "Half.melarecipe", problem: "Part of it is missing. Export it again and try that." },
    ]);
  });
  it("reads a Mela collection", async () => {
    const found = await read(melaCollection(["Lemon rice", "Lime rice"]), "All.melarecipes");
    expect(names(found)).toEqual(["Lemon rice", "Lime rice"]);
    expect(await photos(found)).toEqual([PHOTO, PHOTO]);
  });
  it("reads a Recipe Keeper page without running it", async () => {
    const found = await read(recipeKeeperCollection(), "RecipeKeeper.zip");
    expect(found.items.map(({ data }) => data)).toMatchObject([
      {
        name: "Plum jam",
        category: "Breakfast",
        keywords: ["Preserves"],
        url: "https://jam.example/plum",
        prepTime: "PT15M",
        ingredients: ["1 kg plums", "800 g sugar"],
        instructions: ["Stone the plums.", "Boil."],
        note: "Sterilise the jars.",
        rating: 4,
        favourite: true,
      },
      { name: "Quince paste", author: "Aunt Willow", ingredients: ["2 quinces"] },
    ]);
    expect(await photos(found)).toEqual([PHOTO, undefined]);
    expect(document.title).not.toBe("ran");
  });
  it("reads Nextcloud Cookbook, Tandoor and Mealie with the photos beside the recipes", async () => {
    const nextcloud = await read(nextcloudCollection(), "Recipes.zip");
    expect(names(nextcloud)).toEqual(["Beans", "Peas"]);
    expect(await photos(nextcloud)).toEqual([PHOTO, PHOTO]);
    const tandoor = await read(tandoorCollection(), "export.zip");
    expect(names(tandoor)).toEqual(["Flat peas"]);
    expect(await photos(tandoor)).toEqual([PHOTO]);
    const mealie = await read(mealieFile(), "oat-bake.zip");
    expect(names(mealie)).toEqual(["Oat bake"]);
    expect(await photos(mealie)).toEqual([PHOTO]);
  });
  it("reads several recipes from one JSON file or one page, photos included", async () => {
    const two = [
      schemaRecipe("Beans", { image: `data:image/png;base64,${PHOTO}` }),
      schemaRecipe("Peas", { image: "peas.jpg" }),
    ];
    const list = await read(JSON.stringify(two), "recipes.json");
    expect(names(list)).toEqual(["Beans", "Peas"]);
    expect(await photos(list)).toEqual([PHOTO, undefined]);
    const block = (text: string) => `<script type="application/ld+json">${text}</script>`;
    const page = await read(
      `<html><body>${block("{")}${two.map((row) => block(JSON.stringify(row))).join("")}</body></html>`,
      "saved.html",
    );
    expect(names(page)).toEqual(["Beans", "Peas"]);
  });
  it("reads one recipe in plain words, from a note or a page", async () => {
    const note = "Leek soup\nIngredients\n2 leeks\nMethod\nSimmer.";
    expect(names(await read(note, "soup.txt"))).toEqual(["Leek soup"]);
    const page = `<h1>Leek soup</h1><h2>Ingredients</h2><p>2 leeks</p><h2>Method</h2><p>Simmer.</p>`;
    expect(names(await read(page, "soup.html"))).toEqual(["Leek soup"]);
    const { unread } = await read("Dear diary", "diary.txt");
    expect(unread[0]).toMatchObject({ name: "diary.txt" });
    expect(unread[0]?.problem).toContain("Couldn't find the ingredients");
  });
  it("reads files that were put in an archive without packing them", async () => {
    const stored = zipSync(
      { "a.json": strToU8(JSON.stringify(schemaRecipe("Beans"))) },
      { level: 0 },
    );
    expect(names(await read(stored, "a.zip"))).toEqual(["Beans"]);
  });
  it("finds nothing in other archives", async () => {
    const other = zipSync({ "photo.png": strToU8("x"), "settings.json": strToU8('{"a":1}') });
    expect(await read(other, "other.zip")).toEqual({ items: [], unread: [] });
  });
});

describe("what a file can't do", () => {
  const limited = (limits: Partial<typeof IMPORT_LIMITS>) => ({
    limits: { ...IMPORT_LIMITS, ...limits },
  });
  const big = "x".repeat(100_000);
  it("refuses a recipe that unpacks to more than one can hold", async () => {
    const found = await read(
      paprikaCollection([{ name: "Bomb", notes: big }, { name: "Bread" }]),
      "a.paprikarecipes",
      limited({ document: 10_000 }),
    );
    expect(names(found)).toEqual(["Bread"]);
    expect(found.unread).toEqual([{ name: "Bomb 0", problem: "It is too large." }]);
  });
  it("refuses stored, packed and loose files over the limit", async () => {
    const stored = zipSync({ "a.json": strToU8(big) }, { level: 0 });
    const noise = crypto.getRandomValues(new Uint8Array(20_000));
    for (const content of [stored, zipSync({ "a.json": noise })])
      expect((await read(content, "a.zip", limited({ document: 10_000 }))).unread).toEqual([
        { name: "a", problem: "It is too large." },
      ]);
    expect((await read(big, "a.json", limited({ document: 10_000 }))).unread).toEqual([
      { name: "a.json", problem: "It is too large." },
    ]);
    expect((await read(big, "a.json", limited({ file: 10_000 }))).unread).toEqual([
      { name: "a.json", problem: "It is larger than 2 GB." },
    ]);
  });
  it("stops when everything together is too much, or too many", async () => {
    const recipes = ["One", "Two", "Three"].map((name) => ({ name }));
    const heavy = await read(
      paprikaCollection(recipes),
      "a.paprikarecipes",
      limited({ total: 700 }),
    );
    expect(names(heavy)).toEqual(["One"]);
    expect(heavy.unread).toEqual([
      { name: "Two 1", problem: "There is too much in it to unpack." },
      {
        name: "a.paprikarecipes",
        problem: "There is too much in it to unpack. 1 more file was left out.",
      },
    ]);
    const many = await read(
      paprikaCollection(recipes),
      "a.paprikarecipes",
      limited({ recipes: 2 }),
    );
    expect(names(many)).toEqual(["One", "Two"]);
    // The others were left out without a word.
    expect(many.unread).toEqual([
      {
        name: "a.paprikarecipes",
        problem: "Only the first 2 recipes can be read at once. 1 more was left out.",
      },
    ]);
    const fewer = await read(
      paprikaCollection(recipes),
      "a.paprikarecipes",
      limited({ recipes: 1 }),
    );
    expect(fewer.unread[0]?.problem).toBe(
      "Only the first 1 recipes can be read at once. 2 more were left out.",
    );
    const exact = await read(
      paprikaCollection(recipes),
      "a.paprikarecipes",
      limited({ recipes: 3 }),
    );
    expect(exact.unread).toEqual([]);
    const list = await read(
      JSON.stringify(recipes.map(({ name }) => schemaRecipe(name))),
      "a.json",
      limited({ recipes: 2 }),
    );
    expect(names(list)).toEqual(["One", "Two"]);
    expect(list.unread).toEqual([
      {
        name: "a.json",
        problem: "Only the first 2 recipes can be read at once. 1 more was left out.",
      },
    ]);
  });
  it("reads every recipe of an archive that has several under one name", async () => {
    // Two entries of the same length and name: only the second name is patched to match.
    const zip = zipSync(
      Object.fromEntries(
        ["Soup1", "Soup2"].map((name) => [
          `${name}.json`,
          strToU8(JSON.stringify(schemaRecipe(name))),
        ]),
      ),
    );
    const at = (name: string) => {
      const found: number[] = [];
      const bytes = strToU8(name);
      for (let i = 0; i < zip.length; i++)
        if (bytes.every((byte, k) => zip[i + k] === byte)) found.push(i);
      return found;
    };
    for (const index of at("Soup2.json")) zip.set(strToU8("Soup1.json"), index);
    expect(names(await read(zip, "a.zip"))).toEqual(["Soup1", "Soup2"]);
  });
  it("counts what was unpacked of files that are refused in the end", async () => {
    const files = ["a", "b", "c", "d"].map((name) => [`${name}.json`, strToU8(big)] as const);
    const { unread } = await read(
      zipSync(Object.fromEntries(files)),
      "a.zip",
      limited({ document: 50_000, total: 150_000 }),
    );
    expect(unread.at(-1)).toEqual({
      name: "a.zip",
      problem: "There is too much in it to unpack. 2 more files were left out.",
    });
  });
  it("reads a page whose parts are named after what every object has", async () => {
    const page = `<div class="recipe-details"><h2 itemprop="name">Jam</h2>
      <p itemprop="constructor">x</p><p itemprop="__proto__">x</p></div>`;
    const { items, unread } = await read(page, "RecipeKeeper.html");
    expect(unread).toEqual([]);
    expect(items[0]?.data.name).toBe("Jam");
  });
  it("never shows a programmer's message", async () => {
    const odd = file("{}", "odd.json");
    vi.spyOn(odd, "slice").mockImplementation(() => {
      throw new TypeError("x is not a function");
    });
    expect((await readCollection([odd])).unread).toEqual([
      { name: "odd.json", problem: "It couldn't be opened. Try choosing it again." },
    ]);
  });
  it("opens archives inside an archive only once", async () => {
    const inner = zipSync({ "recipe.json": strToU8(JSON.stringify(schemaRecipe("Deep"))) });
    const twice = zipSync({ "b.zip": zipSync({ "c.zip": inner }) });
    expect(names(await read(twice, "a.zip"))).toEqual([]);
  });
  it("says that a damaged or protected archive can't be read", async () => {
    const good = paprikaCollection([{ name: "Bread" }]);
    const damaged = "It may be damaged. Export it again and try that.";
    const changed = (change: (view: DataView, end: number) => void) => {
      const copy = good.slice();
      const view = new DataView(copy.buffer);
      change(view, copy.length - 22);
      return copy;
    };
    const problem = async (content: Uint8Array) =>
      (await read(content, "a.zip")).unread[0]?.problem;
    expect(await problem(good.slice(0, 200))).toBe(damaged);
    expect(await problem(changed((view, end) => view.setUint16(end + 10, 9, true)))).toBe(damaged);
    expect(await problem(changed((view, end) => view.setUint16(end + 10, 30_000, true)))).toBe(
      "It holds too many files. Export your recipes in smaller groups.",
    );
    const index = (view: DataView, end: number) => view.getUint32(end + 16, true);
    expect(await problem(changed((view, end) => view.setUint32(index(view, end), 1, true)))).toBe(
      damaged,
    );
    const entry = (at: number, value: number) =>
      problem(changed((view, end) => view.setUint16(index(view, end) + at, value, true)));
    expect(await entry(8, 1)).toBe("It is protected with a password.");
    expect(await entry(10, 99)).toBe(damaged);
    expect(
      await problem(changed((view, end) => view.setUint32(index(view, end) + 42, 0xffffff, true))),
    ).toBe(damaged);
  });
  it("leaves out folders and the hidden files that systems add", async () => {
    const archive = zipSync({
      "a/": new Uint8Array(),
      "a\\b.json": strToU8("{}"),
      "__MACOSX/a/b.json": strToU8("{}"),
      "a/.b.json": strToU8("{}"),
    });
    expect(
      (await listZip(new Blob([archive as Uint8Array<ArrayBuffer>]))).map(({ name }) => name),
    ).toEqual(["a/b.json"]);
  });
  it("stops when the person cancels", async () => {
    const controller = new AbortController();
    const reading = read(
      paprikaCollection([{ name: "One" }, { name: "Two" }]),
      "a.paprikarecipes",
      { signal: controller.signal, onProgress: () => controller.abort() },
    );
    await expect(reading).rejects.toMatchObject({ name: "AbortError" });
  });
  it("says to choose a file again that the browser can't open any more", async () => {
    const gone = file("{}", "gone.json");
    vi.spyOn(gone, "slice").mockImplementation(() => {
      throw new DOMException("gone", "NotReadableError");
    });
    expect((await readCollection([gone])).unread).toEqual([
      { name: "gone.json", problem: "It couldn't be opened. Try choosing it again." },
    ]);
  });
});

describe("recipes that are there already", () => {
  it("never takes another recipe of the same name for one in the box", () => {
    // Someone who moves their recipes and then deletes the old app would have lost it.
    const steps = (text: string) => ({ ...recipe("Pancakes", []), instructions: [text] });
    expect(
      knownAlready(
        [recipe("Pancakes", ["2 eggs"]), steps("Fry."), steps("Bake.")],
        [recipe("Pancakes", ["1 egg"]), steps("Fry.")],
      ),
    ).toEqual([undefined, "box", undefined]);
  });
  const recipe = (name: string, ingredients: string[], url?: string): RecipeData => ({
    name,
    ingredients,
    url,
    instructions: [],
  });
  it("matches a name with its source, or the ingredients and method", () => {
    const box = [
      recipe("Leek  Soup", ["2 leeks"], "https://www.soup.example/leek/?from=mail"),
      recipe("Toast", []),
    ];
    expect(
      knownAlready(
        [
          recipe("leek soup", ["3 leeks"], "http://soup.example/leek"),
          recipe("Leek soup", ["3 leeks and a potato"], "https://other.example/leek"),
          recipe("Soupe", ["2 LEEKS"]),
          { ...recipe("Leek pie", ["2 leeks"]), instructions: ["Bake in pastry."] },
          recipe("Toast", ["1 slice of bread"]),
          recipe("Pancakes", ["1 egg"]),
          recipe("Pancakes", ["2 eggs"]),
          recipe("Thin pancakes", ["1  egg"]),
          recipe("Rye", ["rye"], "https://bread.example/rye"),
          recipe("Rye", ["rye flour"], "https://bread.example/rye"),
          recipe("Empty", []),
        ],
        box,
      ),
    ).toEqual([
      "box",
      undefined,
      "box",
      undefined,
      undefined,
      undefined,
      undefined,
      "file",
      undefined,
      "file",
      undefined,
    ]);
  });
});
