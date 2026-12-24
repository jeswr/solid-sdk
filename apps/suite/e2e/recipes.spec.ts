// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { serializeRecipe } from "@jeswr/solid-recipe";
import { expect, type Page, test } from "@playwright/test";
import { gzipSync, strToU8, zipSync } from "fflate";
import { encodeRef } from "../src/lib/refs";
import { seedDemoSession } from "./demo-session";

const STEW = "Roasted tomato & butter bean stew";
/** A 1 by 1 PNG: enough for the browser to resize and store. */
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
});
test.afterEach(() => expect(elsewhere).toEqual([]));

const saved = (page: Page) => expect(page.getByText("Saving", { exact: true })).toHaveCount(0);
const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
/** The header's search box, which phones keep behind a button. */
async function search(page: Page, words: string) {
  if ((page.viewportSize()?.width ?? 0) < 768)
    await page.getByRole("button", { name: "Search recipes" }).click();
  const box = page.getByRole("searchbox", { name: "Search recipes" });
  await box.fill(words);
  await box.press("Enter");
}
async function open(page: Page, address = "/recipes") {
  await page.goto(address);
  await expect(page.locator(".recipes-app h1")).toBeVisible();
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
}
async function view(page: Page, name: "Recipes" | "Meal plan" | "Shopping list") {
  await page
    .locator(wide(page) ? ".recipes-nav" : ".recipes-tabs")
    .getByRole("link", { name, exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
async function checkPage(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(violations).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function addRecipe(page: Page, name: string, ingredients: string, method = "Mix.") {
  await page.getByRole("button", { name: "New recipe", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New recipe" });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Ingredients", { exact: true }).fill(ingredients);
  await form.getByLabel("Method", { exact: true }).fill(method);
  await form.getByRole("button", { name: "Save recipe" }).click();
  // Saving opens the recipe.
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  await expect(form).toBeHidden();
}

test("finds, filters and sorts recipes, and keeps it all in the address", async ({ page }) => {
  await open(page);
  await expect(page.locator(".recipes-card img").first()).toBeVisible();
  await search(page, "butter bean");
  await expect(page.getByRole("status").filter({ hasText: "1 recipe" })).toBeVisible();
  await page.getByRole("link", { name: STEW }).last().click();
  await expect(page.getByRole("heading", { level: 1, name: STEW })).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("button", { name: "Clear the search for butter bean" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByLabel("Sort by").selectOption({ label: "Name" });
  await page.reload();
  await expect(page.getByLabel("Sort by")).toHaveValue("name");
  const names = await page.locator(".recipes-card h2").allTextContents();
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  await page.getByRole("button", { name: "Favourites", exact: true }).click();
  await expect(page).toHaveURL(/favourites=1/);
  await checkPage(page);
});

test("cooks one step at a time with timers, and carries on after a reload", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: STEW }).last().click();
  for (let more = 0; more < 4; more++)
    await page.getByRole("button", { name: "Make more", exact: true }).click();
  await expect(page.getByText("8 servings", { exact: true })).toBeVisible();
  await expect(page.getByText("4 tbsp olive oil", { exact: true })).toBeVisible();
  await page.getByLabel("4 tbsp olive oil", { exact: true }).check();
  await checkPage(page);
  await page.getByRole("button", { name: "Start cooking", exact: true }).click();
  const cook = page.getByRole("dialog", { name: STEW });
  await expect(cook.getByText(/^Step 1 of/)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(cook.getByText(/^Step 2 of/)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  const timer = cook.getByRole("button", { name: /^Start .* timer$/ });
  while (!(await timer.count())) await cook.getByRole("button", { name: "Next step" }).click();
  await timer.first().click();
  await expect(cook.getByRole("timer")).toHaveText(/^\d+:\d\d/);
  await checkPage(page);
  const step = await cook.getByText(/^Step \d of/).textContent();
  await page.reload();
  await expect(cook.getByText(step as string)).toBeVisible();
  await expect(cook.getByRole("timer")).toBeVisible();
  await cook.getByRole("button", { name: /^Cancel / }).click();
  await expect(cook.getByRole("timer")).toHaveCount(0);
  await page.goBack();
  await expect(cook).toBeHidden();
  await expect(page.getByLabel("4 tbsp olive oil", { exact: true })).toBeChecked();
});

test("a timer rings on the screen when its time is up", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-23T17:00:00Z") });
  await open(page);
  await addRecipe(page, "Boiled egg", "1 egg", "Boil the egg for 6 minutes.");
  await page.getByRole("button", { name: "Start cooking" }).click();
  await page.getByRole("button", { name: "Start 6 min timer" }).click();
  await page.clock.fastForward("06:01");
  await expect(page.getByText("Boil, step 1: time's up. Boiled egg.")).toBeAttached();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("region", { name: "Timers" })).toHaveCount(0);
});

test("plans a week, moves a meal and undoes it", async ({ page }) => {
  await open(page, "/recipes?view=plan");
  await view(page, "Meal plan");
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page).toHaveURL(/week=/);
  await page.getByRole("button", { name: /^Add a meal on Tuesday/ }).click();
  const picker = page.getByRole("dialog", { name: /^Tuesday/ });
  await picker.getByLabel("Search recipes").fill("lentil");
  await checkPage(page);
  await picker.getByRole("button", { name: /Red lentil dal/ }).click();
  await saved(page);
  const day = (name: string) =>
    page.locator(".recipes-day").filter({ has: page.locator("h3", { hasText: name }) });
  await expect(day("Tue")).toContainText("Red lentil dal");
  await page.getByRole("button", { name: /^Change Tuesday/ }).press("Enter");
  await page.getByRole("menuitem", { name: "Move to" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: /^Friday/ }).press("Enter");
  await expect(day("Fri")).toContainText("Red lentil dal");
  await expect(day("Tue")).toContainText("Add a meal");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(day("Tue")).toContainText("Red lentil dal");
  await saved(page);
  await page.reload();
  await expect(day("Tue")).toContainText("Red lentil dal");
  if (wide(page)) {
    await day("Tue").dragTo(day("Sun"));
    await expect(day("Sun")).toContainText("Red lentil dal");
  }
  await checkPage(page);
});

test("adds up the shopping for a week and sends it to Tasks once", async ({ page }) => {
  await open(page);
  await addRecipe(page, "Carrot soup", "200 g carrots\n1 onion");
  await page.getByRole("link", { name: "All recipes" }).click();
  await addRecipe(page, "Carrot cake", "300 g carrots\n2 eggs");
  await page.getByRole("link", { name: "All recipes" }).click();
  await view(page, "Meal plan");
  await page.getByRole("button", { name: "Next week" }).click();
  for (const [day, recipe] of [
    ["Monday", "Carrot soup"],
    ["Friday", "Carrot cake"],
  ] as const) {
    await page.getByRole("button", { name: new RegExp(`^Add a meal on ${day}`) }).click();
    await page.getByRole("dialog").getByRole("button", { name: recipe }).click();
    await saved(page);
  }
  await view(page, "Shopping list");
  const carrots = page.getByRole("checkbox", { name: /500 g carrots/ });
  await expect(carrots).toBeVisible();
  await carrots.check();
  await page.reload();
  await expect(carrots).toBeChecked();
  await expect(page.getByText("2 items to get")).toBeVisible();
  await page.getByRole("button", { name: "Untick all" }).click();
  await expect(carrots).not.toBeChecked();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(carrots).toBeChecked();
  // The list comes first on a phone, with the meals behind a button.
  const meals = page.getByRole("button", { name: "Meals: 2 of 2" });
  const soup = page.getByRole("checkbox", { name: /Carrot soup/ });
  if (await meals.isVisible()) {
    await expect(soup).toBeHidden();
    await meals.click();
  }
  await expect(soup).toBeChecked();
  await checkPage(page);
  await page.getByRole("button", { name: "Send to Tasks" }).click();
  await expect(page.getByText("Added 2 items to Shopping in Tasks.")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Send to Tasks" }).click();
  await expect(page.getByText("Everything is already in Shopping in Tasks.")).toBeVisible();
  await page.getByRole("button", { name: "Open Tasks" }).first().click();
  await expect(page.getByText("2 eggs")).toBeVisible({ timeout: 30_000 });
});

test("writes a recipe with a photo, warns before losing changes, copies and deletes it", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "New recipe", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New recipe" });
  await form.getByLabel("Name", { exact: true }).fill("Grandad's fudge");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Grandad's fudge");
  await form
    .locator("input[type=file]:not([capture])")
    .setInputFiles({ name: "fudge.png", mimeType: "image/png", buffer: PHOTO });
  await expect(form.getByAltText("The chosen dish")).toBeVisible();
  await checkPage(page);
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Grandad's fudge (copy)" }),
  ).toBeVisible();
  const copy = page.getByRole("link", { name: "Grandad's fudge (copy)" });
  const remove = async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(copy).toHaveCount(0);
    await expect(page.getByText("Deleted 'Grandad's fudge (copy)'")).toBeVisible();
  };
  await remove();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("'Grandad's fudge (copy)' is back")).toBeVisible();
  await copy.click();
  await remove();
  await saved(page);
  // The two shared a picture, which must outlive the copy.
  await page.reload();
  await page.getByRole("link", { name: "Grandad's fudge", exact: true }).click();
  await expect(page.locator(".recipes-hero img")).toBeVisible();
});

