// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const TILE = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="beige"/></svg>`;
const REGION = { name: "Place details" };
/** Every request that left for a third party, in order. Nothing here reaches the real services. */
let outside: string[] = [];
const TEAROOM = {
  lat: "51.0480",
  lon: "3.7270",
  name: "Fictional tearoom",
  category: "amenity",
  type: "cafe",
  display_name: "Fictional tearoom, 1, Voldersstraat, Gent, België",
};
/** What the address search answers; undefined stands for a service that can't be reached. */
let results: object[] | undefined;
test.beforeEach(async ({ page }) => {
  outside = [];
  results = [TEAROOM];
  await seedDemoSession(page);
  await page.route(/openstreetmap\.org/, (route) => {
    const url = route.request().url();
    outside.push(url);
    if (url.startsWith("https://tile.")) {
      return route.fulfill({ contentType: "image/svg+xml", body: TILE });
    }
    return results ? route.fulfill({ json: results }) : route.abort();
  });
});

const views = (page: Page) =>
  page.getByRole("navigation", { name: "Places views" }).filter({ visible: true });
async function show(page: Page, name: string) {
  await views(page).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
/** The header's search box, which phones keep behind a button. */
async function search(page: Page, words: string) {
  if ((page.viewportSize()?.width ?? 0) < 768)
    await page.getByRole("button", { name: "Search places" }).click();
  const box = page.getByRole("combobox", { name: "Search places" });
  await box.fill(words);
  await box.press("Enter");
}
async function closeDetails(page: Page) {
  await page
    .getByRole("button", { name: /close details/i })
    .first()
    .click();
  await expect(page.getByRole("region", REGION)).toHaveCount(0);
}
const events = (page: Page) => page.getByRole("list", { name: "Visits and journeys" });
const placeRows = (page: Page) => page.getByRole("list", { name: "Places", exact: true });
async function openNew(page: Page) {
  await page.getByRole("button", { name: "New place" }).first().click();
  return page.getByRole("dialog", { name: "New place" });
}
const otherWays = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Set the position another way" }).click();
const searchBox = (dialog: Locator) => dialog.getByLabel("Search for a place or address");
async function paste(dialog: Locator, position: string) {
  await dialog.getByLabel("Or paste coordinates or a map link").fill(position);
}
async function check(page: Page) {
  for (const dark of [false, true]) {
    await page.evaluate((on) => document.documentElement.classList.toggle("dark", on), dark);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations
        .filter(({ impact }) => impact === "serious" || impact === "critical")
        .map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]),
    ).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("keeps the view, the day and the open place in the address", async ({ page }) => {
  await page.goto("/places");
  await expect(events(page)).toBeVisible();
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page).toHaveURL(/day=\d{4}-\d\d-\d\d/);
  const day = new URL(page.url()).searchParams.get("day") as string;
  await page.getByRole("button", { name: /^Day: / }).click();
  const calendar = page.getByRole("grid");
  await expect(calendar).toBeVisible();
  await expect(page.getByRole("button", { name: /has history/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await show(page, "Places");
  await expect(page).toHaveURL(/view=places/);
  await placeRows(page).getByRole("button", { name: "Merewick library", exact: true }).click();
  await expect(page).toHaveURL(/place=/);
  await expect(page.getByRole("region", REGION)).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("region", REGION).getByRole("heading", { name: "Merewick library" }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("region", REGION)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Timeline" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("day")).toBe(day);
  // A day without history leads to the nearest days with some.
  await page.goto("/places?day=2020-02-03");
  await expect(page.getByText(/Nothing recorded on Monday.*2020/)).toBeVisible();
  await check(page);
});

test("asks before it loads map images, and stops when told", async ({ page }) => {
  await page.goto("/places?view=map");
  const map = page.getByRole("application", { name: /^Map of \d+ places$/ });
  await expect(map).toBeVisible();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await map.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("0");
  expect(outside).toEqual([]);
  // Places that would cover each other share a marker, which zooms in on them.
  await map
    .getByRole("button", { name: /^Zoom in on \d+ places/ })
    .last()
    .click();
  await expect(map.locator(".pl-map-marker").first()).toBeVisible();
  await check(page);
  await page.getByRole("button", { name: "Show map images" }).click();
  await expect(page.getByText(/which then sees which area you look at/)).toBeVisible();
  await check(page);
  expect(outside).toEqual([]);
  await page.getByRole("button", { name: "Load map images" }).click();
  await expect(page.getByRole("link", { name: "© OpenStreetMap contributors" })).toBeVisible();
  await expect.poll(() => outside.length).toBeGreaterThan(0);
  await expect(page.getByText(/which then sees which area you look at/)).toHaveCount(0);
  for (const url of outside)
    expect(url).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
  await page.reload();
  await expect(page.getByRole("link", { name: "© OpenStreetMap contributors" })).toBeVisible();
  await page.getByRole("button", { name: "Turn off map images" }).click();
  await expect(map.locator("img")).toHaveCount(0);
  const before = outside.length;
  await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  await page.reload();
  await expect(map).toBeVisible();
  await expect(page.getByRole("button", { name: "Show map images" })).toBeVisible();
  expect(outside).toHaveLength(before);
});

test("adds a place from a pasted link, corrects it, and logs, edits and deletes its visit", async ({
  page,
}) => {
  await page.goto("/places");
  await page.getByRole("button", { name: "New place" }).first().click();
  const add = page.getByRole("dialog", { name: "New place" });
  await otherWays(add);
  await add.getByLabel("Name", { exact: true }).fill("Harbour tearoom");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add.getByRole("alert")).toContainText("Choose where this place is");
  await paste(add, "https://maps.app.goo.gl/abc123");
  await add.getByLabel("Notes").focus();
  await expect(add.getByRole("alert")).toBeVisible();
  await paste(add, "https://www.google.com/maps/place/x/@51.0543,3.7205,17z");
  await expect(add.getByRole("alert")).toHaveCount(0);
  await expect(add.getByText("51.0543, 3.7205", { exact: true })).toBeVisible();
  await add.getByLabel("Category").click();
  await page.getByRole("option", { name: "Food" }).click();
  await add.getByLabel("Notes").fill("Closed on Mondays");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  const details = page.getByRole("region", REGION);
  await expect(details.getByRole("heading", { name: "Harbour tearoom" })).toBeVisible();
  await expect(details.getByRole("heading", { name: "No visits yet" })).toBeVisible();
  // The place comes before its form; the form keeps what was not changed.
  await details.getByRole("button", { name: "Edit place" }).click();
  const edit = page.getByRole("region", { name: "Edit place" });
  await expect(edit.getByLabel("Name", { exact: true })).toBeFocused();
  await edit.getByLabel("Address").fill("1 Quay Street, Merewick");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(details.getByText("1 Quay Street, Merewick")).toBeVisible();
  await expect(details.getByText("Closed on Mondays")).toBeVisible();
  await expect(details.getByRole("button", { name: "Edit place" })).toBeFocused();
  await details.getByRole("button", { name: "New visit" }).click();
  const visit = page.getByRole("dialog", { name: "New visit" });
  await expect(visit.getByText("Harbour tearoom")).toBeVisible();
  await visit.getByLabel("Arrival time").fill("00:00");
  await visit.getByLabel("Add the leaving time later").click();
  await visit.getByLabel("Notes").fill("Scones");
  await visit.getByRole("button", { name: "Save visit" }).click();
  const row = events(page).getByRole("listitem").filter({ hasText: "Harbour tearoom" });
  await expect(row).toContainText("Scones");
  await expect(row).toContainText("Arrived");
  await row.getByRole("button", { name: "Add leaving time" }).click();
  const change = page.getByRole("dialog", { name: "Edit visit" });
  await change.getByLabel("Arrival time").fill("00:01");
  await change.getByLabel("Add the leaving time later").click();
  await change.getByLabel("Leaving time", { exact: true }).fill("00:00");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(change.getByRole("alert")).toContainText("ends before it starts");
  await change.getByLabel("Arrival time").fill("00:00");
  await change.getByLabel("Notes").fill("Scones and jam");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Scones and jam");
  await row.getByRole("button", { name: /^Options for/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("Deleted the visit to 'Harbour tearoom'")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("Scones and jam");
  await row.getByRole("button", { name: /^Options for/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  await show(page, "Places");
  await expect(placeRows(page).getByRole("button", { name: "Harbour tearoom" })).toBeVisible();
  expect(outside).toEqual([]);
});

test("asks before a form with something in it closes", async ({ page }) => {
  await page.goto("/places");
  await page.getByRole("button", { name: "New place" }).first().click();
  const add = page.getByRole("dialog", { name: "New place" });
  // Untouched, it closes at once.
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);
  await page.getByRole("button", { name: "New place" }).first().click();
  await otherWays(add);
  await add.getByLabel("Name", { exact: true }).fill("Harbour tearoom");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "Discard this place?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Harbour tearoom");
  await add.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(add).toHaveCount(0);
  await page.getByRole("button", { name: "New visit" }).first().click();
  const visit = page.getByRole("dialog", { name: "New visit" });
  await visit.getByLabel("Notes").fill("Scones");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "Discard this visit?" })).toBeVisible();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(visit).toHaveCount(0);
  // Closing the details of a place would take its open form along.
  await show(page, "Places");
  await placeRows(page).getByRole("button", { name: "Merewick library", exact: true }).click();
  await page.getByRole("region", REGION).getByRole("button", { name: "Edit place" }).click();
  const edit = page.getByRole("region", { name: "Edit place" });
  await edit.getByLabel("Notes").fill("Closed on Sundays");
  await page
    .getByRole("button", { name: /close details/i })
    .first()
    .click();
  await expect(page.getByRole("alertdialog", { name: "Discard your changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("region", REGION).getByText("Closed on Sundays")).toBeVisible();
});

test("adds a place from one search, sent only when asked", async ({ page }) => {
  results = [
    TEAROOM,
    {
      ...TEAROOM,
      lat: "51.0543",
      lon: "3.7205",
      name: "Graslei waterfront",
      category: "historic",
      type: "quay",
      display_name: "Graslei waterfront, Gent, België",
    },
    { ...TEAROOM, name: "", type: "house", display_name: "12, Hoogstraat, Gent, België" },
  ];
  await page.goto("/places");
  const add = await openNew(page);
  await expect(searchBox(add)).toBeFocused();
  await searchBox(add).pressSequentially("Tearoom, Gent");
  await expect(add.getByText(/^Sends “Tearoom, Gent” to OpenStreetMap/)).toBeVisible();
  // Nothing is there to fill in, or to save, before there is a place.
  await expect(add.getByLabel("Name", { exact: true })).toHaveCount(0);
  await expect(add.getByRole("button", { name: "Save place" })).toHaveCount(0);
  await check(page);
  expect(outside).toEqual([]);
  await page.keyboard.press("Enter");
  const found = add.getByRole("list", { name: "Results" }).getByRole("listitem");
  await expect(found).toHaveCount(3);
  await expect(found.nth(0)).toContainText("Fictional tearoom");
  await expect(found.nth(0)).toContainText("1 Voldersstraat, Gent, België");
  await expect(found.nth(1)).toContainText("In your places");
  // An address without a name is called by its street.
  await expect(found.nth(2).locator("strong")).toHaveText("12 Hoogstraat");
  await expect(add.getByText("© OpenStreetMap contributors")).toBeVisible();
  await check(page);
  // Another choice replaces what the first one filled in.
  await found.nth(0).getByRole("button").click();
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Fictional tearoom");
  await searchBox(add).press("Enter");
  await found.nth(1).getByRole("button").click();
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Graslei waterfront");
  await expect(add.getByText(/You already have “Graslei waterfront” here/)).toBeVisible();
  await searchBox(add).press("Enter");
  await found.nth(0).getByRole("button").click();
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Fictional tearoom");
  await expect(add.getByLabel("Category")).toContainText("Food");
  await expect(add.getByLabel("Address", { exact: true })).toHaveValue(
    "1 Voldersstraat, Gent, België",
  );
  await expect(add.getByRole("application", { name: "Chosen position" })).toBeVisible();
  // One press more, and it is saved.
  await expect(add.getByRole("button", { name: "Save place" })).toBeFocused();
  await check(page);
  await page.keyboard.press("Enter");
  const details = page.getByRole("region", REGION);
  await expect(details.getByRole("heading", { name: "Fictional tearoom" })).toBeVisible();
  // The same words are never asked for twice.
  expect(outside).toHaveLength(1);
  const asked = new URL(outside[0] as string);
  expect(asked.host).toBe("nominatim.openstreetmap.org");
  expect(asked.searchParams.get("q")).toBe("Tearoom, Gent");
});

test("reads a map link in the search field without sending it", async ({ page }) => {
  await page.goto("/places");
  const add = await openNew(page);
  await searchBox(add).fill("https://maps.app.goo.gl/abc123");
  await expect(add.getByText("It isn’t sent anywhere", { exact: false })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(add.getByRole("alert")).toContainText("Short links");
  await searchBox(add).fill(
    "https://www.google.com/maps/place/Harbour+tearoom/@51.0543,3.7205,17z",
  );
  await expect(add.getByRole("alert")).toHaveCount(0);
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Harbour tearoom");
  await expect(add.getByText("51.0543, 3.7205", { exact: true })).toBeVisible();
  // Correct the position on the map: the middle, moved with the keyboard.
  await otherWays(add);
  await add.getByRole("button", { name: "Pick on the map" }).click();
  const map = add.getByRole("application", { name: "Pick a position" });
  await map.focus();
  await page.keyboard.press("ArrowRight");
  await add.getByRole("button", { name: "Use the middle of the map" }).click();
  await expect(add.getByText("51.0543, 3.7205", { exact: true })).toHaveCount(0);
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(
    page.getByRole("region", REGION).getByRole("heading", { name: "Harbour tearoom" }),
  ).toBeVisible();
  expect(outside).toEqual([]);
});

test("still adds a place when the search can’t be reached or finds nothing", async ({ page }) => {
  await page.goto("/places");
  const add = await openNew(page);
  results = [];
  await searchBox(add).fill("nowhere at all");
  await add.getByRole("button", { name: "Search", exact: true }).click();
  await expect(add.getByText(/^Nothing found/)).toBeVisible();
  results = undefined;
  await searchBox(add).fill("Heron bridge");
  await add.getByRole("button", { name: "Search", exact: true }).click();
  await expect(add.getByRole("alert")).toContainText("couldn’t reach OpenStreetMap");
  // The words are kept as its name, and the other ways are there already.
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Heron bridge");
  await paste(add, "52.0, 1.0");
  await expect(add.getByRole("alert")).toHaveCount(0);
  // Two quick clicks save it once.
  await add.getByRole("button", { name: "Save place" }).dblclick();
  await expect(
    page.getByRole("region", REGION).getByRole("heading", { name: "Heron bridge" }),
  ).toBeVisible();
  await closeDetails(page);
  await expect(placeRows(page).getByRole("button", { name: "Heron bridge" })).toHaveCount(1);
});

test("goes on from a search without a match to OpenStreetMap", async ({ page }) => {
  await page.goto("/places");
  await search(page, "tearoom");
  await expect(page.getByRole("heading", { name: "No places match “tearoom”" })).toBeVisible();
  await check(page);
  await page.getByRole("button", { name: "Look for “tearoom” on OpenStreetMap" }).click();
  const add = page.getByRole("dialog", { name: "New place" });
  await expect(searchBox(add)).toHaveValue("tearoom");
  await expect(searchBox(add)).toBeFocused();
  expect(outside).toEqual([]);
  await page.keyboard.press("Enter");
  // The only result is taken at once.
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Fictional tearoom");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(page.getByRole("region", REGION)).toBeVisible();
  await closeDetails(page);
  // The search has done its work, and the whole list is back.
  await expect(page).not.toHaveURL(/q=/);
  await expect(placeRows(page).getByRole("button", { name: "Fictional tearoom" })).toBeVisible();
});

test("keeps lists of places: make, fill, see, rename, delete and undo", async ({ page }) => {
  await page.goto("/places?view=places");
  const names = placeRows(page).getByRole("heading");
  await expect(names.first()).toBeVisible();
  const all = await names.count();
  const details = page.getByRole("region", REGION);
  const open = (name: string) => placeRows(page).getByRole("button", { name, exact: true }).click();
  await open("Merewick library");
  await details.getByRole("button", { name: "Add to a list" }).click();
  const want = page.getByRole("menuitemcheckbox", { name: "Want to go" });
  await expect(want).not.toBeChecked();
  await want.click();
  await expect(want).toBeChecked();
  await check(page);
  await page.getByRole("menuitem", { name: "New list" }).click();
  const naming = page.getByRole("dialog", { name: "New list" });
  await naming.getByLabel("Name").fill("saved");
  await naming.getByRole("button", { name: "Add to list" }).click();
  await expect(naming.getByRole("alert")).toContainText("what the star does");
  await naming.getByLabel("Name").fill("  Rainy   days ");
  await page.keyboard.press("Enter");
  await expect(naming).toHaveCount(0);
  const chips = details.getByRole("list", { name: "In your lists" });
  await expect(chips.getByRole("button")).toHaveText(["Rainy days", "Want to go"]);
  await check(page);
  await closeDetails(page);
  await open("Gravensteen castle");
  await details.getByRole("button", { name: "Add to a list" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Rainy days" }).click();
  await page.keyboard.press("Escape");
  await expect(chips.getByRole("button")).toHaveText(["Rainy days"]);
  await closeDetails(page);
  // The list and the map show the same, and the address keeps it.
  await page.getByLabel("Filter by list").click();
  await page.getByRole("option", { name: "Rainy days" }).click();
  await expect(names).toHaveText(["Gravensteen castle", "Merewick library"]);
  await expect(page).toHaveURL(/list=Rainy\+days/);
  await page.reload();
  await expect(names).toHaveText(["Gravensteen castle", "Merewick library"]);
  await check(page);
  await show(page, "Map");
  await expect(page.getByRole("application", { name: "Map of 2 places" })).toBeVisible();
  await page.goBack();
  await page.goBack();
  await expect(names).toHaveCount(all);
  await page.goForward();
  await expect(names).toHaveCount(2);
  // A place added from here goes into the list.
  const add = await openNew(page);
  await searchBox(add).fill("51.2, 3.5");
  await add.getByLabel("Name", { exact: true }).fill("Indoor market");
  await expect(add.getByText("It goes into your list “Rainy days”.")).toBeVisible();
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(details.getByRole("heading", { name: "Indoor market" })).toBeVisible();
  await closeDetails(page);
  await expect(names).toHaveCount(3);
  await page.getByRole("button", { name: "Options for the list Rainy days" }).click();
  await page.getByRole("menuitem", { name: "Rename list" }).click();
  const renaming = page.getByRole("dialog", { name: "Rename list" });
  await renaming.getByLabel("Name").fill("want to go");
  await renaming.getByRole("button", { name: "Rename" }).click();
  await expect(renaming.getByRole("alert")).toContainText("already have a list");
  await renaming.getByLabel("Name").fill("Under a roof");
  await renaming.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByText("3 places in Under a roof")).toBeVisible();
  await expect(page).toHaveURL(/list=Under\+a\+roof/);
  await page.getByRole("button", { name: "Options for the list Under a roof" }).click();
  await page.getByRole("menuitem", { name: "Delete list" }).click();
  await expect(page.getByText("Deleted the list 'Under a roof'")).toBeVisible();
  await expect(names).toHaveCount(all + 1);
  await expect(page).not.toHaveURL(/list=/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("The list 'Under a roof' is back")).toBeVisible();
  await page.getByLabel("Filter by list").click();
  await page.getByRole("option", { name: "Under a roof" }).click();
  await expect(names).toHaveCount(3);
  // The star stands beside the lists, in the same choice.
  await page.getByLabel("Filter by list").click();
  await page.getByRole("option", { name: "Saved" }).click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(placeRows(page).getByRole("button", { name: "Gravensteen castle" })).toHaveCount(0);
});

test("stars a place, notes something, gives directions and shares it", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/places?view=places");
  const row = placeRows(page).getByRole("listitem").filter({ hasText: "Gravensteen castle" });
  await row.getByRole("button").click();
  const details = page.getByRole("region", REGION);
  await details.getByRole("button", { name: "Add to saved places" }).click();
  await expect(details.getByRole("button", { name: "Remove from saved places" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await details.getByRole("button", { name: "Add a note" }).click();
  const edit = page.getByRole("region", { name: "Edit place" });
  await expect(edit.getByLabel("Notes")).toBeFocused();
  await page.keyboard.type("Buy the ticket first");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(details.getByText("Buy the ticket first")).toBeVisible();
  await details.getByRole("button", { name: "Directions" }).click();
  const at = "51.0573%2C3.7208";
  for (const [name, href] of [
    ["OpenStreetMap", `https://www.openstreetmap.org/directions?to=${at}`],
    ["Google Maps", `https://www.google.com/maps/dir/?api=1&destination=${at}`],
    ["Apple Maps", `https://maps.apple.com/?daddr=${at}`],
  ] as const) {
    const link = page.getByRole("menuitem", { name });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  await check(page);
  await page.keyboard.press("Escape");
  await details.getByRole("button", { name: "Share place" }).click();
  await expect(page.getByText("Your notes and visits stay private.")).toBeVisible();
  await page.getByRole("menuitem", { name: "Copy link and address" }).click();
  await expect(page.getByText("Copied the name, address and map link")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "Gravensteen castle\nGhent, Belgium\nhttps://www.openstreetmap.org/?mlat=51.0573&mlon=3.7208#map=16/51.0573/3.7208",
  );
  expect(outside).toEqual([]);
  await closeDetails(page);
  await expect(row.getByRole("img", { name: "Saved" })).toBeVisible();
});

test("hands a place to the device’s share sheet where there is one", async ({ page }) => {
  await page.addInitScript(() => {
    const shared: unknown[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: unknown) => void shared.push(data),
    });
  });
  await page.goto("/places?view=places");
  await placeRows(page).getByRole("button", { name: "Merewick library", exact: true }).click();
  await page.getByRole("region", REGION).getByRole("button", { name: "Share place" }).click();
  await page.getByRole("menuitem", { name: "Share with another app" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { shared: unknown[] }).shared))
    .toEqual([
      {
        title: "Merewick library",
        text: "Merewick library\nMerewick · fictional\nhttps://www.openstreetmap.org/?mlat=52.264&mlon=1.606#map=16/52.264/1.606",
      },
    ]);
});

test("invites map images on the map, and stays out of the way once told", async ({ page }) => {
  await page.goto("/places");
  const map = page.getByRole("application", { name: /^Map of/ });
  await map.scrollIntoViewIfNeeded();
  const invitation = map.getByRole("button", { name: "Show map images" });
  await expect(invitation).toBeVisible();
  const tools = await map.getByRole("button", { name: "Zoom in", exact: true }).boundingBox();
  const box = await invitation.boundingBox();
  for (const marker of await map.locator(".pl-map-marker, .pl-map-group").all()) {
    const at = await marker.locator(":scope, .pl-map-pin").last().boundingBox();
    // No marker starts out under the invitation.
    expect(at && box && at.y + at.height / 2 > box.y + box.height).toBe(true);
  }
  // The round New visit button used to cover the map's own buttons on a phone.
  const create = page.getByRole("button", { name: "New visit" }).last();
  if ((page.viewportSize()?.width ?? 0) < 768) {
    const round = await create.boundingBox();
    expect(tools && round && tools.x + tools.width < round.x).toBe(true);
  }
  await map.getByRole("button", { name: "Keep the map without images" }).click();
  await expect(map).toBeFocused();
  await page.reload();
  await expect(map).toBeVisible();
  await expect(map.getByRole("button", { name: "Keep the map without images" })).toHaveCount(0);
  await map.getByRole("button", { name: "Show map images" }).click();
  await expect(map.getByText(/which then sees which area you look at/)).toBeVisible();
  await map.getByRole("button", { name: "Not now" }).click();
  expect(outside).toEqual([]);
});

test("works by keyboard: open, close, change the day, delete and undo", async ({ page }) => {
  await page.goto("/places");
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  const home = events(page).getByRole("button", { name: "The little blue house", exact: true });
  await home.focus();
  await page.keyboard.press("Enter");
  const details = page.getByRole("region", REGION);
  // The details used to open far away without a word.
  await expect(details.getByRole("heading", { name: "The little blue house" })).toBeFocused();
  await page
    .getByRole("button", { name: /close details/i })
    .first()
    .press("Enter");
  await expect(details).toHaveCount(0);
  await expect(home).toBeFocused();
  // The next visit's menu takes over from the one that goes with its row.
  const menus = events(page).getByRole("button", { name: /^Options for/ });
  const before = await menus.count();
  await menus.first().focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Delete" }).press("Enter");
  await expect(menus).toHaveCount(before - 1);
  await expect(menus.first()).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(menus).toHaveCount(before);
  await expect(page.getByText("The visit to 'The little blue house' is back")).toBeVisible();
  const summary = page.getByRole("status").filter({ hasText: /visits?/ });
  await expect(summary.first()).toContainText(/^Yesterday: \d+ visits/);
  await page.getByRole("button", { name: "Previous day" }).press("Enter");
  await expect(summary.first()).not.toContainText("Yesterday");
  await expect(summary.first()).toContainText(/^\w+day, \w+ \d+: \d+ visits/);
  if (phone) await check(page);
});

test("holds hundreds of places and very long names", async ({ page }) => {
  await page.goto("/places?view=import");
  const long = `The ${"very ".repeat(30)}long name of a quiet place by the water`;
  const points = Array.from({ length: 300 }, (_, index) => {
    const name = index ? `Stop ${String(index).padStart(3, "0")}` : long;
    return `<wpt lat="${52 + index / 100}" lon="${1 + (index % 17) / 10}"><name>${name}</name></wpt>`;
  });
  await page.getByLabel("File to import").setInputFiles({
    name: "stops.gpx",
    mimeType: "application/gpx+xml",
    buffer: Buffer.from(`<gpx version="1.1">${points.join("")}</gpx>`),
  });
  // What the file holds, and the button for it, used to be below the end of a phone's screen.
  await expect(page.getByRole("button", { name: "Import", exact: true })).toBeInViewport();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imported" })).toBeVisible({ timeout: 60_000 });
  await show(page, "Places");
  await expect(placeRows(page).getByRole("button", { name: "Stop 299" })).toBeAttached();
  await search(page, "very long name");
  await expect(placeRows(page).getByRole("listitem")).toHaveCount(1);
  await placeRows(page).getByRole("button", { name: long }).click();
  const details = page.getByRole("region", REGION);
  await expect(details.getByRole("heading", { name: long })).toBeVisible();
  expect(await details.evaluate((pane) => pane.scrollWidth <= pane.clientWidth)).toBe(true);
  await check(page);
  await closeDetails(page);
  await show(page, "Map");
  await page.getByRole("button", { name: /^Clear the search/ }).click();
  await expect(page.getByRole("application", { name: /^Map of 3\d\d places$/ })).toBeVisible();
  await check(page);
});

test("asks before a reload loses a place that is half filled in", async ({ page }) => {
  await page.goto("/places");
  const add = await openNew(page);
  await searchBox(add).fill("51.2, 3.5");
  await add.getByLabel("Name", { exact: true }).fill("Heron bridge");
  const asked = page.waitForEvent("dialog");
  // Not page.reload(), which goes on waiting for a load that has been called off.
  await page.evaluate(() => setTimeout(() => location.reload()));
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Heron bridge");
});

test("offers the nearest known place for “I’m here now”", async ({ page, context }) => {
  // By the canal in Ghent, a few steps from the Graslei in the demo's data.
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.0545, longitude: 3.7207, accuracy: 20 });
  await page.goto("/places");
  await page.getByRole("button", { name: "New visit" }).first().click();
  let visit = page.getByRole("dialog", { name: "New visit" });
  await visit.getByRole("button", { name: "I’m here now" }).click();
  await expect(visit.getByRole("button", { name: /Graslei waterfront.*away/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(visit.getByLabel("Add the leaving time later")).toBeChecked();
  await visit.getByRole("button", { name: "Save visit" }).click();
  await expect(
    events(page).getByRole("listitem").filter({ hasText: "Graslei waterfront" }),
  ).toContainText("Arrived");
  // Somewhere new: add it on the way, and come back to the visit.
  await context.setGeolocation({ latitude: 52.0, longitude: 1.0, accuracy: 20 });
  await page.getByRole("button", { name: "New visit" }).first().click();
  visit = page.getByRole("dialog", { name: "New visit" });
  await visit.getByRole("button", { name: "I’m here now" }).click();
  await expect(visit.getByText("None of your places is near here yet.")).toBeVisible();
  await visit.getByRole("button", { name: "Add where I am as a new place" }).click();
  const add = page.getByRole("dialog", { name: "New place" });
  await expect(add.getByText("52, 1", { exact: true })).toBeVisible();
  await add.getByLabel("Name", { exact: true }).fill("Heron bridge");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(visit.getByText("Heron bridge")).toBeVisible();
  await visit.getByRole("button", { name: "Save visit" }).click();
  await expect(
    events(page).getByRole("button", { name: "Heron bridge", exact: true }),
  ).toBeVisible();
  expect(outside).toEqual([]);
});

test("filters and sorts places, and puts a deleted place back with its visits", async ({
  page,
}) => {
  await page.goto("/places?view=places");
  const names = placeRows(page).getByRole("heading");
  await expect(names.first()).toBeVisible();
  const all = await names.count();
  await page.getByLabel("Sort places").click();
  await page.getByRole("option", { name: "Most visited" }).click();
  await expect(names.first()).toHaveText("The little blue house");
  await search(page, "fern merewick");
  await expect(names).toHaveText(["Fern & Finch café"]);
  await expect(page).toHaveURL(/q=fern/);
  await page.getByRole("button", { name: "Clear the search for fern merewick" }).click();
  await expect(names).toHaveCount(all);
  await search(page, "nowhere at all");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(names).toHaveCount(all);
  await check(page);
  const at = (await names.allTextContents()).indexOf("Fern & Finch café");
  await placeRows(page).getByRole("button", { name: "Fern & Finch café" }).click();
  const details = page.getByRole("region", REGION);
  await details.getByRole("button", { name: "Delete place" }).click();
  await expect(page.getByText(/visits? (was|were) deleted with it/)).toBeVisible();
  await expect(details).toHaveCount(0);
  await expect(names).toHaveCount(all - 1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(names).toHaveCount(all);
  // While the message fades it takes focus back from whatever is pressed next.
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  const order = await names.allTextContents();
  const next = order[order.indexOf("Fern & Finch café") + 1] as string;
  // Its visits are back too.
  await placeRows(page).getByRole("button", { name: "Fern & Finch café" }).click();
  await expect(details.getByRole("heading", { name: /^\d+ visits?$/ })).toBeVisible();
  await details.getByRole("button", { name: "Delete place" }).click();
  await expect(names).toHaveCount(all - 1);
  // On to the next place in the list, rather than back to the top of the page.
  await expect(placeRows(page).getByRole("button").nth(at)).toBeFocused();
  await show(page, "Stats");
  await expect(page.getByRole("heading", { name: "Most visited" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Time by category" })).toBeVisible();
  await expect(page.getByRole("main").getByText("Fern & Finch café")).toHaveCount(0);
  await check(page);
});

test("imports a Google export and saved places, without repeating them", async ({ page }) => {
  await page.goto("/places?view=import");
  await check(page);
  const timeline = JSON.stringify({
    semanticSegments: [
      {
        startTime: "2026-11-10T14:00:00Z",
        endTime: "2026-11-10T15:00:00Z",
        visit: {
          topCandidate: {
            placeId: "fictional-observatory",
            placeName: "Merewick observatory",
            placeLocation: { latLng: "52.27, 1.61" },
          },
        },
      },
    ],
  });
  const gpx = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="52.26" lon="1.59"><name>Heath bothy</name></wpt></gpx>`;
  const choose = async (name: string, mimeType: string, body: string) => {
    await page
      .getByLabel("File to import")
      .setInputFiles({ name, mimeType, buffer: Buffer.from(body) });
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByRole("button", { name: "Imported" })).toBeVisible();
  };
  await choose("saved.gpx", "application/gpx+xml", gpx);
  await choose("Timeline.json", "application/json", timeline);
  // A new name of the person's own is kept, and the place isn't added again beside it.
  await show(page, "Places");
  await placeRows(page).getByRole("button", { name: "Heath bothy" }).click();
  await page.getByRole("region", REGION).getByRole("button", { name: "Edit place" }).click();
  const edit = page.getByRole("region", { name: "Edit place" });
  await edit.getByLabel("Name", { exact: true }).fill("Our hut");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await closeDetails(page);
  await show(page, "Import");
  await choose("saved.gpx", "application/gpx+xml", gpx);
  await choose("Timeline.json", "application/json", timeline);
  await page.getByRole("button", { name: "Open the timeline" }).click();
  await expect(page).toHaveURL(/day=2026-11-10/);
  await expect(
    events(page).getByRole("button", { name: "Merewick observatory", exact: true }),
  ).toHaveCount(1);
  await show(page, "Places");
  for (const name of ["Merewick observatory", "Our hut"])
    await expect(placeRows(page).getByRole("button", { name })).toHaveCount(1);
  await expect(placeRows(page).getByRole("button", { name: "Heath bothy" })).toHaveCount(0);
  expect(outside).toEqual([]);
});

test("saves a place from the map, and from where you are", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.0545, longitude: 3.7207, accuracy: 20 });
  await page.goto("/places?view=map");
  const map = page.getByRole("application", { name: /^Map of \d+ places$/ });
  const box = await map.boundingBox();
  if (!box) throw new Error("No map");
  await map.click({ position: { x: box.width * 0.4, y: box.height * 0.8 } });
  await expect(map.getByRole("img", { name: "Pin" })).toBeVisible();
  // Two clicks zoom in, as on any map.
  await map.dblclick({ position: { x: box.width * 0.4, y: box.height * 0.8 } });
  await expect(map.getByRole("img", { name: "Pin" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show where I am" }).click();
  await expect(page.getByText("You are here, within 20 m")).toBeVisible();
  await check(page);
  await page.getByRole("button", { name: "New place here" }).click();
  const add = page.getByRole("dialog", { name: "New place" });
  await expect(add.getByText("51.0545, 3.7207", { exact: true })).toBeVisible();
  await add.getByLabel("Name", { exact: true }).fill("Quay steps");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(
    page.getByRole("region", REGION).getByRole("heading", { name: "Quay steps" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/view=map/);
  // A very long name is cut in the list, which keeps its width.
  await page.getByRole("region", REGION).getByRole("button", { name: "Edit place" }).click();
  const edit = page.getByRole("region", { name: "Edit place" });
  await edit.getByLabel("Name", { exact: true }).fill("Steps by the quay ".repeat(14).trim());
  await edit.getByRole("button", { name: "Save changes" }).click();
  await closeDetails(page);
  await show(page, "Places");
  const list = await placeRows(page).boundingBox();
  const row = await placeRows(page).getByRole("listitem").first().boundingBox();
  expect(row?.width).toBeLessThanOrEqual(list?.width ?? 0);
  expect(list?.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  expect(outside).toEqual([]);
});

test("says why it can't find you", async ({ page, context }) => {
  await context.clearPermissions();
  await page.goto("/places?view=map");
  await page.getByRole("button", { name: "Show where I am" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(/location/);
});

test("takes the name and position from a link pasted in the search", async ({ page }) => {
  await page.goto("/places");
  const add = await openNew(page);
  await searchBox(add).fill("https://maps.app.goo.gl/abc123");
  await searchBox(add).press("Enter");
  await expect(add.getByRole("alert")).toContainText("Short links");
  await searchBox(add).fill("https://www.google.com/maps/place/Heron+bridge/@51.0543,3.7205,17z");
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Heron bridge");
  await expect(add.getByRole("alert")).toHaveCount(0);
  await add.getByRole("button", { name: "Save place" }).click();
  const details = page.getByRole("region", REGION);
  await expect(details.getByRole("heading", { name: "Heron bridge" })).toBeVisible();
  // Asking the way is a link: nothing is sent before it is followed.
  await details.getByRole("button", { name: "Directions" }).click();
  await expect(page.getByRole("menuitem", { name: "Google Maps" })).toHaveAttribute(
    "href",
    /destination=51\.0543%2C3\.7205$/,
  );
  await page.keyboard.press("Escape");
  await expect(details.getByRole("button", { name: "Directions" })).toBeFocused();
  expect(outside).toEqual([]);
});

test("keeps the visit being written while its place is added", async ({ page }) => {
  await page.goto("/places");
  await page.getByRole("button", { name: "New visit" }).first().click();
  const visit = page.getByRole("dialog", { name: "New visit" });
  await visit.getByLabel("Notes").fill("Scones");
  await visit.getByLabel("Arrival time").fill("00:00");
  await visit.getByPlaceholder("Search your places").fill("Heron bridge");
  await visit.getByRole("button", { name: "It’s a new place" }).click();
  const add = page.getByRole("dialog", { name: "New place" });
  await expect(searchBox(add)).toHaveValue("Heron bridge");
  await add.getByRole("button", { name: "Cancel" }).click();
  await expect(add).toHaveCount(0);
  await expect(visit.getByLabel("Notes")).toHaveValue("Scones");
  await visit.getByRole("button", { name: "It’s a new place" }).click();
  await otherWays(add);
  // What was typed to find it is what it is called.
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Heron bridge");
  await paste(add, "52.1, 1.5");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  await expect(visit.getByText("Heron bridge")).toBeVisible();
  await expect(visit.getByLabel("Arrival time")).toHaveValue("00:00");
  await visit.getByRole("button", { name: "Save visit" }).click();
  const row = events(page).getByRole("listitem").filter({ hasText: "Heron bridge" });
  await expect(row).toContainText("Scones");
});

test("lists the places that were not visited yet, and keeps that after a reload", async ({
  page,
}) => {
  await page.goto("/places?view=places");
  const add = await openNew(page);
  await otherWays(add);
  await add.getByLabel("Name", { exact: true }).fill("Quiet cove");
  await paste(add, "52.1, 1.5");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  await closeDetails(page);
  const names = placeRows(page).getByRole("heading");
  await page.getByLabel("Filter by visits").click();
  await page.getByRole("option", { name: "Not visited yet" }).click();
  await expect(names).toHaveText(["Quiet cove"]);
  await page.reload();
  await expect(page.getByLabel("Filter by visits")).toHaveText("Not visited yet");
  await expect(names).toHaveText(["Quiet cove"]);
  await check(page);
});

test("imports a list from Google Takeout, and helps to find what has no position", async ({
  page,
}) => {
  await page.goto("/places?view=import");
  await page.getByLabel("File to import").setInputFiles({
    name: "Want to go.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Title,Note,URL,Tags,Comment",
        "Heron bridge,At dusk,https://www.google.com/maps/place/x/data=!4m2!3m1!1s0x1:0x2,,",
        'Seal rock,,"https://www.google.com/maps/search/52.26,1.59",,',
      ].join("\n"),
    ),
  });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imported" })).toBeVisible();
  expect(outside).toEqual([]);
  await check(page);
  await page.getByRole("button", { name: "Find Heron bridge" }).click();
  const add = page.getByRole("dialog", { name: "New place" });
  await expect(add.getByLabel("Search for a place or address")).toHaveValue("Heron bridge");
  await add.getByRole("button", { name: "Search", exact: true }).click();
  await expect(add.getByLabel("Notes")).toHaveValue("At dusk");
  await expect(add.getByText("It goes into your list “Want to go”.")).toBeVisible();
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Places without a position" })).toContainText(
    "Heron bridgeSaved",
  );
  await show(page, "Places");
  await page.getByLabel("Filter by list").click();
  await page.getByRole("option", { name: "Want to go" }).click();
  await expect(placeRows(page).getByRole("heading")).toHaveText(["Heron bridge", "Seal rock"]);
  // The same places in another list join that one too, and aren't added again.
  await show(page, "Import");
  await page.getByLabel("File to import").setInputFiles({
    name: "Favourites.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Title,Note,URL,Tags,Comment",
        "Heron bridge,,https://www.google.com/maps/place/x/data=!4m2!3m1!1s0x1:0x2,,",
        'Seal rock,,"https://www.google.com/maps/search/52.26,1.59",,',
      ].join("\n"),
    ),
  });
  await expect(page.getByText("and joins the lists in this file")).toBeVisible();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imported" })).toBeVisible();
  await page.getByRole("button", { name: "Add to list Favourites: Heron bridge" }).click();
  await expect(page.getByRole("list", { name: "Places without a position" })).toContainText(
    "Heron bridgeSaved",
  );
  await check(page);
  await show(page, "Places");
  for (const list of ["Favourites", "Want to go"]) {
    await page.getByLabel("Filter by list").click();
    await page.getByRole("option", { name: list }).click();
    await expect(placeRows(page).getByRole("heading")).toHaveText(["Heron bridge", "Seal rock"]);
  }
});

test("offers a first step when there is nothing yet", async ({ page }) => {
  await page.goto("/places?view=places");
  const details = page.getByRole("region", REGION);
  const items = placeRows(page).getByRole("listitem");
  await expect(items.first()).toBeVisible();
  for (let left = await items.count(); left > 0; left--) {
    await items.first().getByRole("button").click();
    await details.getByRole("button", { name: "Delete place" }).click();
    await expect(items).toHaveCount(left - 1);
  }
  await expect(page.getByRole("heading", { name: "No places yet" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Filters" })).toHaveCount(0);
  await check(page);
  await page.getByRole("button", { name: "Import places" }).click();
  await expect(page.getByLabel("File to import")).toBeVisible();
  // Without places there is nothing to choose from: a visit starts with its place.
  await show(page, "Map");
  await page.getByRole("button", { name: "New visit" }).filter({ visible: true }).first().click();
  const visit = page.getByRole("dialog", { name: "New visit" });
  await visit.getByRole("button", { name: "Add the place you visited" }).click();
  await expect(page.getByRole("dialog", { name: "New place" })).toBeVisible();
});

test("closes the details to return to the list", async ({ page }) => {
  await page.goto("/places?view=places");
  await placeRows(page).getByRole("button", { name: "Merewick library", exact: true }).click();
  await expect(page.getByRole("region", REGION)).toBeVisible();
  await closeDetails(page);
  await expect(page).not.toHaveURL(/place=/);
});

// "24 7 Fitness" was read as a position half-way through its name, and kept it.
test("takes no position from a name that begins with numbers", async ({ page }) => {
  await page.goto("/places");
  await page.getByRole("button", { name: "New place" }).first().click();
  const add = page.getByRole("dialog", { name: "New place" });
  const words = add.getByLabel("Search for a place or address");
  await words.pressSequentially("24 7 Fitness");
  await expect(add.getByRole("button", { name: "Save place" })).toHaveCount(0);
  await words.fill("52.2, 1.5");
  await expect(add.getByRole("button", { name: "Save place" })).toBeVisible();
  await words.pressSequentially(" Pier");
  await expect(add.getByRole("button", { name: "Save place" })).toHaveCount(0);
  await words.fill("24 7");
  await words.press("Enter");
  await expect(add.getByRole("button", { name: "Save place" })).toBeVisible();
});
