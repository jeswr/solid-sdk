// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

const lisbon = "A long weekend in Lisbon";
async function open(page: Page, name = lisbon) {
  await page.goto("/trips");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
}
const saved = (page: Page) =>
  expect(page.getByText("Saving to your pod…", { exact: true })).toBeHidden();
async function choose(page: Page, menu: string | RegExp, item: string) {
  await page.getByRole("button", { name: menu }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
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

  await choose(page, "Actions for Casa Azul", "Remove from trip");
  await expect(renamed).toHaveCount(0);
  await saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(renamed).toBeVisible();
  await saved(page);

  await page.getByRole("button", { name: "Actions for Casa Azul", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move to another trip" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Ghent by train", exact: true }).click();
  await expect(renamed).toHaveCount(0);
  await saved(page);
  await open(page, "Ghent by train");
  await expect(renamed).toBeVisible();
});

test("a trip is archived and deleted only after a clear question", async ({ page }) => {
  await open(page);
  await choose(page, "More actions for this trip", "Delete trip");
  const question = page.getByRole("alertdialog", { name: `Delete “${lisbon}”?` });
  await expect(question).toContainText("bookings you added to it");
  await question.getByRole("button", { name: "Keep trip", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: lisbon, exact: true })).toBeVisible();

  await choose(page, "More actions for this trip", "Archive");
  await page.getByRole("link", { name: "Archive", exact: true }).first().click();
  await page.getByRole("link", { name: lisbon, exact: true }).click();
  await choose(page, "More actions for this trip", "Delete trip");
  await question.getByRole("button", { name: "Delete trip", exact: true }).click();
  await expect(page).toHaveURL(/\/trips$/);
  await saved(page);
  await page.goto("/trips?view=archive");
  await expect(page.getByText("Nothing archived", { exact: true })).toBeVisible();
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
  await expect(page.getByRole("region", { name: "Wednesday 7 March" })).toContainText(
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
  await expect(check.getByLabel("Reservation at: time", { exact: true })).toHaveValue("19:30");
  await check.getByRole("button", { name: "Add booking", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copy confirmation TB9912" })).toBeVisible();
  await saved(page);
});
