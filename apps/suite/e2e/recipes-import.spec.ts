// AUTHORED-BY Claude Opus 5.6
/** Moving a whole recipe collection in from another app, taking it back, and taking it out. */
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import {
  mealieFile,
  melaCollection,
  nextcloudCollection,
  type PaprikaRecipe,
  PHOTO,
  paprikaCollection,
  paprikaFile,
  recipeKeeperCollection,
  schemaRecipe,
  tandoorCollection,
} from "./recipes-import-files";

declare global {
  interface Window {
    /** Recipes with this text can't be saved while it is set. */
    refuseRecipe?: string | undefined;
    /** How long each request to the demo pod takes. */
    podDelay?: number;
  }
}

/** Nothing in these journeys may contact another website unless a test allows it. */
let elsewhere: string[];
test.beforeEach(async ({ page, baseURL }) => {
  elsewhere = [];
  const home = new URL(baseURL as string).host;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.host !== home) elsewhere.push(url.href);
  });
  await seedDemoSession(page);
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const faulty: typeof fetch = async (input, init) => {
          if (window.podDelay) await new Promise((resolve) => setTimeout(resolve, window.podDelay));
          if (
            window.refuseRecipe &&
            typeof init?.body === "string" &&
            init.body.includes(window.refuseRecipe)
          )
            return new Response(null, { status: 500 });
          return send(input, init);
        };
        pod = Object.assign(next, { fetch: faulty });
      },
    });
  });
});
test.afterEach(() => expect(elsewhere).toEqual([]));

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
async function open(page: Page, address = "/recipes") {
  await page.goto(address);
  await expect(page.locator(".recipes-app h1")).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
}
async function checkPage(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(violations).toEqual([]);
    if (process.env.RECIPES_SHOTS)
      await page.screenshot({
        path: `${process.env.RECIPES_SHOTS}/${test.info().title.slice(0, 40)}-${++shot}-${page.viewportSize()?.width}-${colorScheme}.png`,
      });
  }
  await page.emulateMedia({ colorScheme: "light" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
let shot = 0;
const dialogOf = (page: Page) => page.getByRole("dialog", { name: /^Import recipes$| found$/ });
const list = (page: Page) => page.getByRole("list", { name: "Recipes in the file" });
const file = (name: string, content: Uint8Array | string) => ({
  name,
  mimeType: "",
  buffer: Buffer.from(content),
});
async function choose(page: Page, ...files: ReturnType<typeof file>[]) {
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await dialogOf(page).locator("input[type=file]").setInputFiles(files);
}
/** Add what is ticked, and wait until all of it is in the box. */
async function add(page: Page, number: number) {
  const recipes = `${number} recipe${number === 1 ? "" : "s"}`;
  await dialogOf(page)
    .getByRole("button", { name: `Add ${recipes}` })
    .click();
  await expect(page.getByText(`Added ${recipes}`, { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(dialogOf(page)).toBeHidden();
}
const card = (page: Page, name: string) => page.getByRole("link", { name, exact: true }).last();
async function show(page: Page, name: string) {
  await card(page, name).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
const names = (total: number, more: Partial<PaprikaRecipe> = {}): PaprikaRecipe[] =>
  Array.from({ length: total }, (_, index) => ({ name: `Bake ${index + 1}`, ...more }));
/** The documents in the pod's recipe folder, photos included. */
const documents = (page: Page) =>
  page.evaluate(async () => {
    const pod = window.__suiteDemoPod as NonNullable<typeof window.__suiteDemoPod>;
    return pod
      .snapshot()
      .resources.map(([url]) => url)
      .filter((url) => /\/recipes\/.*[^/]$/.test(url));
  });
/** The documents with this text in them. */
const holding = (page: Page, words: string) =>
  page.evaluate(async (text) => {
    const pod = window.__suiteDemoPod as NonNullable<typeof window.__suiteDemoPod>;
    const found: string[] = [];
    for (const [url] of pod.snapshot().resources)
      if (/\/recipes\/.*[^/]$/.test(url) && (await (await pod.fetch(url)).text()).includes(text))
        found.push(url);
    return found;
  }, words);

test("moves a Paprika collection in with its photos, ratings and notes, and takes it back", async ({
  page,
}) => {
  await open(page);
  const before = await documents(page);
  const collection = paprikaCollection(
    [
      {
        name: "Ginger loaf",
        photo_data: PHOTO,
        photo: "loaf.jpg",
        rating: 4,
        notes: "Better on day two.",
        source: "Aunt Willow",
        source_url: "https://loaf.example/ginger",
        servings: "8 slices",
        prep_time: "15 min",
        cook_time: "1 hr",
        categories: ["Baking"],
      },
      { name: "Plain scones" },
    ],
    ["Torn page"],
  );
  await choose(page, file("Export.paprikarecipes", collection));
  await expect(page.getByRole("dialog", { name: "2 recipes found" })).toBeVisible();
  await expect(list(page).getByRole("checkbox")).toHaveCount(2);
  await page.getByText("1 recipe couldn't be read").click();
  await expect(page.getByRole("dialog").getByText("Torn page")).toBeVisible();
  await checkPage(page);
  await add(page, 2);
  await checkPage(page);
  await show(page, "Ginger loaf");
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  await expect(page.getByText("Baking").first()).toBeVisible();
  expect(await holding(page, "Better on day two.")).toHaveLength(1);
  await expect(page.getByText("8 slices", { exact: true })).toBeVisible();
  await expect(page.locator('a[href="https://loaf.example/ginger"]')).toBeVisible();
  // The offer to undo stays while the person looks around.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Removed 2 recipes")).toBeVisible();
  await open(page);
  await expect(card(page, "Plain scones")).toHaveCount(0);
  expect(await documents(page)).toEqual(before);
});

const formats: [app: string, name: string, content: () => Uint8Array | string, found: string[]][] =
  [
    [
      "Mela",
      "Mela.melarecipes",
      () => melaCollection(["Lemon rice", "Rice cakes"]),
      ["Lemon rice", "Rice cakes"],
    ],
    ["Recipe Keeper", "RecipeKeeper.zip", recipeKeeperCollection, ["Plum jam", "Quince paste"]],
    ["Nextcloud Cookbook", "Recipes.zip", nextcloudCollection, ["Beans", "Peas"]],
    [
      "one JSON file",
      "recipes.json",
      () => JSON.stringify([schemaRecipe("Dal"), schemaRecipe("Raita")]),
      ["Dal", "Raita"],
    ],
    [
      "one page",
      "recipes.html",
      () =>
        `<title>Mine</title><script type="application/ld+json">${JSON.stringify([schemaRecipe("Dal"), schemaRecipe("Raita")])}</script><img src="https://pictures.example/one.jpg"><script>document.title = "ran"</script>`,
      ["Dal", "Raita"],
    ],
  ];
for (const [app, name, content, found] of formats)
  test(`moves recipes in from ${app}`, async ({ page }) => {
    await open(page);
    await choose(page, file(name, content()));
    await expect(list(page).getByRole("checkbox")).toHaveCount(found.length);
    await add(page, found.length);
    await expect(page).not.toHaveTitle("ran");
    await page.reload();
    for (const recipe of found) await expect(card(page, recipe)).toBeVisible();
  });

for (const [app, name, content, title] of [
  ["Tandoor", "export.zip", tandoorCollection, "Flat peas"],
  ["Mealie", "oat-bake.zip", mealieFile, "Oat bake"],
  ["Paprika", "Rye.paprikarecipe", () => paprikaFile({ name: "Rye", photo_data: PHOTO }), "Rye"],
] as const)
  test(`one recipe from ${app} opens in the form with its photo`, async ({ page }) => {
    await open(page);
    await choose(page, file(name, content()));
    const form = page.getByRole("dialog", { name: "Check your recipe" });
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(title);
    await expect(form.locator("img")).toBeVisible();
    await form.getByRole("button", { name: "Save recipe" }).click();
    await expect(form).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.locator(".recipes-hero img")).toBeVisible();
  });

test("leaves what is already in the box unticked, and adds it only when asked", async ({
  page,
}) => {
  await open(page);
  await choose(page, file("one.paprikarecipes", paprikaCollection(names(2))));
  await add(page, 2);
  await choose(
    page,
    file("two.paprikarecipes", paprikaCollection([...names(3), { name: "Bake 3" }])),
  );
  const dialog = dialogOf(page);
  await expect(
    dialog.getByText("Not ticked: 2 already in your box, and 1 that is in the file twice."),
  ).toBeVisible();
  await expect(list(page).getByText("Already in your box")).toHaveCount(2);
  await expect(list(page).getByText("Twice in this file")).toHaveCount(1);
  await expect(list(page).getByRole("checkbox", { checked: true })).toHaveCount(1);
  await checkPage(page);
  // The keyboard reaches every tick box.
  const first = list(page).getByRole("checkbox").first();
  await first.focus();
  await page.keyboard.press("Space");
  await expect(first).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Add 2 recipes" })).toBeEnabled();
  await dialog.getByRole("checkbox", { name: "Choose all" }).click();
  await expect(dialog.getByRole("button", { name: "Add 4 recipes" })).toBeEnabled();
  await dialog.getByRole("checkbox", { name: "Choose all" }).click();
  await expect(dialog.getByRole("button", { name: "Add recipes" })).toBeDisabled();
});

test("says what is wrong with a file that can't be read, and asks before dropping a choice", async ({
  page,
}) => {
  await open(page);
  await choose(page, file("holiday.zip", paprikaCollection(names(4)).slice(0, 300)));
  const dialog = dialogOf(page);
  await expect(dialog.getByRole("alert")).toContainText("holiday.zip couldn't be read.");
  await checkPage(page);
  await dialog
    .locator("input[type=file]")
    .setInputFiles(file("list.json", JSON.stringify({ shopping: ["milk"] })));
  await expect(dialog.getByRole("alert")).toContainText("list.json");
  await dialog
    .locator("input[type=file]")
    .setInputFiles(file("good.paprikarecipes", paprikaCollection(names(2))));
  await expect(dialog.getByRole("button", { name: "Add 2 recipes" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByRole("button", { name: "Add 2 recipes" })).toBeVisible();
});

test("carries on after one recipe fails, and tries only that one again", async ({ page }) => {
  await open(page);
  const before = (await documents(page)).length;
  await page.evaluate(() => {
    window.refuseRecipe = "Bake 5";
  });
  await choose(page, file("ten.paprikarecipes", paprikaCollection(names(10))));
  const dialog = dialogOf(page);
  await dialog.getByRole("button", { name: "Add 10 recipes" }).click();
  await expect(dialog.getByText("Added 9 of 10 recipes.")).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await expect(dialog.getByRole("listitem")).toContainText("Bake 5");
  // The one that failed leaves nothing behind in the pod.
  expect(await documents(page)).toHaveLength(before + 9);
  await checkPage(page);
  await page.evaluate(() => {
    window.refuseRecipe = undefined;
  });
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Added 10 recipes", { exact: true })).toBeVisible();
  expect(await documents(page)).toHaveLength(before + 10);
  // One Undo takes back both rounds.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Removed 10 recipes")).toBeVisible({ timeout: 20_000 });
  expect(await documents(page)).toHaveLength(before);
});

test("the box can be used while recipes are added, and adding can be stopped", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    // Long enough that some are still to come after the two accessibility checks below.
    window.podDelay = 150;
  });
  await choose(page, file("many.paprikarecipes", paprikaCollection(names(60))));
  const dialog = dialogOf(page);
  await dialog.getByRole("button", { name: "Add 60 recipes" }).click();
  await expect(dialog.getByRole("progressbar", { name: "Adding recipes" })).toBeVisible();
  await checkPage(page);
  await dialog.getByRole("button", { name: "Carry on in Recipes" }).click();
  await expect(dialog).toBeHidden();
  const strip = page.locator(".recipes-strip");
  await expect(strip).toContainText(/Adding \d+ of 60 recipes/);
  await page
    .locator(wide(page) ? ".recipes-nav" : ".recipes-tabs")
    .getByRole("link", { name: "Shopping list" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Shopping list" })).toBeVisible();
  await expect(strip).toBeVisible();
  await checkPage(page);
  await strip.getByRole("button", { name: "Show" }).click();
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expect(dialog.getByText(/^Added \d+ of 60 recipes\.$/)).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole("button", { name: "Add the rest" })).toBeEnabled();
  await page.evaluate(() => {
    window.podDelay = 0;
  });
  await dialog.getByRole("button", { name: "Add the rest" }).click();
  await expect(page.getByText("Added 60 recipes", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});

test("a file can be dropped anywhere in Recipes", async ({ page }) => {
  await open(page);
  const content = [...paprikaCollection(names(3))];
  await page.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "dropped.paprikarecipes"));
    const send = (type: string) =>
      document.body.dispatchEvent(
        new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }),
      );
    send("dragover");
    setTimeout(() => send("drop"), 100);
  }, content);
  await expect(page.getByRole("dialog", { name: "3 recipes found" })).toBeVisible();
  await add(page, 3);
});

test("everything can be downloaded, and put back in an empty box as it was", async ({ page }) => {
  await open(page);
  await choose(
    page,
    file(
      "in.paprikarecipes",
      paprikaCollection([
        { name: "Ginger loaf", photo_data: PHOTO, rating: 4, ingredients: "£1 of ginger" },
      ]).slice(),
    ),
  );
  const form = page.getByRole("dialog", { name: "Check your recipe" });
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await open(page);
  const cards = await page.locator(".recipes-card h2").allTextContents();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download all recipes" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^Recipes \d{4}-\d\d-\d\d\.zip$/);
  await expect(page.getByText(`Downloaded ${cards.length} recipes`)).toBeVisible();
  const saved = await readFile(await download.path());
  const old = await documents(page);
  // The demo refills a box with nothing in it, so one recipe that isn't in the file stays.
  await page.getByRole("button", { name: "New recipe", exact: true }).first().click();
  const fresh = page.getByRole("dialog", { name: "New recipe" });
  await fresh.getByLabel("Name", { exact: true }).fill("Placeholder");
  await fresh.getByRole("button", { name: "Save recipe" }).click();
  await expect(fresh).toBeHidden();
  for (const url of old)
    expect(
      await page.evaluate(
        async (address) =>
          (await window.__suiteDemoPod?.fetch(address, { method: "DELETE" }))?.status,
        url,
      ),
    ).toBe(205);
  await open(page);
  await expect(page.locator(".recipes-card h2")).toHaveText(["Placeholder"]);
  await choose(page, file("Recipes.zip", saved));
  await add(page, cards.length);
  await page.reload();
  await expect(page.locator(".recipes-card h2")).toHaveCount(cards.length + 1);
  const back = await page.locator(".recipes-card h2").allTextContents();
  expect([...back].sort()).toEqual([...cards, "Placeholder"].sort());
  // The placeholder came on top, and every photo came back. The shopping list isn't a recipe.
  const recipes = old.filter((url) => !url.endsWith("/shopping/list.ttl"));
  expect(await documents(page)).toHaveLength(recipes.length + 1);
  await show(page, "Ginger loaf");
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  expect(await holding(page, "£1 of ginger")).toHaveLength(1);
});

test("a site that can't be read leads straight to pasting the page", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("https://recipes.example/**", (route) => route.abort());
  await open(page);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = dialogOf(page);
  await checkPage(page);
  await dialog.getByLabel("From a link").fill("https://recipes.example/soup");
  await dialog.getByRole("button", { name: "Read page" }).click();
  await expect(dialog.getByRole("alert")).toContainText("recipes.example doesn't let other sites");
  expect(elsewhere).toEqual(["https://recipes.example/soup"]);
  elsewhere = [];
  // Every step is on the screen at once, on a phone too.
  await expect(dialog.getByRole("link", { name: "Open the recipe" })).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Paste it here" })).toBeInViewport();
  await checkPage(page);
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      "Leek soup\n\nIngredients\n2 leeks\n\nMethod\nSlice the leeks.\nSimmer.",
    ),
  );
  await dialog.getByRole("button", { name: "Paste it here" }).click();
  const form = page.getByRole("dialog", { name: "Check your recipe" });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Leek soup");
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await expect(page.locator('a[href="https://recipes.example/soup"]')).toBeVisible();
});

test("300 recipes with photos move in within two minutes, and the page keeps answering", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await open(page);
  await choose(
    page,
    file("All.paprikarecipes", paprikaCollection(names(300, { photo_data: PHOTO }))),
  );
  const dialog = dialogOf(page);
  await expect(dialog.getByRole("button", { name: "Add 300 recipes" })).toBeVisible();
  await page.evaluate(() => {
    const seen = window as unknown as { gaps: number[] };
    seen.gaps = [];
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      seen.gaps.push(now - last - 50);
      last = now;
    }, 50);
  });
  const start = Date.now();
  await dialog.getByRole("button", { name: "Add 300 recipes" }).click();
  await expect(page.getByText("Added 300 recipes", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  const gaps = await page.evaluate(() =>
    (window as unknown as { gaps: number[] }).gaps.sort((a, b) => b - a),
  );
  test.info().annotations.push({
    type: "timing",
    description: `${Date.now() - start} ms, longest pauses ${gaps.slice(0, 5).map(Math.round)} ms`,
  });
  // The demo pod works on the page itself, so this also counts its own work.
  expect(gaps[0]).toBeLessThan(3000);
  expect(gaps[Math.floor(gaps.length / 20)]).toBeLessThan(250);
});
