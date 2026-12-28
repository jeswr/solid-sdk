// AUTHORED-BY Claude Opus 5.6
// A trip shared between two real accounts on the live server.

import { type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, PHONE, pageErrors, type SignedIn, settled, signedIn } from "./people";

/** No page in a journey may throw. Refusals are not failures here: a shared link starts with one. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
let bob: SignedIn;
test.beforeAll(async ({ browser }) => {
  [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
});
test.afterAll(async () => {
  await alice?.context.close();
  await bob?.context.close();
});

const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first().click();
/** A phone keeps Share in the trip's menu. */
const pressShare = (page: Page) =>
  PHONE ? choose(page, "More actions for this trip", "Share") : press(page, "Share");
async function choose(page: Page, menu: string, item: string) {
  await press(page, menu);
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
const booking = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
async function addFlight(page: Page, number: string, to: string, reference: string) {
  await choose(page, "Add bookings", "Enter the details");
  await page.getByLabel("Flight number", { exact: true }).fill(number);
  await page.getByLabel("To", { exact: true }).fill(to);
  await page.getByLabel("Departs: time", { exact: true }).fill("18:05");
  await page.getByLabel("Confirmation number", { exact: true }).fill(reference);
  await press(page, "Add booking");
  await expect(booking(page, `Flight to ${to}`)).toBeVisible();
}

/** What was agreed to is remembered, so a page that is loaded again opens without asking. */
async function openAgain(page: Page) {
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Island walk" })).toBeVisible();
  // Exactly: "1 booking on this trip is private." can rightly be there.
  await expect(page.getByText("This trip is private", { exact: true })).toHaveCount(0);
}

test("a trip shared to view opens with its bookings for that person until access is removed", async () => {
  const page = await alice.context.newPage();
  await page.goto("/trips");
  await press(page, "New trip");
  await page.getByLabel("Trip name", { exact: true }).fill("Island walk");
  await page.getByLabel("First day", { exact: true }).fill("2027-05-25");
  await page.getByLabel("Last day", { exact: true }).fill("2027-05-28");
  await press(page, "Create trip");
  await expect(page.getByRole("heading", { level: 1, name: "Island walk" })).toBeVisible();
  await addFlight(page, "EX 9", "Funchal", "WALK01");
  await settled(page);

  await pressShare(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("confirmation WALK01")).toBeVisible();
  const people = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await people.fill(bob.person.webId);
  await people.press("Enter");
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  // Not the message that says access was removed, which names them too.
  const row = dialog
    .getByRole("region", { name: "People with access" })
    .getByRole("listitem")
    .filter({ hasText: bob.person.name });
  await expect(row.getByRole("combobox")).toContainText("Viewer");
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Shared with 1 person", { exact: true })).toBeVisible();

  // Bob is asked once, for the trip and what is on it.
  const theirs = await bob.context.newPage();
  await theirs.goto(link);
  await expect(theirs.getByText("This trip is private", { exact: true })).toBeVisible();
  await press(theirs, "Open with your account");
  await expect(theirs.getByRole("heading", { level: 1, name: "Island walk" })).toBeVisible();
  await expect(
    theirs.getByText(/shared this trip\. You can view it, and not change it\./),
  ).toBeVisible();
  await expect(booking(theirs, "Flight to Funchal")).toContainText("WALK01");
  await expect(theirs.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);

  // The trip stays Alice's to edit. What she adds is shared when she says so.
  await addFlight(page, "EX 10", "Lisbon", "WALK02");
  await settled(page);
  await openAgain(theirs);
  await expect(booking(theirs, "Flight to Funchal")).toBeVisible();
  await expect(theirs.getByText(/^1 booking on this trip is private\./)).toBeVisible();
  await press(page, "Share 1 booking");
  await expect(page.getByText("isn't shared yet")).toHaveCount(0);
  await settled(page);
  await press(theirs, "Open with your account");
  await expect(booking(theirs, "Flight to Lisbon")).toContainText("WALK02");

  // A deleted booking that is put back opens for Bob again.
  await choose(page, "Actions for Flight to Lisbon", "Delete");
  await press(page, "Undo");
  await expect(page.getByText("'Flight to Lisbon' is back").first()).toBeVisible();
  await settled(page);
  await openAgain(theirs);
  await expect(booking(theirs, "Flight to Lisbon")).toContainText("WALK02");

  // Bob finds it again without the link.
  await theirs.goto("/trips");
  await theirs.getByRole("link", { name: "Island walk", exact: true }).click();
  await expect(booking(theirs, "Flight to Funchal")).toBeVisible();
  await expect(theirs.getByRole("button", { name: "Open with your account" })).toHaveCount(0);

  // Bob takes back his agreement in another tab, and is asked again; then he agrees again.
  const settings = await bob.context.newPage();
  await settings.goto("/settings/account");
  await settings.getByRole("button", { name: /^Ask again before opening Island walk at / }).click();
  await expect(settings.getByRole("button", { name: /Island walk/ })).toHaveCount(0);
  await settings.close();
  await theirs.reload();
  await expect(theirs.getByText("This trip is private", { exact: true })).toBeVisible();
  await press(theirs, "Open with your account");
  await expect(booking(theirs, "Flight to Funchal")).toBeVisible();

  await pressShare(page);
  await row.getByRole("combobox").click();
  await page.getByRole("option", { name: /Remove/ }).click();
  await expect(row).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await settled(page);
  await theirs.reload();
  await expect(theirs.getByText("You don't have access to this trip")).toBeVisible();
  await expect(theirs.getByText("WALK01")).toHaveCount(0);
  await theirs.close();
  await page.close();
});
