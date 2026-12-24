// AUTHORED-BY Claude Opus 5.6
import type { RecipeData } from "@jeswr/solid-recipe";
import { gzipSync, strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { addRecipes, newRecipes, readImportFile } from "../src/apps/recipes/lib/import-file";

const paprika = (name: string, more: object = {}) =>
  gzipSync(strToU8(JSON.stringify({ name, ingredients: "1 egg", directions: "Boil", ...more })));
const file = (...parts: (string | Uint8Array)[]) => new Blob(parts as BlobPart[]);
const names = (recipes: { data: RecipeData }[]) => recipes.map(({ data }) => data.name);

describe("a file of recipes", () => {
  it("reads a Paprika export with its photos, and counts what it can't read", async () => {
    const zip = zipSync({
      "Soup.paprikarecipe": paprika("Soup", { photo_data: btoa("photo") }),
      "Egg.paprikarecipe": paprika("Egg", { photo_data: "%%%" }),
      "Broken.paprikarecipe": strToU8("not a recipe"),
      "Large.paprikarecipe": gzipSync(new Uint8Array(41_000_000)),
      "__MACOSX/Soup.paprikarecipe": strToU8("x"),
      "index.html": strToU8("<p>Hello"),
    });
    const { recipes, unread } = await readImportFile(file(zip));
    expect(names(recipes)).toEqual(["Soup", "Egg"]);
    expect(unread).toBe(2);
    expect(await recipes[0]?.photo?.text()).toBe("photo");
    expect(recipes[1]?.photo).toBeUndefined();
  });
  it("reads one Paprika recipe", async () => {
    expect(names((await readImportFile(file(paprika("Egg")))).recipes)).toEqual(["Egg"]);
  });
  it("reads every recipe in a data file, and the one on a page or in a note", async () => {
    const recipe = (name: string) => ({ "@type": "Recipe", name });
    const read = async (text: string) => names((await readImportFile(file(text))).recipes);
    expect(await read(JSON.stringify([recipe("A"), recipe("B")]))).toEqual(["A", "B"]);
    expect(
      await read(
        `<script type="application/ld+json">${JSON.stringify([recipe("A"), recipe("B")])}</script>`,
      ),
    ).toEqual(["A"]);
    expect(await read("Toast\nIngredients\n1 slice bread")).toEqual(["Toast"]);
  });
  it("says what is wrong with a file that holds none", async () => {
    const zip = zipSync({ "a.txt": strToU8("x") });
    await expect(readImportFile(file(zip))).rejects.toThrow("no Paprika recipes in that file");
    // Cut off in the middle, or a count that the file is too short to hold.
    const claims = zip.slice();
    claims[claims.length - 14] = 0xff;
    const damaged = zipSync({ "a.paprikarecipe": paprika("Egg") });
    damaged.fill(0xff, 50, 70);
    for (const bytes of [zip.slice(0, 30), claims, damaged, strToU8("\x1f\x8bxx", true)])
      await expect(readImportFile(file(bytes))).rejects.toThrow("couldn't be read");
    await expect(readImportFile(file("x".repeat(5_000_001)))).rejects.toThrow("5 MB");
    await expect(readImportFile({ size: 6e8 } as Blob)).rejects.toThrow("500 MB");
  });
});

const data = (name: string, url?: string): RecipeData => ({
  name,
  url,
  ingredients: [],
  instructions: [],
});
it("offers what isn't in the box, once", () => {
  expect(
    newRecipes(
      [data("Soup"), data("soup "), data("Egg"), data("Egg", "https://a.example/")].map((item) => ({
        data: item,
      })),
      [{ data: data("Egg") }],
    ),
  ).toEqual([true, false, false, true]);
});

describe("adding several recipes", () => {
  const photo = new Blob(["photo"]);
  const small = new Blob(["small"]);
  const setup = () => ({
    shrink: vi.fn(async () => small),
    save: vi.fn(
      async (item: RecipeData, _picture?: Blob): Promise<string | undefined> => item.name,
    ),
    onProgress: vi.fn(),
    stopped: vi.fn(() => false),
  });
  it("saves each with its picture, and without one that can't be read", async () => {
    const steps = setup();
    steps.shrink.mockRejectedValueOnce(new Error("not a picture"));
    const created = new Date("2024-01-02");
    const added = await addRecipes(
      [{ data: data("A"), photo }, { data: { ...data("B"), created }, photo }, { data: data("C") }],
      steps,
    );
    expect(added).toEqual(["A", "B", "C"]);
    expect(steps.save.mock.calls.map(([, picture]) => picture)).toEqual([
      undefined,
      small,
      undefined,
    ]);
    expect(steps.save.mock.calls[1]?.[0].created).toBe(created);
    expect(steps.save.mock.calls[0]?.[0].created).toBeInstanceOf(Date);
    expect(steps.onProgress.mock.calls).toEqual([[1], [2], [3]]);
  });
  it("stops at one that isn't saved, or when asked", async () => {
    const failing = setup();
    failing.save.mockResolvedValueOnce("A").mockResolvedValueOnce(undefined);
    const three = ["A", "B", "C"].map((name) => ({ data: data(name) }));
    expect(await addRecipes(three, failing)).toEqual(["A"]);
    expect(failing.save).toHaveBeenCalledTimes(2);
    const asked = setup();
    asked.stopped.mockReturnValueOnce(false).mockReturnValue(true);
    expect(await addRecipes(three, asked)).toEqual(["A"]);
  });
});
