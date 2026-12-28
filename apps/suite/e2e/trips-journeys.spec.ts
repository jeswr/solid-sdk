// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// What people do most before and during a trip, each from start to finish.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));
test.use({ locale: "en-GB", timezoneId: "Europe/London" });

/** The third of six days. */
const NOW = new Date("2027-03-05T09:30:00Z");
const saved = (page: Page) =>
  expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
const booking = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const press = (within: Page | Locator, name: string) =>
  within.getByRole("button", { name, exact: true }).click();
async function choose(page: Page, menu: string, item: string) {
  await press(page, menu);
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
async function newTrip(page: Page, destination: string, first: string, last: string) {
  await page.goto("/trips");
  await press(page, "New trip");
  await page.getByLabel("Destination", { exact: true }).fill(destination);
  await page.getByLabel("First day", { exact: true }).fill(first);
  await page.getByLabel("Last day", { exact: true }).fill(last);
  // Pressed twice, as people do.
  await page.getByRole("button", { name: "Create trip", exact: true }).dblclick();
  await expect(
    page.getByRole("heading", { level: 1, name: `Trip to ${destination}`, exact: true }),
  ).toBeVisible();
}
const form = (page: Page) => page.getByRole("dialog", { name: "Add a booking", exact: true });
async function fill(page: Page, kind: string, fields: Record<string, string>) {
  await form(page).getByRole("radio", { name: kind, exact: true }).check();
  for (const [name, value] of Object.entries(fields))
    await form(page)
      .locator("input:not([type=radio])")
      .and(page.getByLabel(name, { exact: true }))
      .fill(value);
}
/** A trip to New York that is under way at `NOW`, with five bookings added in one go. */
async function newYork(page: Page) {
  await newTrip(page, "New York", "2027-03-03", "2027-03-08");
  await choose(page, "Add bookings", "Enter the details");
  const next = async (name: string) => {
    await press(form(page), "Save and add another");
    await expect(form(page).getByRole("status")).toContainText(`Added ${name}.`);
  };
  await fill(page, "Flight", {
    "Flight number": "EX117",
    From: "LHR",
    To: "JFK",
    "Departs: time": "08:25",
    "Arrives: time": "11:20",
    "Confirmation number": "QW3RTY",
  });
  await next("Flight to New York");
  await fill(page, "Place to stay", {
    "Name of the place": "Hudson Example Hotel",
    Address: "10 Example Avenue, New York",
    "Confirmation number": "HH881",
  });
  await next("Hudson Example Hotel");
  await fill(page, "Train", {
    From: "New York Penn",
    To: "Philadelphia",
    "Departs: date": "2027-03-05",
    "Departs: time": "09:05",
    "Arrives: time": "10:30",
    "Confirmation number": "TR5500",
  });
  await next("Train to Philadelphia");
  // The next one starts on the day of the last.
  await fill(page, "Restaurant", { Restaurant: "Example Table", "Reservation at: time": "19:30" });
  await next("Example Table");
  await fill(page, "Activity", {
    Activity: "Example Museum",
    "Starts: date": "2027-03-06",
    "Starts: time": "11:00",
  });
  await press(form(page), "Add booking");
  await expect(form(page)).toBeHidden();
  await saved(page);
}

test("a flight, a room, a train, a table and an activity are added without closing the form", async ({
  page,
}) => {
  await newYork(page);
  const flight = booking(page, "Flight to New York");
  // Each end on its own clock, and the hours between them really flown.
  await expect(flight.getByText("08:25", { exact: true })).toBeVisible();
  await expect(flight).toContainText("Arrives 11:20 · 7 h 55 min · local times");
  await expect(booking(page, "Hudson Example Hotel")).toContainText("5 nights");
  await expect(page.getByRole("region", { name: /5 March/ }).getByRole("article")).toHaveCount(2);
  await page.goto("/trips");
  // Two presses on "Create trip" made one trip.
  await expect(page.getByRole("link", { name: "Trip to New York", exact: true })).toHaveCount(1);
  await expect(page.getByText("5 bookings", { exact: true })).toBeVisible();
});

test("the buttons of a booking form stay in reach and never cover the field in use", async ({
  page,
}) => {
  await newTrip(page, "Porto", "2035-05-01", "2035-05-04");
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 600 });
  await choose(page, "Add bookings", "Enter the details");
  const add = form(page).getByRole("button", { name: "Add booking", exact: true });
  await expect(add).toBeInViewport();
  await fill(page, "Flight", { "Departs: time": "08:25", "Arrives: time": "11:20" });
  const last = form(page).getByLabel("Confirmation number", { exact: true });
  await form(page)
    .getByRole("button", { name: /^Change/ })
    .last()
    .focus();
  await page.keyboard.press("Tab");
  await expect(last).toBeFocused();
  const [field, buttons] = [await last.boundingBox(), await add.boundingBox()];
  expect((field?.y ?? 0) + (field?.height ?? 0)).toBeLessThanOrEqual(buttons?.y ?? 0);
});