test("imports pasted text and recipe data, and says why a link can't be read", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a recipe" });
  await page.route("https://recipes.example/**", (route) => route.abort());
  await dialog.getByLabel("From a link").fill("https://recipes.example/soup");
  expect(elsewhere).toEqual([]);
  await dialog.getByRole("button", { name: "Read page" }).click();
  await expect(dialog.getByText("recipes.example doesn't let other sites read")).toBeVisible();
  expect(elsewhere).toEqual(["https://recipes.example/soup"]);
  elsewhere = [];
  await checkPage(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "Discard this import?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await dialog
    .getByLabel("Or paste the recipe")
    .fill("Leek soup\n\nIngredients\n2 leeks\n1 litre stock\n\nMethod\nSlice the leeks.\nSimmer.");
  await dialog.getByRole("button", { name: "Review recipe" }).click();
  const form = page.getByRole("dialog", { name: "Check your recipe" });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Leek soup");
  await expect(form.getByLabel("Ingredients", { exact: true })).toHaveValue(
    "2 leeks\n1 litre stock",
  );
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await dialog.locator("input[type=file]").setInputFiles({
    name: "recipe.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        "@graph": [
          {
            "@type": "Recipe",
            name: "Flatbread",
            prepTime: "PT45S",
            recipeYield: "2 servings",
            recipeIngredient: ["1 1/2 cups flour"],
            recipeInstructions: [{ "@type": "HowToStep", text: "Knead for 20 minutes." }],
          },
        ],
      }),
    ),
  });
  await expect(form.getByLabel("Prep (minutes)", { exact: true })).toHaveValue("0.75");
  await expect(form.getByLabel("Serves or makes", { exact: true })).toHaveValue("2 servings");
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Flatbread" })).toBeVisible();
});

