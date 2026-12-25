// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));
// Dates follow the reader's own format; the text checked below is the British one.
test.use({ locale: "en-GB" });

const lisbon = "A long weekend in Lisbon";
async function open(page: Page, name = lisbon, list = "/trips") {
  await page.goto(list);
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
const saved = (page: Page) =>
  expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
async function choose(page: Page, menu: string | RegExp, item: string) {
  await page.getByRole("button", { name: menu }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
/** The message about one change. Others, with an Undo of their own, may still be showing. */
const message = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });
const booking = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
/** The first day of the trip on screen, from its own calendar link rather than a fixed date. */
const checkIn = (page: Page) =>
  booking(page, "Casa da Aurora (fictional)").locator("time").first().getAttribute("datetime");

test("a trip is planned by hand, keeps its address and has no accessibility faults", async ({
  page,
}) => {
  await open(page);
  await expect(page).toHaveURL(/\/trips\?trip=/);
  await choose(page, "More actions for this trip", "Edit trip");
  await page.getByLabel("Trip name", { exact: true }).fill("Lisbon, all planned");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  const title = page.getByRole("heading", { level: 1, name: "Lisbon, all planned", exact: true });
  await expect(title).toBeVisible();

  await choose(page, "Add bookings", "Enter the details");
  await page.getByLabel("Flight number", { exact: true }).fill("EX 9");
  await page.getByLabel("From", { exact: true }).fill("Lisbon");
  await page.getByLabel("To", { exact: true }).fill("Funchal");
  await page.getByLabel("Departs: time", { exact: true }).fill("18:05");
  await expect(page.getByText("Lisbon time")).toBeVisible();
  await page.getByLabel("Confirmation number", { exact: true }).fill("DEMO321");
  await page.getByRole("button", { name: "Add booking", exact: true }).click();
  const flight = booking(page, "Flight to Funchal");
  await expect(flight.getByText("18:05", { exact: true })).toBeVisible();
  await expect(flight.getByRole("button", { name: "Copy confirmation DEMO321" })).toBeVisible();
  await expect(page.getByText(/UTC/)).toHaveCount(0);
  await saved(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The page's own address opens the same trip again.
  await page.reload();
  await expect(title).toBeVisible();
  await expect(booking(page, "Flight to Funchal")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Upcoming trips" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a booking is edited, moved, removed and put back", async ({ page }) => {
  await open(page);
  const stay = booking(page, "Casa da Aurora (fictional)");
  const day = (await checkIn(page))?.slice(0, 10);
  await choose(page, "Actions for Casa da Aurora (fictional)", "Edit");
  await expect(page.getByLabel("Check in: date", { exact: true })).toHaveValue(day as string);
  await page.getByLabel("Check in: time", { exact: true }).fill("16:30");
  await page.getByLabel("Name of the place", { exact: true }).fill("Casa Azul");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  const renamed = booking(page, "Casa Azul");
  await expect(renamed.getByText("16:30", { exact: true })).toBeVisible();
  await expect(stay).toHaveCount(0);
  await saved(page);

  await choose(page, "Actions for Casa Azul", "Delete");
  await expect(renamed).toHaveCount(0);
  const deleted = message(page, "Deleted 'Casa Azul'");
  await expect(deleted).toBeVisible();
  await saved(page);
  await deleted.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(renamed).toBeVisible();
  // Said only once it is in the pod again.
  await expect(message(page, "'Casa Azul' is back")).toBeVisible();
  await saved(page);

  await page.getByRole("button", { name: "Actions for Casa Azul", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move to another trip" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Ghent by train", exact: true }).click();
  await expect(renamed).toHaveCount(0);
  await saved(page);
  // That trip is over, so it is listed with the past ones.
  await open(page, "Ghent by train", "/trips?view=past");
  await expect(renamed).toBeVisible();
});

test("a trip is archived, deleted at once, and put back with its bookings", async ({ page }) => {
  await open(page);
  await choose(page, "More actions for this trip", "Archive");
  await page.getByRole("link", { name: "Archive", exact: true }).first().click();
  await page.getByRole("link", { name: lisbon, exact: true }).click();
  await choose(page, "More actions for this trip", "Delete");
  // Back to the list it was on, where it can be put back.
  await expect(page).toHaveURL(/\/trips\?view=archive$/);
  const deleted = message(page, `Deleted '${lisbon}'`);
  await expect(deleted).toBeVisible();
  await expect(page.getByText("Nothing archived", { exact: true })).toBeVisible();
  await saved(page);
  await deleted.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("link", { name: lisbon, exact: true })).toBeVisible();
  await expect(message(page, `'${lisbon}' is back`)).toBeVisible();
  await saved(page);

  // It is in the pod again, bookings and all.
  await open(page, lisbon, "/trips?view=archive");
  await expect(booking(page, "Casa da Aurora (fictional)")).toBeVisible();
  await expect(booking(page, "Flight to Lisbon")).toBeVisible();
  await choose(page, "More actions for this trip", "Delete");
  await saved(page);
  await page.goto("/trips?view=archive");
  await expect(page.getByText("Nothing archived", { exact: true })).toBeVisible();
});

test("a new trip starts from the one button for this width, and unsaved work is kept", async ({
  page,
}) => {
  await page.goto("/trips");
  await expect(page.getByRole("heading", { level: 1, name: "Upcoming trips" })).toBeVisible();
  const create = page.getByRole("button", { name: "New trip", exact: true });
  await expect(create).toHaveCount(1);
  await create.click();
  await expect(create).toHaveCount(0);
  await page.getByLabel("Destination", { exact: true }).fill("Porto");
  // Leaving the page asks first.
  const asked = page.waitForEvent("dialog");
  await page.evaluate(() => void setTimeout(() => window.location.reload()));
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();
  await expect(page.getByLabel("Destination", { exact: true })).toHaveValue("Porto");
  await page.getByLabel("First day", { exact: true }).fill("2035-05-01");
  await page.getByLabel("Last day", { exact: true }).fill("2035-05-04");
  await page.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trip to Porto" })).toBeVisible();
  await saved(page);
});

// The form learnt that something was typed a moment too late, and closed without asking.
test("Escape straight after a key press still asks", async ({ page }) => {
  await open(page);
  await choose(page, "Add bookings", "Enter the details");
  const form = page.getByRole("dialog", { name: "Add a booking", exact: true });
  await form.getByLabel("Flight number", { exact: true }).evaluate(async (input) => {
    const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    value?.set?.call(input, "EX 1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    // As soon as the page has drawn it, before it does anything else.
    await Promise.resolve();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await expect(page.getByRole("alertdialog", { name: "Discard this booking?" })).toBeVisible();
});

// Escape, a click outside and the close button used to throw away what was typed.
test("closing a form asks before it throws work away, and not otherwise", async ({ page }) => {
  await open(page);
  const forms = [
    ["More actions for this trip", "Edit trip", "Edit trip", "Trip name"],
    ["Actions for Casa da Aurora (fictional)", "Edit", "Edit booking", "Name of the place"],
    ["Add bookings", "Enter the details", "Add a booking", "Flight number"],
    ["Add bookings", "From an email or file", "Add from a confirmation", "Confirmation email"],
  ] as const;
  const question = page.getByRole("alertdialog", { name: /^Discard / });
  for (const [menu, item, title, name] of forms) {
    const form = page.getByRole("dialog", { name: title, exact: true });
    await choose(page, menu, item);
    await expect(form).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(form).toBeHidden();

    await choose(page, menu, item);
    await form.getByLabel(name, { exact: true }).fill("Something typed");
    await page.keyboard.press("Escape");
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Keep editing", exact: true }).click();
    await expect(form.getByLabel(name, { exact: true })).toHaveValue("Something typed");
    // Outside the form, once the question has faded: until then it still covers the page.
    await expect(question).toBeHidden();
    await page.mouse.click(4, 4);
    await expect(question).toBeVisible();
    await expect(question.getByRole("button", { name: "Keep editing", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(question).toBeHidden();
    await form.getByRole("button", { name: "Close", exact: true }).click();
    await question.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(form).toBeHidden();
  }
  await expect(booking(page, "Casa da Aurora (fictional)")).toBeVisible();
});

test("a trip's actions share one row", async ({ page }) => {
  await open(page);
  // On phones "Add to calendar" used to fall onto a second row.
  const tops = await Promise.all(
    ["Add bookings", "Add to calendar", "More actions for this trip"].map(async (name) =>
      Math.round((await page.getByRole("button", { name, exact: true }).boundingBox())?.y ?? -1),
    ),
  );
  expect(new Set(tops).size).toBe(1);
});

/** On a phone Share is in the menu, so that the actions keep to one line. */
async function share(page: Page) {
  const button = page.getByRole("button", { name: "Share", exact: true });
  if (await button.isVisible()) await button.click();
  else await choose(page, "More actions for this trip", "Share");
  return page.getByRole("dialog", { name: new RegExp(lisbon) });
}
test("a trip is shared to view, and a booking added later is shared with one press", async ({
  page,
}) => {
  // Adding someone looks for their account first.
  await page.context().route("https://anna.example/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      contentType: "text/turtle",
      body: '<#me> <http://xmlns.com/foaf/0.1/name> "Anna" .',
    }),
  );
  await open(page);
  const dialog = await share(page);
  const listed = dialog.getByRole("list", { name: "Bookings that are shared", exact: true });
  await expect(listed).toContainText("Casa da Aurora (fictional)");
  await expect(listed).toContainText("confirmation ");
  const people = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await people.fill("https://anna.example/profile#me");
  await people.press("Enter");
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    dialog.getByRole("listitem").filter({ hasText: "anna.example" }).getByRole("combobox"),
  ).toContainText("Viewer");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();

  await choose(page, "Add bookings", "Enter the details");
  await page.getByLabel("Flight number", { exact: true }).fill("EX 9");
  await page.getByLabel("To", { exact: true }).fill("Funchal");
  await page.getByRole("button", { name: "Add booking", exact: true }).click();
  const notice = page.getByRole("region", { name: "Sharing", exact: true });
  await expect(notice).toContainText("1 booking isn't shared yet: Flight to Funchal.");
  await saved(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await notice.getByRole("button", { name: "Share 1 booking", exact: true }).click();
  await expect(notice.getByText("isn't shared yet")).toHaveCount(0);

  // It can still be edited, deleted and put back.
  await choose(page, "Actions for Flight to Funchal", "Delete");
  await saved(page);
  await message(page, "Deleted 'Flight to Funchal'")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(message(page, "'Flight to Funchal' is back")).toBeVisible();
  await expect(notice.getByText("isn't shared yet")).toHaveCount(0);
});

test("a link to a trip at an address that isn't public is never followed", async ({ page }) => {
  await page.goto(`/trips?${new URLSearchParams({ trip: "http://10.0.0.1/trips/a.ttl" })}`);
  await expect(page.getByText("This link can't be opened", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("link", { name: "See your trips", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Upcoming trips" })).toBeVisible();
});

const markup = JSON.stringify([
  {
    "@context": "http://schema.org",
    "@type": "FlightReservation",
    reservationNumber: "QW3RTY",
    reservationFor: {
      "@type": "Flight",
      flightNumber: "117",
      airline: { "@type": "Airline", name: "Example Air", iataCode: "EX" },
      departureAirport: { "@type": "Airport", name: "London Heathrow", iataCode: "LHR" },
      arrivalAirport: { "@type": "Airport", name: "New York JFK", iataCode: "JFK" },
      departureTime: "2035-03-05T08:25:00+00:00",
      arrivalTime: "2035-03-05T11:20:00-05:00",
    },
  },
  {
    "@context": "http://schema.org",
    "@type": "LodgingReservation",
    reservationNumber: "HH881",
    checkinTime: "2035-03-05T15:00:00-05:00",
    checkoutTime: "2035-03-09T11:00:00-04:00",
    reservationFor: { "@type": "Hotel", name: "Hudson Example Hotel" },
  },
]);

test("a return flight pasted as plain words gives both flights to check", async ({ page }) => {
  await page.goto("/trips");
  await choose(page, "Add bookings", "From an email or file");
  await page.getByLabel("Confirmation email", { exact: true }).fill(`Your return flights to Lisbon
Booking reference: EX4Q8R
Outbound: Friday 8 October 2027
Flight EX204 London Heathrow (LHR) to Lisbon (LIS)
Departs 09:30 Arrives 12:15
Return: Sunday 10 October 2027
Flight EX205 Lisbon (LIS) to London Heathrow (LHR)
Departs 13:00 Arrives 15:45`);
  await page.getByRole("button", { name: "Find bookings", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Check your bookings" });
  await expect(review).toContainText(
    "Found 2 bookings in the words of your confirmation, so some of it may be wrong.",
  );
  await expect(review.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await review.getByRole("button", { name: "Add 2 bookings", exact: true }).click();
  await saved(page);
  await expect(page.getByRole("region", { name: /^Friday,? 8 October$/ })).toContainText("EX204");
  const back = page.getByRole("region", { name: /^Sunday,? 10 October$/ });
  await expect(back).toContainText("EX205");
  await expect(back).toContainText("EX4Q8R");
});

test("a pasted confirmation becomes a trip without its HTML ever being shown", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("tracker.example")) outside.push(request.url());
  });
  await page.goto("/trips");
  await choose(page, "Add bookings", "From an email or file");
  await page
    .getByLabel("Confirmation email", { exact: true })
    .fill(
      `<html><body><img src="https://tracker.example/open.png" onerror="document.title='changed'"><script type="application/ld+json">${markup}</script></body></html>`,
    );
  await page.getByRole("button", { name: "Find bookings", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Check your bookings" });
  await expect(review).toContainText("Found 2 bookings");
  await expect(review.getByRole("checkbox", { name: "Hudson Example Hotel" })).toBeChecked();
  await review.getByRole("button", { name: "Add 2 bookings", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trip to New York" })).toBeVisible();
  await saved(page);
  // Once saved, the page's address is the trip's own.
  await expect(page).not.toHaveURL(/pending/);
  expect(outside).toEqual([]);

  // Every day is listed, and imports say they aren't verified until the person has checked them.
  await expect(page.getByRole("region", { name: /^Wednesday,? 7 March$/ })).toContainText(
    "Staying at Hudson Example Hotel",
  );
  const flight = booking(page, "Flight to New York");
  await flight.getByRole("button", { name: "Not verified", exact: true }).click();
  await page.getByRole("button", { name: "I've checked it", exact: true }).click();
  await expect(flight.getByRole("button", { name: "Not verified", exact: true })).toHaveCount(0);
  await saved(page);
});

test("plain words and calendar files are read into bookings to check", async ({ page }) => {
  await open(page);
  await choose(page, "Add bookings", "From an email or file");
  await page.getByLabel("Confirmation file").setInputFiles({
    name: "ticket.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7"),
  });
  await expect(page.getByRole("alert").filter({ hasText: "can't read this" })).toBeVisible();
  const day = "20350306";
  await page.getByLabel("Confirmation file").setInputFiles({
    name: "concert.ics",
    mimeType: "text/calendar",
    buffer: Buffer.from(
      `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Example//EN\r\nBEGIN:VEVENT\r\nUID:1@example.com\r\nDTSTAMP:20350101T000000Z\r\nDTSTART:${day}T190000Z\r\nDTEND:${day}T210000Z\r\nSUMMARY:Example concert\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`,
    ),
  });
  await expect(page.getByRole("dialog", { name: "Check your bookings" })).toContainText(
    "Example concert",
  );
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page
    .getByLabel("Confirmation email", { exact: true })
    .fill(
      "Your table at Example Table is booked for Tuesday 6 March 2035 at 7.30pm.\nBooking reference: TB9912",
    );
  await page.getByRole("button", { name: "Find bookings", exact: true }).click();
  const check = page.getByRole("dialog", { name: "Check your booking", exact: true });
  await expect(check.getByLabel("Confirmation number", { exact: true })).toHaveValue("TB9912");
  // A reference such as TB9912 used to be taken for a flight number, and the table for a flight.
  await expect(check.getByRole("radio", { name: "Restaurant", exact: true })).toBeChecked();
  await expect(check.getByLabel("Reservation at: time", { exact: true })).toHaveValue("19:30");
  await check.getByRole("button", { name: "Add booking", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copy confirmation TB9912" })).toBeVisible();
  await saved(page);
});
