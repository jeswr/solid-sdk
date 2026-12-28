// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import AxeBuilder from "@axe-core/playwright";
import { serializeRecipe } from "@jeswr/solid-recipe";
import { expect, type Page, test } from "@playwright/test";
import { encodeRef } from "../src/lib/refs";
import { fadedIn } from "./axe-results";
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
  const box = page.getByRole("combobox", { name: "Search recipes" });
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
    // Even with reduced motion, a newly opened picker fades in for 80 ms.
    await fadedIn(page);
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

const day = (page: Page, name: string) =>
  page.locator(".recipes-day").filter({ has: page.locator("h3", { hasText: name }) });
const dishes = (page: Page, name: string) => day(page, name).locator(".recipes-dish");
/** Plans a recipe from the meal plan. */
async function plan(page: Page, on: string, recipe: string, meal?: string) {
  await page.getByRole("button", { name: new RegExp(`^Add a meal on ${on}`) }).click();
  const picker = page.getByRole("dialog", { name: new RegExp(`^${on}`) });
  if (meal) await picker.getByText(meal, { exact: true }).click();
  await picker.getByRole("button", { name: recipe }).click();
  await expect(picker).toBeHidden();
  await saved(page);
}
/** The newest message comes first. */
const undo = (page: Page) =>
  page.getByRole("button", { name: "Undo", exact: true }).first().click();

test("plans a week, moves a meal beside another and undoes it", async ({ page }) => {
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
  await expect(day(page, "Tue")).toContainText("Red lentil dal");
  await plan(page, "Friday", "Lemon & herb traybake");
  const change = page.getByRole("button", { name: /^Change .*: Red lentil dal$/ });
  await change.press("Enter");
  await page.getByRole("menuitem", { name: "Move" }).press("Enter");
  const days = page.getByRole("dialog", { name: "Move to which day?" });
  await expect(days.getByRole("button", { name: /^Tue.*Here now/ })).toBeDisabled();
  await expect(days).toHaveCSS("opacity", "1");
  await checkPage(page);
  await days.getByRole("button", { name: /^Fri.*Lemon & herb traybake/ }).press("Enter");
  // Both are for dinner now: nothing was swapped.
  await expect(dishes(page, "Fri")).toHaveCount(2);
  await expect(dishes(page, "Tue")).toHaveCount(0);
  // The keyboard stays with the dish.
  await expect(change).toBeFocused();
  await expect(change).toHaveAccessibleName(/^Change Friday/);
  await undo(page);
  await expect(day(page, "Tue")).toContainText("Red lentil dal");
  await expect(dishes(page, "Fri")).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(day(page, "Tue")).toContainText("Red lentil dal");
  if (wide(page)) {
    await dishes(page, "Tue").dragTo(day(page, "Sun"));
    await expect(day(page, "Sun")).toContainText("Red lentil dal");
  }
  await checkPage(page);
});

test("plans breakfast, lunch and several dishes, and takes one off again", async ({ page }) => {
  await open(page, "/recipes?view=plan");
  await page.getByRole("button", { name: "Next week" }).click();
  await plan(page, "Monday", "Red lentil dal");
  // A plain dinner needs no label.
  await expect(day(page, "Mon")).not.toContainText("Dinner");
  await plan(page, "Monday", "Blueberry oat pancakes", "Breakfast");
  await plan(page, "Monday", "Sesame noodle salad", "Lunch");
  await plan(page, "Monday", "Lemon & herb traybake");
  const names = [
    /Blueberry oat pancakesBreakfast/,
    /Sesame noodle saladLunch/,
    /Red lentil dalDinner/,
    /Lemon & herb traybakeDinner/,
  ];
  await expect(dishes(page, "Mon")).toHaveText(names);
  await checkPage(page);
  await page.reload();
  await expect(dishes(page, "Mon")).toHaveText(names);
  await page.getByRole("button", { name: /^Change Monday.*: Red lentil dal$/ }).click();
  await page.getByRole("menuitem", { name: "Take off Monday" }).click();
  await expect(dishes(page, "Mon")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /^Add a meal on Monday/ })).toBeFocused();
  await undo(page);
  await expect(dishes(page, "Mon")).toHaveText(names);
  await page.getByRole("button", { name: /^Change Monday.*: Sesame noodle salad$/ }).click();
  await page.getByRole("menuitem", { name: "Move" }).click();
  const days = page.getByRole("dialog", { name: "Move to which day?" });
  await days.getByText("Dinner", { exact: true }).click();
  await days.getByRole("button", { name: /^Mon/ }).first().click();
  await expect(dishes(page, "Mon").filter({ hasText: "Sesame" })).toContainText("Dinner");
  await saved(page);
  // Moving to another day keeps the meal.
  await page.getByRole("button", { name: /^Change Monday.*: Blueberry/ }).click();
  await page.getByRole("menuitem", { name: "Move" }).click();
  await days.getByRole("button", { name: /^Wed/ }).first().click();
  await expect(dishes(page, "Wed")).toHaveText([/Blueberry oat pancakesBreakfast/]);
  // Or to the week after, and back.
  await page.getByRole("button", { name: /^Change Wednesday.*: Blueberry/ }).click();
  await page.getByRole("menuitem", { name: "Move" }).click();
  await days.getByRole("button", { name: /^Wed/ }).last().click();
  await expect(dishes(page, "Wed")).toHaveCount(0);
  await saved(page);
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(dishes(page, "Wed")).toHaveText([/Blueberry oat pancakesBreakfast/]);
  await undo(page);
  await expect(dishes(page, "Wed")).toHaveCount(0);
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(dishes(page, "Wed")).toHaveText([/Blueberry oat pancakesBreakfast/]);
});