test("finds something quick to cook", async ({ page }) => {
  await open(page);
  const all = await page.locator(".recipes-card").count();
  await page.getByLabel("Time", { exact: true }).selectOption({ label: "30 min or less" });
  await expect(page).toHaveURL(/time=30/);
  await expect(page.getByRole("status").filter({ hasText: "2 recipes" })).toBeVisible();
  await expect(page.locator(".recipes-card")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".recipes-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator(".recipes-card")).toHaveCount(all);
});

/** A Paprika export: a ZIP of compressed recipes. */
const paprika = (...recipes: { name: string; [field: string]: unknown }[]) => ({
  name: "My recipes.paprikarecipes",
  mimeType: "application/octet-stream",
  buffer: Buffer.from(
    zipSync(
      Object.fromEntries(
        recipes.map((recipe) => [
          `${recipe.name}.paprikarecipe`,
          gzipSync(strToU8(JSON.stringify(recipe))),
        ]),
      ),
    ),
  ),
});
const PIE = {
  name: "Leek pie",
  ingredients: "3 leeks\n200 g pastry",
  directions: "Fry the leeks.\nBake for 25 minutes.",
  notes: "Good cold too",
  servings: "6",
  rating: 4,
  categories: ["Picnic"],
  photo_data: PHOTO.toString("base64"),
};

test("brings recipes over from Paprika, once, and can take them out again", async ({ page }) => {
  await open(page);
  const cards = page.locator(".recipes-card");
  const before = await cards.count();
  const choose = async (file: ReturnType<typeof paprika>) => {
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.getByRole("dialog").locator("input[type=file]").setInputFiles(file);
  };
  const three = paprika(PIE, { ...PIE, name: "Scones" }, { ...PIE, name: "Oat bars" });
  await choose(three);
  const list = page.getByRole("dialog", { name: "Import recipes" });
  await expect(list.getByText("3 recipes in this file.")).toBeVisible();
  await list.getByRole("checkbox", { name: /Oat bars/ }).uncheck();
  await checkPage(page);
  await list.getByRole("button", { name: "Add 2 recipes" }).click();
  await expect(page.getByText("Added 2 recipes")).toBeVisible();
  await expect(cards).toHaveCount(before + 2);
  // The ones that are there already stay as they are.
  await choose(three);
  await expect(list.getByText("2 are already in your recipes.")).toBeVisible();
  await list.getByRole("button", { name: "Add 1 recipe" }).click();
  await expect(page.getByText("Added 1 recipe", { exact: true })).toBeVisible();
  await expect(cards).toHaveCount(before + 3);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByText(/^Took out/)).toBeVisible();
  await page.getByRole("link", { name: "Leek pie", exact: true }).click();
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  await expect(page.getByText("6 servings", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Notes" })).toContainText("Good cold too");
  // One recipe opens in the form, like any other import.
  await choose(paprika({ ...PIE, name: "Flapjack" }));
  const form = page.getByRole("dialog", { name: "Check your recipe" });
  await expect(form.getByAltText("The chosen dish")).toBeVisible();
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue("Good cold too");
  await form.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await choose({ ...paprika(), buffer: Buffer.from("PK, but nothing else") });
  await expect(page.getByRole("alert").filter({ hasText: "couldn't be read" })).toBeVisible();
});

test("rates and notes a recipe after cooking, and shows the note the next time", async ({
  page,
}) => {
  await open(page);
  await addRecipe(page, "Rice", "200 g rice", "Boil the rice.");
  await page.getByRole("button", { name: "Start cooking" }).click();
  const cook = page.getByRole("dialog", { name: "Rice" });
  await cook.getByRole("button", { name: "Last step done" }).click();
  await cook.getByText("4 stars", { exact: true }).locator("..").click();
  await cook.getByRole("button", { name: "Add a note" }).click();
  const notes = page.getByRole("dialog", { name: "Notes" });
  const box = notes.getByRole("textbox", { name: "Notes" });
  await box.fill("Less water");
  // The arrow keys move in the text, not between steps, and Escape asks before losing it.
  await box.press("ArrowLeft");
  await box.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(box).toHaveValue("Less water");
  await checkPage(page);
  await box.press("Control+Enter");
  await expect(notes).toBeHidden();
  await cook.getByRole("button", { name: "Finish" }).click();
  const section = page.getByRole("region", { name: "Notes" });
  await expect(section).toContainText("Less water");
  await expect(page.getByRole("img", { name: "Rated 4 out of 5" })).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(section).toContainText("Less water");
  await checkPage(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Edit recipe" });
  await expect(form.getByLabel("Method", { exact: true })).toHaveValue("Boil the rice.");
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue("Less water");
  await form.getByRole("button", { name: "Cancel" }).click();
  // Still one step, with the note beside the ingredients.
  await page.getByRole("button", { name: "Start cooking" }).click();
  await expect(cook.getByText("Step 1 of 1", { exact: true })).toBeVisible();
  const list = cook.getByRole("button", { name: "Ingredients" });
  if (await list.isVisible()) await list.click();
  await expect(cook.getByText("Less water")).toBeVisible();
});

test("keeps the screen on while cooking, and says so", async ({ page }) => {
  await page.addInitScript(() => {
    const held = { count: 0 };
    Object.assign(window, { held });
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: async () => {
          held.count++;
          return { released: false, release: async () => void held.count-- };
        },
      },
    });
  });
  const held = () =>
    page.evaluate(() => (window as unknown as { held: { count: number } }).held.count);
  await open(page);
  await page.getByRole("link", { name: STEW }).last().click();
  expect(await held()).toBe(0);
  await page.getByRole("button", { name: "Start cooking" }).click();
  await expect.poll(held).toBe(1);
  await page.getByRole("button", { name: "Let the screen turn off" }).click();
  await expect.poll(held).toBe(0);
  await page.getByRole("button", { name: "Keep the screen on" }).click();
  await expect.poll(held).toBe(1);
  await page.keyboard.press("Escape");
  await expect.poll(held).toBe(0);
});