test("on the way, the trip opens at today with its references, and earlier days a press away", async ({
  page,
}) => {
  await page.clock.setFixedTime(NOW);
  await newYork(page);
  // One tap from the list of trips.
  await page.goto("/trips");
  await expect(page.getByText("Day 3 of 6", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Trip to New York", exact: true }).click();
  const today = page.getByRole("region", { name: /5 March/ });
  await expect(today.getByText("Today", { exact: true })).toBeVisible();
  await expect(today.getByRole("heading", { level: 2 })).toBeInViewport();
  await expect(booking(page, "Train to Philadelphia")).toContainText("Next");
  await expect(booking(page, "Train to Philadelphia")).toBeInViewport();
  await expect(booking(page, "Flight to New York")).toBeHidden();
  // The way back to the hotel tonight, which was booked for an earlier day.
  await expect(today.getByText("Staying at Hudson Example Hotel")).toBeVisible();
  await expect(today.getByRole("link", { name: /10 Example Avenue/ })).toHaveAttribute(
    "href",
    /^https:\/\/www\.openstreetmap\.org\/search/,
  );
  // The second tap copies it.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await press(today, "Copy confirmation HH881");
  await expect(page.getByText("Copied HH881", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("HH881");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const earlier = page.getByRole("button", { name: "2 earlier days", exact: true });
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
  await earlier.click();
  await expect(booking(page, "Flight to New York")).toBeVisible();
  await earlier.click();
  // Paper has room for the whole trip, and no use for buttons.
  await page.emulateMedia({ media: "print" });
  await expect(booking(page, "Flight to New York")).toBeVisible();
  await expect(booking(page, "Flight to New York")).toContainText("QW3RTY");
  await expect(earlier).toBeHidden();
  await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeHidden();
});

test("a packing list is typed, pasted, ticked and put right, and stays with the trip", async ({
  page,
}) => {
  await newTrip(page, "Porto", "2035-05-01", "2035-05-04");
  await choose(page, "More actions for this trip", "Edit trip");
  await page.getByLabel("Notes", { exact: true }).fill("Bring cash");
  await press(page, "Save changes");
  await page.getByText("Packing list", { exact: true }).click();
  const input = page.getByLabel("Add to the packing list", { exact: true });
  await input.fill("Passport");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "- Socks\n- Raincoat\n- Charger");
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  const item = (name: string) => page.getByRole("checkbox", { name, exact: true });
  await item("Raincoat").click();
  await expect(page.getByText("1 of 4 packed", { exact: true })).toBeVisible();
  await press(page, "Remove Socks");
  await expect(item("Socks")).toHaveCount(0);
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Removed 'Socks'" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(item("Socks")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await saved(page);

  await page.reload();
  await page.getByText("Packing list", { exact: true }).click();
  await expect(item("Raincoat")).toBeChecked();
  await expect(item("Passport")).not.toBeChecked();
  await expect(page.getByText("Bring cash", { exact: true })).toBeVisible();
  // Editing the notes keeps the list, and doesn't show how it is stored.
  await choose(page, "More actions for this trip", "Edit trip");
  await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("Bring cash");
  await page.getByLabel("Notes", { exact: true }).fill("Bring a card");
  await press(page, "Save changes");
  await expect(page.getByText("Bring a card", { exact: true })).toBeVisible();
  await expect(item("Raincoat")).toBeChecked();
});

test("the trip is put on a map only when asked, one place at a time", async ({ page }) => {
  const asked: string[] = [];
  const known: Record<string, [number, number]> = {
    "London Heathrow Airport": [51.47, -0.45],
    "New York JFK Airport": [40.64, -73.78],
    "10 Example Avenue, New York": [40.75, -73.99],
    "New York Penn": [40.7506, -73.9935],
  };
  await page.route("https://*.openstreetmap.org/**", async (route) => {
    const query = new URL(route.request().url()).searchParams.get("q") ?? route.request().url();
    asked.push(query);
    const at = known[query];
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: at ? [{ lat: `${at[0]}`, lon: `${at[1]}`, name: query, display_name: query }] : [],
    });
  });
  await newYork(page);
  await choose(page, "More actions for this trip", "Show on a map");
  const map = page.getByRole("dialog", { name: "Map of Trip to New York", exact: true });
  await expect(map).toContainText("sent to OpenStreetMap");
  await expect(map.getByText("2 bookings have no address, so they aren't here.")).toBeVisible();
  expect(asked).toEqual([]);
  await press(map, "Find 5 places");
  await expect(map.getByRole("listitem").filter({ hasText: "Philadelphia" })).toContainText(
    "Not found on the map",
    { timeout: 15_000 },
  );
  await expect(map.getByText("4 places on the map", { exact: true })).toBeVisible();
  expect(asked).toEqual([...Object.keys(known), "Philadelphia"]);
  await map
    .getByRole("button", { name: /^Hudson Example Hotel/ })
    .first()
    .click();
  await expect(
    map.getByRole("application").getByRole("button", { name: "Hudson Example Hotel", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(map).toBeHidden();
  // Known already, so opening it again asks for nothing.
  await choose(page, "More actions for this trip", "Show on a map");
  await press(map, "Find 5 places");
  await expect(map.getByText("4 places on the map", { exact: true })).toBeVisible();
  expect(asked).toHaveLength(5);
});

test("a trip goes to the calendar with its bookings, and can be taken out again", async ({
  page,
}) => {
  await page.goto("/trips");
  await page.getByRole("link", { name: "A long weekend in Lisbon", exact: true }).click();
  await press(page, "Add to calendar");
  const calendar = page.getByRole("dialog", { name: "Add to calendar", exact: true });
  const choice = calendar.getByRole("button", { name: /^Add 4 events$/ });
  const open = calendar.getByRole("link", { name: "Open in Calendar", exact: true });
  await expect(choice.or(open)).toBeVisible();
  if (await choice.isVisible()) await choice.click();
  await expect(open).toBeVisible();
  await press(calendar, "Undo");
  await expect(calendar.getByRole("status")).toContainText(/removed/i);
});

test("a trip that is over is found under Past trips, and a wrong date is explained", async ({
  page,
}) => {
  await page.goto("/trips");
  await press(page, "New trip");
  await page.getByLabel("Destination", { exact: true }).fill("Bergen");
  await press(page, "Create trip");
  await expect(page.getByRole("alert").filter({ hasText: "Choose the dates" })).toBeVisible();
  await page.getByLabel("First day", { exact: true }).fill("2024-06-10");
  await page.getByLabel("Last day", { exact: true }).fill("2024-06-01");
  await press(page, "Create trip");
  await expect(page.getByRole("alert").filter({ hasText: "on or after the first" })).toBeVisible();
  await page.getByLabel("Last day", { exact: true }).fill("2024-06-12");
  await press(page, "Create trip");
  await expect(page.getByRole("heading", { level: 1, name: "Trip to Bergen" })).toBeVisible();
  await page.getByRole("link", { name: "Past trips", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Past trips" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Trip to Bergen", exact: true })).toBeVisible();
});

test("without a connection and with offline storage off, trips can only be read", async ({
  page,
  context,
}) => {
  await page.goto("/settings/offline");
  const copies = page.getByRole("checkbox", { name: "Keep my recent items available offline" });
  await copies.uncheck();
  await expect(copies).not.toBeChecked();
  await page.goto("/trips");
  await page.getByRole("link", { name: "A long weekend in Lisbon", exact: true }).click();
  await expect(booking(page, "Flight to Lisbon")).toBeVisible();
  await saved(page);
  await context.setOffline(true);
  await expect(page.getByText(/^You're offline\. You can read your trips/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeDisabled();
  await press(page, "Actions for Flight to Lisbon");
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Copy confirmation / }).first()).toBeEnabled();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeEnabled();
});

test("a booking keeps its cost and notes, and the trip says what it costs so far", async ({
  page,
}) => {
  await newTrip(page, "Porto", "2035-05-01", "2035-05-04");
  await choose(page, "Add bookings", "Enter the details");
  const more = () => form(page).getByText("Cost, notes and more", { exact: true }).click();
  const cost = form(page).getByLabel("Cost", { exact: true });
  await fill(page, "Place to stay", {
    "Name of the place": "Casa Example",
    Address: "1 Rua Example",
  });
  await more();
  await cost.fill("1,234");
  await form(page).getByLabel("Notes", { exact: true }).fill("Ring twice\nhttps://example.org/map");
  await press(form(page), "Save and add another");
  // Nobody has to guess whether that was a thousand.
  await expect(form(page).getByRole("alert")).toContainText("Is this 1234 or 1.23?");
  await expect(cost).toBeFocused();
  await cost.fill("240.50");
  await press(form(page), "Save and add another");
  await expect(form(page).getByRole("status")).toContainText("Added Casa Example.");
  await fill(page, "Restaurant", { Restaurant: "Example Table", "Reservation at: time": "19:30" });
  await more();
  await cost.fill("60");
  await press(form(page), "Add booking");
  await expect(form(page)).toBeHidden();
  const stay = booking(page, "Casa Example").first();
  await expect(stay).toContainText("£240.50");
  await expect(stay.getByRole("link", { name: "https://example.org/map" })).toBeVisible();
  await expect(page.getByText("Cost so far £300.50", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await saved(page);
  await page.reload();
  await expect(page.getByText("Cost so far £300.50", { exact: true })).toBeVisible();
  await press(stay, "Actions for Casa Example");
  await page.getByRole("menuitem", { name: "Directions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Google Maps", exact: true })).toHaveAttribute(
    "href",
    "https://www.google.com/maps/dir/?api=1&destination=1%20Rua%20Example",
  );
});

test("something without a date waits on the trip until it gets one", async ({ page }) => {
  await newTrip(page, "Porto", "2035-05-01", "2035-05-04");
  await choose(page, "Add bookings", "Something without a date");
  await expect(form(page).getByLabel("No date yet", { exact: true })).toBeChecked();
  await fill(page, "Activity", { Activity: "Tile museum" });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await press(form(page), "Add booking");
  const waiting = page.getByRole("region", { name: "No date yet", exact: true });
  await expect(waiting.getByRole("article", { name: "Tile museum" })).toBeVisible();
  await press(waiting, "Add something without a date");
  await fill(page, "Restaurant", { Restaurant: "Example Table" });
  await press(form(page), "Add booking");
  await expect(waiting.getByRole("article")).toHaveCount(2);
  await saved(page);
  await page.reload();
  await expect(waiting.getByRole("article")).toHaveCount(2);
  await press(waiting, "Actions for Tile museum");
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit booking", exact: true });
  await edit.getByLabel("No date yet", { exact: true }).uncheck();
  await edit.getByLabel("Starts: date", { exact: true }).fill("2035-05-02");
  await press(edit, "Save changes");
  await expect(
    page.getByRole("region", { name: /2 May/ }).getByRole("article", { name: "Tile museum" }),
  ).toBeVisible();
  await expect(waiting.getByRole("article")).toHaveCount(1);
});

test("a trip is copied for other days with its packing list, and deleted without a wrong turn", async ({
  page,
}) => {
  await newTrip(page, "Porto", "2035-05-01", "2035-05-04");
  await page.getByText("Packing list", { exact: true }).click();
  await page.getByLabel("Add to the packing list").fill("Passport");
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "Passport" }).check();
  await choose(page, "More actions for this trip", "Copy to a new trip");
  const copy = page.getByRole("dialog", { name: "Copy trip", exact: true });
  await copy.getByLabel("Trip name", { exact: true }).fill("Porto again");
  await press(copy, "Create trip");
  await expect(copy.getByLabel("First day", { exact: true })).toBeFocused();
  await copy.getByLabel("First day", { exact: true }).fill("2036-05-01");
  await press(copy, "Create trip");
  await expect(page.getByRole("heading", { level: 1, name: "Porto again" })).toBeVisible();
  await page.getByText("Packing list", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Passport" })).not.toBeChecked();
  await saved(page);
  // For a moment the page of a deleted trip said that it wasn't there.
  await page.evaluate(() => {
    const seen = window as unknown as { missing?: boolean };
    new MutationObserver(() => {
      if (document.body.textContent?.includes("Trip not found")) seen.missing = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await choose(page, "More actions for this trip", "Delete");
  await expect(page.getByRole("heading", { level: 1, name: "Upcoming trips" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Porto again", exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { missing?: boolean }).missing),
  ).toBeUndefined();
  await press(page, "Undo");
  await page.getByRole("link", { name: "Porto again", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Porto again" })).toBeVisible();
});

// Search knew no codes and no booking without a name, so neither found anything.
test("a booking is found by the reference on its ticket", async ({ page }) => {
  await newYork(page);
  await page.goto("/search?q=QW3RTY");
  await page.getByRole("link", { name: /Flight to New York/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trip to New York" })).toBeVisible();
  await expect(booking(page, "Flight to New York")).toBeVisible();
});
