// AUTHORED-BY Claude Opus 5.6
import type { RecipeData, RecipeRecord } from "@jeswr/solid-recipe";
import { expect, it, vi } from "vitest";
import { exportRecipes } from "../src/apps/recipes/lib/export";
import { type ImportItem, readCollection } from "../src/apps/recipes/lib/import-file";
import type { AddOptions, AddResult, NewRecipe } from "../src/apps/recipes/state/import-recipes";
import { startImport } from "../src/apps/recipes/state/import-run";

const recipe = (name: string, more: Partial<RecipeData> = {}): RecipeData => ({
  name,
  ingredients: [`1 ${name}`],
  instructions: ["Eat."],
  keywords: [],
  favourite: false,
  ...more,
});
const item = (name: string, more: Partial<ImportItem> = {}): ImportItem => ({
  data: recipe(name),
  problems: [],
  ...more,
});
const added = (name: string, withoutPicture = false): AddResult => ({
  status: "added",
  record: { url: `https://pod.example/recipes/${name}`, etag: '"1"', data: recipe(name) },
  withoutPicture,
});

it("tries only what is missing again, as the same recipes, and takes back what both rounds added", async () => {
  const rounds: (readonly NewRecipe[])[] = [];
  const answers: AddResult[][] = [
    [added("A", true), { status: "failed", reason: "Your pod was too busy." }, { status: "left" }],
    [added("B"), added("C")],
  ];
  const box = {
    addAll: vi.fn(async (recipes: readonly NewRecipe[], { onProgress }: AddOptions) => {
      rounds.push(recipes);
      onProgress?.(1);
      return answers[rounds.length - 1] ?? [];
    }),
    removeAll: vi.fn(async (_records: readonly RecipeRecord[]) => 1),
  };
  const shrink = vi.fn(async () => new Blob(["small"]));
  const large = new Blob(["large"]);
  const run = startImport(
    box,
    [item("A"), item("B", { picture: async () => large }), item("C")],
    shrink,
  );
  const seen: string[] = [];
  const stop = run.subscribe(() => {
    const { busy, done, total } = run.getSnapshot();
    seen.push(`${busy} ${done}/${total}`);
  });
  expect(run.getSnapshot()).toMatchObject({ busy: true, done: 1, total: 3, added: [] });
  await run.ended;
  expect(run.getSnapshot()).toMatchObject({
    busy: false,
    added: [{ data: { name: "A" } }],
    failed: [{ name: "B", reason: "Your pod was too busy." }],
    left: 1,
    withoutPhoto: ["A"],
  });
  await run.retry();
  expect(seen).toEqual(["false 3/3", "true 0/2", "true 1/2", "false 2/2"]);
  expect(rounds[1]).toEqual(rounds[0]?.slice(1));
  expect(rounds[1]?.[0]).toBe(rounds[0]?.[1]);
  expect(run.getSnapshot()).toMatchObject({ failed: [], left: 0 });
  expect(await (await rounds[0]?.[1]?.picture?.())?.text()).toBe("small");
  expect(shrink).toHaveBeenCalledExactlyOnceWith(large);
  expect(await run.undo()).toBe(1);
  expect(box.removeAll.mock.calls[0]?.[0].map(({ data }) => data.name)).toEqual(["A", "B", "C"]);
  stop();
  await run.retry();
  expect(seen).toHaveLength(4);
});
it("stops the round it is in", async () => {
  let signal: AbortSignal | undefined;
  const addAll = async (_: readonly NewRecipe[], options: AddOptions) => {
    signal = options.signal;
    return [{ status: "left" } as const];
  };
  const run = startImport({ addAll, removeAll: vi.fn() }, [item("A")], vi.fn());
  run.stop();
  await run.ended;
  expect(signal?.aborted).toBe(true);
});

it("downloads every recipe with its photo, in a file that the import reads back", async () => {
  const pod = "https://pod.example/recipes/pictures/";
  const web = "https://pictures.example/web.jpg";
  const recipes = [
    recipe("Soup", { image: `${pod}a.webp`, note: "Better tomorrow", rating: 4, favourite: true }),
    recipe("Soup (copy)", { image: `${pod}a.webp` }),
    recipe("Web", { image: web }),
    recipe("Lost", { image: `${pod}gone.webp` }),
    recipe("Odd", { image: `${pod}odd` }),
    recipe("Plain"),
  ];
  const read = vi.fn(async (url: string) => {
    if (url.endsWith("gone.webp")) throw new Error("gone");
    return new Blob([`photo ${url}`], { type: url.endsWith("odd") ? "" : "image/webp" });
  });
  const owned = (url: string) => url.startsWith(pod);
  const { file, withoutPhoto } = await exportRecipes(recipes, { owned, read });
  expect(withoutPhoto).toEqual(["Lost"]);
  expect(read).toHaveBeenCalledTimes(3);
  const back = await readCollection([new File([file], "Recipes.zip")]);
  expect(back.unread).toEqual([]);
  expect(back.items.map(({ data }) => data)).toMatchObject(
    recipes.map((data) => ({ ...data, image: data.image === web ? web : undefined })),
  );
  const photos = await Promise.all(
    back.items.map(async ({ picture }) => (await picture?.())?.text()),
  );
  const soup = `photo ${pod}a.webp`;
  expect(photos).toEqual([soup, soup, undefined, undefined, `photo ${pod}odd`, undefined]);
  // Where the photos are in this pod is nobody else's business.
  expect(await file.text()).not.toContain("gone.webp");
});