test("shops from the list without a connection, with things no recipe needs", async ({ page }) => {
  await open(page, "/recipes?view=shopping");
  const add = page.getByLabel("Add an item");
  await add.fill("Bin bags");
  await add.press("Enter");
  await add.fill("2 litres milk");
  await add.press("Enter");
  await expect(add).toHaveValue("");
  await expect(add).toBeFocused();
  await checkPage(page);
  await page.context().setOffline(true);
  const bags = page.getByRole("checkbox", { name: "Bin bags" });
  await bags.check();
  const first = page.locator(".recipes-aisle").first().getByRole("checkbox").first();
  await first.check();
  await add.fill("Candles");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Send to Tasks" })).toBeDisabled();
  await page.getByRole("button", { name: "Remove 2 litres milk" }).click();
  const milk = page.getByRole("checkbox", { name: "2 litres milk" });
  await expect(milk).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(milk).toBeVisible();
  await page.context().setOffline(false);
  await page.reload();
  await expect(bags).toBeChecked();
  await expect(first).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Candles" })).not.toBeChecked();
  // They are for the next shop, whichever week that is, planned or not.
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(milk).toBeVisible();
  await page.getByRole("button", { name: "Untick all" }).click();
  await expect(bags).not.toBeChecked();
});

test("switches units, and a double press on Save adds one recipe", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "New recipe", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New recipe" });
  await form.getByLabel("Name", { exact: true }).fill("Shortbread");
  await form.getByLabel("Ingredients", { exact: true }).fill("8 oz flour");
  await form.getByRole("button", { name: "Save recipe" }).dblclick();
  await expect(form).toBeHidden();
  await page.getByLabel("Units").selectOption({ label: "Metric units" });
  await expect(page.getByText(/^2\d\d g flour$/)).toBeVisible();
  await saved(page);
  await page.getByRole("link", { name: "All recipes" }).click();
  await expect(page.getByRole("link", { name: "Shortbread", exact: true })).toHaveCount(1);
});

