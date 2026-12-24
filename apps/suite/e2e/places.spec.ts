// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const TILE = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="beige"/></svg>`;
const REGION = { name: "Place details" };
/** Every request that left for a third party, in order. Nothing here reaches the real services. */
let outside: string[] = [];
test.beforeEach(async ({ page }) => {
  outside = [];
  await seedDemoSession(page);
  await page.route(/openstreetmap\.org/, (route) => {
    const url = route.request().url();
    outside.push(url);
    if (url.startsWith("https://tile.")) {
      return route.fulfill({ contentType: "image/svg+xml", body: TILE });
    }
    return route.fulfill({
      json: [
        {
          lat: "51.0480",
          lon: "3.7270",
          name: "Fictional tearoom",
          category: "amenity",
          type: "cafe",
          address: { road: "Voldersstraat", house_number: "1", city: "Gent", country: "België" },
          display_name: "Fictional tearoom, 1, Voldersstraat, Gent, België",
        },
      ],
    });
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
  const box = page.getByRole("searchbox", { name: "Search places" });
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

test("looks up an address once, and only when asked", async ({ page }) => {
  await page.goto("/places");
  await page.getByRole("button", { name: "New place" }).first().click();
  const add = page.getByRole("dialog", { name: "New place" });
  await add.getByLabel("Name", { exact: true }).pressSequentially("Tearoom, Gent");
  await expect(add.getByText(/^Sends “Tearoom, Gent” to OpenStreetMap/)).toBeVisible();
  expect(outside).toEqual([]);
  await add.getByRole("button", { name: "Look up address" }).click();
  await expect(add.getByLabel("Address")).toHaveValue(/Voldersstraat/);
  expect(outside).toHaveLength(1);
  const asked = new URL(outside[0] as string);
  expect(asked.host).toBe("nominatim.openstreetmap.org");
  expect(asked.searchParams.get("q")).toBe("Tearoom, Gent");
  await expect(add.getByLabel("Category")).toContainText("Food");
  await check(page);
  // Correct the position on the map: the middle, then with a click.
  await add.getByRole("button", { name: "Pick on the map" }).click();
  const map = add.getByRole("application", { name: "Pick a position" });
  await map.focus();
  await page.keyboard.press("ArrowRight");
  await add.getByRole("button", { name: "Use the middle of the map" }).click();
  await expect(add.getByText("51.048, 3.727", { exact: true })).toHaveCount(0);
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(
    page.getByRole("region", REGION).getByRole("heading", { name: "Tearoom, Gent" }),
  ).toBeVisible();
  expect(outside).toHaveLength(1);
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
  await placeRows(page).getByRole("button", { name: "Fern & Finch café" }).click();
  const details = page.getByRole("region", REGION);
  await details.getByRole("button", { name: "Delete place" }).click();
  await expect(page.getByText(/visits? (was|were) deleted with it/)).toBeVisible();
  await expect(details).toHaveCount(0);
  await expect(names).toHaveCount(all - 1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(names).toHaveCount(all);
  // Its visits are back too.
  await placeRows(page).getByRole("button", { name: "Fern & Finch café" }).click();
  await expect(details.getByRole("heading", { name: /^\d+ visits?$/ })).toBeVisible();
  await details.getByRole("button", { name: "Delete place" }).click();
  await expect(names).toHaveCount(all - 1);
  await expect(page.getByRole("main")).toBeFocused();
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
  await choose("Timeline.json", "application/json", timeline);
  await page.getByRole("button", { name: "Open the timeline" }).click();
  await expect(page).toHaveURL(/day=2026-11-10/);
  await expect(
    events(page).getByRole("button", { name: "Merewick observatory", exact: true }),
  ).toHaveCount(1);
  await show(page, "Places");
  for (const name of ["Merewick observatory", "Heath bothy"])
    await expect(placeRows(page).getByRole("button", { name })).toHaveCount(1);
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

test("takes the name and position from a link pasted as the name", async ({ page }) => {
  await page.goto("/places");
  await page.getByRole("button", { name: "New place" }).first().click();
  const add = page.getByRole("dialog", { name: "New place" });
  const name = add.getByLabel("Name", { exact: true });
  const pasteLink = (link: string) =>
    name.evaluate((field, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text", text);
      field.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    }, link);
  await pasteLink("https://maps.app.goo.gl/abc123");
  await expect(add.getByRole("alert")).toContainText("Short links");
  await pasteLink("https://www.google.com/maps/place/Heron+bridge/@51.0543,3.7205,17z");
  await expect(name).toHaveValue("Heron bridge");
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
  await expect(add.getByLabel("Name", { exact: true })).toHaveValue("Heron bridge");
  await add.getByRole("button", { name: "Cancel" }).click();
  await expect(add).toHaveCount(0);
  await expect(visit.getByLabel("Notes")).toHaveValue("Scones");
  await visit.getByRole("button", { name: "It’s a new place" }).click();
  await paste(add, "52.1, 1.5");
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  await expect(visit.getByText("Heron bridge")).toBeVisible();
  await expect(visit.getByLabel("Arrival time")).toHaveValue("00:00");
  await visit.getByRole("button", { name: "Save visit" }).click();
  const row = events(page).getByRole("listitem").filter({ hasText: "Heron bridge" });
  await expect(row).toContainText("Scones");
});

test("tags places in their notes, and lists those with a tag or not visited yet", async ({
  page,
}) => {
  await page.goto("/places?view=places");
  await placeRows(page).getByRole("button", { name: "Merewick library", exact: true }).click();
  const details = page.getByRole("region", REGION);
  await details.getByRole("button", { name: "Edit place" }).click();
  const edit = page.getByRole("region", { name: "Edit place" });
  await edit.getByLabel("Notes").fill("Quiet corner #Reading");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await details.getByRole("button", { name: "Show places tagged #Reading" }).click();
  const names = placeRows(page).getByRole("heading");
  await expect(names).toHaveText(["Merewick library"]);
  await expect(details).toHaveCount(0);
  await page.getByLabel("Filter by visits").click();
  await page.getByRole("option", { name: "Not visited yet" }).click();
  const been = await names.count();
  await page.getByLabel("Filter by tag").click();
  await page.getByRole("option", { name: "All tags" }).click();
  await expect(page.getByText("Not visited", { exact: true })).toHaveCount(await names.count());
  expect(been).toBeLessThanOrEqual(1);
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
  await expect(add.getByLabel("Notes")).toHaveValue("At dusk\n#want-to-go");
  await add.getByRole("button", { name: "Look up address" }).click();
  await add.getByRole("button", { name: "Save place" }).click();
  await expect(add).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Places without a position" })).toContainText(
    "Heron bridgeYou have a place with this name",
  );
  await show(page, "Places");
  await page.getByLabel("Filter by tag").click();
  await page.getByRole("option", { name: "#want-to-go" }).click();
  await expect(placeRows(page).getByRole("heading")).toHaveText(["Heron bridge", "Seal rock"]);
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