test("copies last week into an empty one, and takes it back", async ({ page }) => {
  await open(page, "/recipes?view=plan");
  await expect(page.locator(".recipes-dish")).toHaveCount(6);
  const copy = page.getByRole("button", { name: "Copy last week" });
  await expect(copy).toHaveCount(0);
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.locator(".recipes-dish")).toHaveCount(0);
  await copy.click();
  await expect(page.locator(".recipes-dish")).toHaveCount(6);
  await expect(copy).toHaveCount(0);
  await expect(dishes(page, "Sat")).toContainText("Breakfast");
  await saved(page);
  await undo(page);
  await expect(page.locator(".recipes-dish")).toHaveCount(0);
  await expect(copy).toBeVisible();
});

test("plans a recipe from its page beside what is there, and lists today's dishes", async ({
  page,
}) => {
  // A Thursday, which has a lunch and a dinner in the sample plan.
  await page.clock.setFixedTime(new Date("2026-12-24T09:00:00Z"));
  await open(page);
  const today = page.getByRole("region", { name: "Planned for today" });
  await expect(today.getByRole("listitem")).toHaveText([new RegExp(`Lunch.*|${STEW}`), /dal/]);
  await page.getByRole("link", { name: "Blueberry oat pancakes" }).last().click();
  await page.getByRole("button", { name: "Plan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Which day?" });
  await expect(dialog.getByRole("radio", { name: "Breakfast" })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: "Breakfast" })).toBeFocused();
  const first = dialog.getByRole("button", { name: /^Today/ });
  await expect(first).toContainText(STEW);
  await expect(first).toContainText("Red lentil dal");
  await checkPage(page);
  await first.click();
  await expect(page.getByText(/^Blueberry oat pancakes is planned for breakfast on/)).toBeVisible();
  await page.getByRole("link", { name: "All recipes" }).click();
  await expect(today.getByRole("listitem")).toHaveCount(3);
  await expect(today.getByRole("listitem").first()).toContainText("Blueberry oat pancakes");
  await checkPage(page);
});

async function listAction(page: Page, name: string) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
const item = (page: Page, name: string | RegExp) => page.getByRole("checkbox", { name });
/** The part of the list that a line is in. */
const shelf = (page: Page, name: string) =>
  page.locator(".recipes-aisle, .recipes-basket").filter({
    has: page.getByRole("heading", { level: 3, name, exact: true }),
  });

test("adds up the shopping for a week and sends it to Tasks once", async ({ page }) => {
  await open(page);
  await addRecipe(page, "Carrot soup", "200 g carrots\n1 onion");
  await page.getByRole("link", { name: "All recipes" }).click();
  await addRecipe(page, "Carrot cake", "300 g carrots\n2 eggs");
  await page.getByRole("link", { name: "All recipes" }).click();
  await view(page, "Meal plan");
  await page.getByRole("button", { name: "Next week" }).click();
  await plan(page, "Monday", "Carrot soup");
  await plan(page, "Friday", "Carrot cake");
  await view(page, "Shopping list");
  const carrots = page.getByRole("checkbox", { name: /500 g carrots/ });
  await expect(carrots).toBeVisible();
  await carrots.check();
  await page.reload();
  await expect(carrots).toBeChecked();
  await expect(page.getByText("4 items to get")).toBeVisible();
  await page.getByRole("button", { name: "Untick all" }).click();
  await expect(carrots).not.toBeChecked();
  await undo(page);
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
  await listAction(page, "Send to Tasks");
  await expect(page.getByText("Added 4 items to Shopping in Tasks.")).toBeVisible({
    timeout: 30_000,
  });
  await listAction(page, "Send to Tasks");
  await expect(page.getByText("Everything is already in Shopping in Tasks.")).toBeVisible();
  await page.getByRole("button", { name: "Open Tasks" }).first().click();
  await expect(page.getByText("2 eggs")).toBeVisible({ timeout: 30_000 });
});