test("prints a recipe without the buttons", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: STEW }).last().click();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { level: 1, name: STEW })).toBeVisible();
  await expect(page.getByText("2 tbsp olive oil", { exact: true })).toBeVisible();
  for (const name of ["Start cooking", "Edit", "Make more", "More actions"])
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
  await expect(page.getByRole("checkbox").first()).toBeHidden();
});

test("shares a recipe with its picture, says so on its page, and Undo keeps it shared", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "New recipe", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: /^(New|Edit) recipe$/ });
  const photo = () =>
    form
      .locator("input[type=file]:not([capture])")
      .setInputFiles({ name: "soup.png", mimeType: "image/png", buffer: PHOTO });
  await form.getByLabel("Name", { exact: true }).fill("Leek soup");
  await photo();
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Leek soup/ });
  await expect(dialog.getByText("Its picture is shared with it.")).toBeVisible();
  await expect(dialog.getByText(/People see everything saved in the recipe/)).toBeVisible();
  await dialog.getByRole("combobox", { name: "General access", exact: true }).click();
  await page.getByRole("option", { name: /^Anyone with the link/ }).click();
  await expect(dialog.getByRole("combobox", { name: "General access", exact: true })).toContainText(
    "Anyone with the link",
  );
  await checkPage(page);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const note = page.getByText("Anyone with the link can open this recipe.", { exact: true });
  await expect(note).toBeVisible();
  // Nothing is left to press: the picture went with it.
  await expect(page.getByRole("button", { name: "Share the picture" })).toHaveCount(0);
  // It is still its owner's to change, and a new photo goes to the same people.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await photo();
  await expect(
    form.getByText("You've shared this recipe, so the new photo is shared with it."),
  ).toBeVisible();
  await form.getByLabel("Ingredients", { exact: true }).fill("3 leeks");
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(page.getByText("3 leeks", { exact: true })).toBeVisible();
  await expect(note).toBeVisible();
  await expect(page.getByRole("button", { name: "Share the picture" })).toHaveCount(0);
  await checkPage(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/Undo shares it with them again/)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("'Leek soup' is back", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Leek soup", exact: true }).click();
  await expect(note).toBeVisible();
});