test("keeps a list of anything else to buy, until it is ticked and cleared", async ({ page }) => {
  await open(page, "/recipes?view=shopping");
  const field = page.getByRole("textbox", { name: "Add an item" });
  await field.fill("Bananas");
  await field.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await expect(shelf(page, "Fruit and vegetables").getByText("Bananas")).toBeVisible();
  await field.fill("bananas");
  await field.press("Enter");
  await expect(page.getByText("“Bananas” is already on the list.")).toBeVisible();
  // A list from a message, all at once.
  await field.evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "- Dog food\n- Birthday candles\n");
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(item(page, "Dog food")).toBeVisible();
  await expect(item(page, "Birthday candles")).toBeVisible();
  await undo(page);
  await expect(item(page, "Dog food")).toHaveCount(0);
  await checkPage(page);
  await page.getByRole("button", { name: "Change Bananas" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const editing = page.getByRole("textbox", { name: "Change Bananas" });
  await expect(editing).toBeFocused();
  await editing.fill("Green bananas");
  await editing.press("Enter");
  await expect(item(page, "Green bananas")).toBeFocused();
  await page.getByRole("button", { name: "Change Green bananas" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(item(page, "Green bananas")).toHaveCount(0);
  await undo(page);
  await expect(item(page, "Green bananas")).toBeVisible();
  // It isn't part of one week.
  await page.getByRole("button", { name: "Next week" }).click();
  await item(page, "Green bananas").press("Space");
  const basket = shelf(page, "In the basket");
  await expect(basket.getByRole("checkbox", { name: "Green bananas" })).toBeChecked();
  await expect(page.locator(".recipes-shopping").getByRole("checkbox").first()).toBeFocused();
  await checkPage(page);
  await page.getByRole("button", { name: "Clear ticked" }).click();
  await expect(basket).toHaveCount(0);
  await undo(page);
  await expect(item(page, "Green bananas")).toBeChecked();
  await page.getByRole("button", { name: "Clear ticked" }).click();
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(item(page, "2 pints milk")).toBeVisible();
  await expect(item(page, "Green bananas")).toHaveCount(0);
});

test("clears what was bought for the week's meals, and shows it again", async ({ page }) => {
  await open(page, "/recipes?view=plan");
  await page.getByRole("button", { name: "Next week" }).click();
  await plan(page, "Monday", "Red lentil dal");
  await view(page, "Shopping list");
  await item(page, /red lentils/).click();
  await page.getByRole("button", { name: "Clear ticked" }).click();
  await expect(item(page, /red lentils/)).toHaveCount(0);
  await expect(page.getByText("1 item for this week's meals cleared away.")).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(item(page, /red lentils/)).toBeChecked();
});

test("shops without a connection, and saves it once there is one", async ({ page, context }) => {
  await open(page, "/recipes?view=shopping");
  await expect(item(page, "2 pints milk")).toBeVisible();
  await context.setOffline(true);
  await item(page, "2 pints milk").click();
  await page.getByRole("textbox", { name: "Add an item" }).fill("Ice");
  await page.keyboard.press("Enter");
  await expect(item(page, "2 pints milk")).toBeChecked();
  await expect(page.getByText(/2 changes are waiting to be saved/)).toBeVisible();
  await checkPage(page);
  await context.setOffline(false);
  await expect(page.getByText(/waiting to be saved/)).toHaveCount(0);
  await page.reload();
  await expect(item(page, "2 pints milk")).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Ice", exact: true })).toBeVisible();
});

test("opens this week's meals and the list after a reload without a connection", async ({
  page,
  context,
}) => {
  await open(page, "/recipes?view=shopping");
  await expect(item(page, "2 pints milk")).toBeVisible();
  // The second visit is served from this device.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(item(page, "2 pints milk")).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("You can go on ticking and adding things.")).toBeVisible();
  await item(page, "2 pints milk").click();
  await expect(item(page, "2 pints milk")).toBeChecked();
  await checkPage(page);
  await view(page, "Meal plan");
  await expect(page.getByRole("button", { name: /^Add a meal on/ }).first()).toBeDisabled();
  await page.getByRole("link", { name: STEW }).first().click();
  await expect(page.getByText("2 tbsp olive oil", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
  await page.goto("/recipes?view=shopping");
  await expect(item(page, "2 pints milk")).toBeChecked();
});

test("adds a recipe that isn't planned to the shopping list, for as many as wanted", async ({
  page,
}) => {
  await open(page);
  await addRecipe(page, "Carrot soup", "200 g carrots");
  await page.getByRole("button", { name: "Make more", exact: true }).click();
  await page.locator(".recipes-app").getByRole("button", { name: "Shopping list" }).click();
  await expect(item(page, "300 g carrots")).toBeVisible();
  await checkPage(page);
  await page.getByRole("button", { name: "Add to shopping list" }).click();
  await expect(page.getByText("Added Carrot soup to your shopping list")).toBeVisible();
  await page.getByRole("button", { name: "Open this week's list" }).click();
  await expect(page.getByRole("textbox", { name: "Add an item" })).toBeVisible();
  await expect(item(page, "300 g carrots")).toBeVisible();
  const meals = page.getByRole("button", { name: /^Meals: / });
  if (await meals.isVisible()) await meals.click();
  await expect(page.getByText("Not in the meal plan")).toBeVisible();
  // A planned meal that is switched off and on again is still for as many.
  const amount = page.locator("#shopping-meals li", { hasText: STEW }).first();
  const tick = amount.getByRole("checkbox");
  if (!(await tick.isChecked())) await tick.click();
  const makes = await amount.getByRole("status").textContent();
  await amount.getByRole("button", { name: "Make more", exact: true }).click();
  await expect(amount.getByRole("status")).not.toHaveText(makes as string);
  const more = (await amount.getByRole("status").textContent()) as string;
  await tick.click();
  await expect(amount.getByRole("status")).toHaveCount(0);
  await tick.click();
  await expect(amount.getByRole("status")).toHaveText(more);
  await page.getByRole("button", { name: "Take Carrot soup off the shopping list" }).click();
  await expect(item(page, "300 g carrots")).toHaveCount(0);
  await undo(page);
  await expect(page.getByText("Not in the meal plan")).toBeVisible();
});

test("a single recipe and this week's list share matching amounts and keep household items", async ({
  page,
}) => {
  await open(page);
  await addRecipe(page, "Rhubarb salad", "200 g rhubarb\n1 tbsp olive oil");
  await page.locator(".recipes-app").getByRole("button", { name: "Shopping list" }).click();
  await expect(page).toHaveURL(/[?&]view=shopping(?:&|$)/);
  const recipeList = page.url();
  await expect(shelf(page, "Herbs, spices and oils").getByText("olive oil")).toBeVisible();
  await item(page, "200 g rhubarb").click();
  await page.getByRole("button", { name: "Add to shopping list" }).click();
  await page.getByRole("button", { name: "Open this week's list" }).click();
  await expect(item(page, "200 g rhubarb")).toBeChecked();
  const extra = page.getByRole("textbox", { name: "Add an item" });
  await extra.fill("Hand soap");
  await extra.press("Enter");
  await expect(item(page, "Hand soap")).toBeVisible();
  await item(page, "200 g rhubarb").click();
  await expect(item(page, "200 g rhubarb")).not.toBeChecked();
  await page.goto(recipeList);
  await expect(item(page, "200 g rhubarb")).not.toBeChecked();
  await item(page, "200 g rhubarb").click();
  await page.getByRole("button", { name: "Open this week's list" }).click();
  await expect(item(page, "Hand soap")).toBeVisible();
  await expect(item(page, "200 g rhubarb")).toBeChecked();
});

test("Undo without an offline list keeps the other recipe's matching tick", async ({
  page,
  context,
}) => {
  await open(page);
  const preview = page.locator(".recipes-app").getByRole("button", { name: "Shopping list" });
  const add = page.getByRole("button", { name: "Add to shopping list" });
  const waiting = () =>
    page.evaluate(() =>
      Object.keys(localStorage).some((key) => key.startsWith("recipes:list-changes:")),
    );
  await addRecipe(page, "Parsnip stew", "2 parsnips");
  await preview.click();
  await item(page, "2 parsnips").click();
  await add.click();
  await expect(page.getByRole("button", { name: "Open this week's list" })).toBeVisible();
  await expect.poll(waiting).toBe(false);
  await open(page, "/recipes?view=shopping");
  await expect(item(page, "2 parsnips")).toBeChecked();

  await view(page, "Recipes");
  await addRecipe(page, "Parsnip soup", "2 parsnips\n1 onion");
  await saved(page);
  // Reopen the recipe without a cached shopping list, then lose the connection.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("recipes:copy:") && key.includes(":list:")) localStorage.removeItem(key);
  });
  await page.reload();
  await expect(preview).toBeVisible();
  await context.setOffline(true);
  await preview.click();
  await expect(page.getByText(/Couldn't read your shopping list/)).toBeVisible();
  await item(page, "2 parsnips").press("Space");
  await expect(item(page, "2 parsnips")).toBeChecked();
  await add.press("Enter");
  await expect(page.getByText("Added Parsnip soup to your shopping list")).toBeVisible();
  expect(await waiting()).toBe(true);
  await page.getByRole("button", { name: "Undo", exact: true }).first().press("Enter");
  await expect(add).toBeVisible();
  await expect(item(page, "2 parsnips")).toBeChecked();
  expect(await waiting()).toBe(false);
  await checkPage(page);
  await context.setOffline(false);
  await open(page, "/recipes?view=shopping");
  await expect(item(page, "2 parsnips")).toBeChecked();
  await expect(item(page, "4 parsnips")).toHaveCount(0);
});

test("prints the shopping list with what is still to get", async ({ page }) => {
  await open(page, "/recipes?view=shopping");
  await item(page, "Washing-up liquid").click();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByText("2 pints milk")).toBeVisible();
  await expect(page.getByText("Washing-up liquid")).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Add an item" })).toBeHidden();
  for (const name of ["More actions", "Change 2 pints milk", "Next week"])
    await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
});

test("keeps notes with a recipe: on its page, in the form, at the end of cooking", async ({
  page,
}) => {
  await open(page);
  await addRecipe(page, "Fish pie", "500 g fish", "Mix.\nBake.");
  await page.getByRole("button", { name: "Add a note" }).click();
  const notes = page.getByRole("textbox", { name: "Notes" });
  await expect(notes).toBeFocused();
  await notes.fill("Less salt");
  await checkPage(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const region = page.getByRole("region", { name: "Notes" });
  await expect(region.getByText("Less salt")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit notes" })).toBeFocused();
  await page.getByRole("button", { name: "Start cooking" }).click();
  await page.getByRole("button", { name: "Next step" }).click();
  await page.keyboard.press("ArrowRight");
  const last = page.getByRole("textbox", { name: "Anything to remember for next time?" });
  await expect(last).toHaveValue("Less salt");
  await last.fill("Less salt\nMore dill");
  // The arrow keys belong to the text here, not to the steps.
  await last.press("ArrowLeft");
  await expect(last).toBeFocused();
  await checkPage(page);
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(region.getByText(/Less salt\s+More dill/)).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Edit recipe" });
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue("Less salt\nMore dill");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Fish pie (copy)" })).toBeVisible();
  await expect(region.getByText(/More dill/)).toBeVisible();
  await page.getByRole("link", { name: "All recipes" }).click();
  await search(page, "dill");
  await expect(page.getByRole("status").filter({ hasText: "2 recipes" })).toBeVisible();
  // Going elsewhere while writing keeps what was typed.
  await page.getByRole("link", { name: "Fish pie", exact: true }).click();
  await page.getByRole("button", { name: "Edit notes" }).click();
  await notes.fill("Halve it");
  await page.getByRole("link", { name: "All recipes" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Recipes" })).toBeVisible();
  await page.goBack();
  await expect(region.getByText("Halve it")).toBeVisible();
});

test("the offline notice leaves a recipe note's Save button reachable", async ({
  page,
  context,
}) => {
  await open(page);
  await addRecipe(
    page,
    "Mint sauce",
    "1 bunch mint\n1 tsp sugar\n2 tbsp vinegar",
    "Chop finely.\nMix.\nLeave to stand.",
  );
  await page.getByRole("button", { name: "Add a note" }).click();
  const note = page.getByRole("textbox", { name: "Notes" });
  const save = page
    .getByRole("region", { name: "Notes" })
    .getByRole("button", { name: "Save", exact: true });
  // Check before a click or scroll can move the button out from under a notice.
  const clear = () =>
    save.evaluate((button) => {
      const b = button.getBoundingClientRect();
      return Array.from(document.querySelectorAll("[data-sonner-toast]")).every((toast) => {
        const t = toast.getBoundingClientRect();
        return t.top >= b.bottom || t.bottom <= b.top || t.left >= b.right || t.right <= b.left;
      });
    });
  await context.setOffline(true);
  await note.fill("Use the garden mint");
  await expect(page.getByText(/saved on this device and sync/i)).toHaveCount(0);
  const hint = page.getByText(/Reconnect to save recipes/);
  await expect(hint).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(save).toBeInViewport({ ratio: 1 });
  expect(await clear()).toBe(true);
  await page.getByRole("link", { name: "All recipes" }).click();
  const notice = page.getByText(/^Your note is kept on this device/);
  await expect(notice).toBeVisible();
  await context.setOffline(false);
  await page.goBack();
  await expect(note).toHaveValue("Use the garden mint");
  await expect(save).toBeEnabled();
  await expect(notice).toBeVisible();
  await expect(save).toBeInViewport({ ratio: 1 });
  expect(await clear()).toBe(true);
  await save.click();
  await expect(page.locator(".recipes-note")).toHaveText("Use the garden mint");
  await saved(page);
  await page.reload();
  await expect(page.locator(".recipes-note")).toHaveText("Use the garden mint");
});

test("keeps a note without a connection, and asks when the notes changed meanwhile", async ({
  page,
  context,
}) => {
  await open(page);
  await addRecipe(page, "Fish pie", "500 g fish", "Mix.\nBake.");
  const address = page.url();
  await page.getByRole("button", { name: "Add a note" }).click();
  const notes = page.getByRole("textbox", { name: "Notes" });
  const region = page.getByRole("region", { name: "Notes" });
  await notes.fill("Less");
  await context.setOffline(true);
  await notes.fill("Less salt");
  await expect(region.getByText(/^You're offline\. This stays on this device/)).toBeVisible();
  await page.getByRole("link", { name: "All recipes" }).click();
  await expect(page.getByText(/^Your note is kept on this device/)).toBeVisible();
  await context.setOffline(false);
  await page.goto(address);
  await expect(notes).toHaveValue("Less salt");
  await expect(region.getByText(/^You haven't saved this yet/)).toBeVisible();
  const draft = await page.evaluate(() =>
    Object.keys(localStorage).find((key) => key.startsWith("recipes:note-drafts:")),
  );
  await checkPage(page);
  await region.getByRole("button", { name: "Save", exact: true }).click();
  await expect(region.locator(".recipes-note")).toHaveText("Less salt");
  await saved(page);
  // As it is when another device saved "Less salt" while this was being written here.
  await page.evaluate(
    (key) => localStorage.setItem(key, JSON.stringify({ from: "Older", text: "More dill" })),
    draft as string,
  );
  await page.reload();
  await expect(region.getByText(/changed somewhere else while you were writing/)).toBeVisible();
  await expect(region.getByText("Less salt", { exact: true })).toBeVisible();
  await expect(notes).toHaveValue("More dill");
  await checkPage(page);
  // Leaving decides nothing.
  await page.getByRole("link", { name: "All recipes" }).click();
  await expect(page.getByText(/^Your note isn't saved, because/)).toBeVisible();
  await page.goBack();
  await region.getByRole("button", { name: "Keep both" }).click();
  await expect(notes).toHaveValue("Less salt\n\nMore dill");
  await region.getByRole("button", { name: "Save", exact: true }).click();
  await expect(region.locator(".recipes-note")).toHaveText(/Less salt\s+More dill/);
  await saved(page);
  await page.reload();
  await expect(region.locator(".recipes-note")).toHaveText(/Less salt\s+More dill/);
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
  const dialog = page.getByRole("dialog", { name: "Import recipes" });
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
  await form.getByLabel("Notes", { exact: true }).fill("Sam prefers it thick");
  await photo();
  await form.getByRole("button", { name: "Save recipe" }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Leek soup/ });
  await expect(dialog.getByText("Its picture is shared with it.")).toBeVisible();
  await expect(
    dialog.getByText(/People see everything saved in the recipe.*your notes/),
  ).toBeVisible();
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
    note: "Bea likes it hot",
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
  await expect(page.getByText("Bea likes it hot")).toBeVisible();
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
  await expect(page.getByText("Bea likes it hot")).toHaveCount(0);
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