/** A recipe in Bea's pod, on a server that knows nothing of the reader. */
async function theirs(page: Page) {
  const url = "https://bea.example/recipes/bean-soup.ttl";
  const image = "https://bea.example/recipes/pictures/bean-soup.png";
  const body = await serializeRecipe(url, {
    name: "Bean soup",
    ingredients: ["400 g beans", "2 onions"],
    instructions: ["Simmer for 20 minutes", "Serve"],
    recipeYield: "2 servings",
    rating: 4,
    image,
  });
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, HEAD, OPTIONS",
    "access-control-allow-headers": "accept, content-type",
    "access-control-expose-headers": "etag, wac-allow, link",
  };
  const requests: { method: string; headers: Record<string, string> }[] = [];
  await page.context().route("https://bea.example/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    requests.push({ method: request.method(), headers: await request.allHeaders() });
    if (request.url() === url)
      return route.fulfill({ body, headers: { ...cors, "content-type": "text/turtle" } });
    if (request.url() === image)
      return route.fulfill({ body: PHOTO, headers: { ...cors, "content-type": "image/png" } });
    return route.fulfill({ status: 404, headers: cors });
  });
  return {
    url,
    /** Only Bea's pod was asked, only to read, and without saying who asked. */
    check() {
      expect(elsewhere.filter((address) => !address.startsWith("https://bea.example/"))).toEqual(
        [],
      );
      elsewhere = [];
      for (const { method, headers } of requests) {
        expect(["GET", "HEAD"]).toContain(method);
        for (const name of ["authorization", "dpop", "cookie", "referer"])
          expect(headers).not.toHaveProperty(name);
      }
    },
  };
}

test("someone else's recipe opens to cook from and to copy, and can be found again", async ({
  page,
}) => {
  const pod = await theirs(page);
  await open(page, `/recipes?recipe=${encodeRef(pod.url)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Bean soup" })).toBeVisible();
  await expect(page.getByText(/shared this recipe\. You can cook from it/)).toContainText(
    "bea.example",
  );
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  for (const name of ["Edit", "Share", "More actions"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Make more" }).click();
  await expect(page.getByText("600 g beans", { exact: true })).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Start cooking" }).click();
  await expect(page.getByRole("button", { name: "Start 20 min timer" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "All recipes", exact: true }).click();
  const others = page.getByRole("list", { name: "Opened from other people" });
  await expect(others.getByRole("link", { name: "Bean soup", exact: true })).toBeVisible();
  await checkPage(page);
  await others.getByRole("link", { name: "Bean soup", exact: true }).click();
  // A copy is the reader's own, with its picture, and says where it came from.
  await page.getByRole("button", { name: "Save to my recipes" }).click();
  await expect(page.getByText("Saved to your recipes. This is your copy.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  await expect(page.getByRole("link", { name: "a recipe at bea.example" })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText(/shared this recipe\. You can cook from it/)).toBeVisible();
  await page.getByRole("link", { name: "All recipes", exact: true }).click();
  await expect(page.locator("[data-recipe]").filter({ hasText: "Bean soup" })).toHaveCount(0);
  pod.check();
});

test("a shared link opens without an account", async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("suite.accounts.v1"));
  const pod = await theirs(page);
  await page.goto(`/recipes/view?recipe=${encodeRef(pod.url)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Bean soup" })).toBeVisible();
  await expect(page.locator(".recipes-hero img")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in to save it" })).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Start cooking" }).click();
  await page.getByRole("button", { name: "Start 20 min timer" }).click();
  await checkPage(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Timers" })).toBeVisible();
  await page.goto("/recipes/view");
  await expect(page.getByText("This link is incomplete")).toBeVisible();
  pod.check();
});
