// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Trips at the airport: the pod can't be reached, and the bookings are needed all the same.

import { type Page, test } from "@playwright/test";
import { BROWSER_ARGS, LIVE_BROWSER } from "./origins";
import { expect, pageErrors, type SignedIn, setConnected, settled, signedIn } from "./people";

// Only Chromium knows these: the others keep what the configuration says.
if (LIVE_BROWSER === "chromium")
  test.use({
    launchOptions: {
      ...(process.env.SUITE_E2E_CHROMIUM && { executablePath: process.env.SUITE_E2E_CHROMIUM }),
      // The browser takes an offline worker only from a certificate it trusts, whatever a page may
      // ignore, and the test server signs its own.
      args: [...BROWSER_ARGS, "--ignore-certificate-errors"],
    },
  });
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let ana: SignedIn;
test.beforeAll(async ({ browser }) => {
  ana = await signedIn(browser, "Ana");
});
test.afterAll(() => ana?.close());

const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first().click();

test("a trip reopens with no connection and sends the new booking on reconnect", async () => {
  const page = await ana.context.newPage();
  await page.goto("/trips");
  await press(page, "New trip");
  await page.getByLabel("Trip name", { exact: true }).fill("Island walk");
  await page.getByLabel("First day", { exact: true }).fill("2035-05-25");
  await page.getByLabel("Last day", { exact: true }).fill("2035-05-28");
  await press(page, "Create trip");
  await press(page, "Add bookings");
  await page.getByRole("menuitem", { name: "Enter the details", exact: true }).click();
  await page.getByLabel("Flight number", { exact: true }).fill("EX 9");
  await page.getByLabel("To", { exact: true }).fill("Funchal");
  await page.getByLabel("Confirmation number", { exact: true }).fill("WALK01");
  await press(page, "Add booking");
  const flight = page.getByRole("article", { name: "Flight to Funchal", exact: true });
  await expect(flight).toContainText("WALK01");
  await settled(page);
  // Opened once more while connected, so that the page itself is on this device too.
  await page.reload();
  await expect(flight).toContainText("WALK01");
  // In WebKit the worker has no part in this (see `setConnected`), and once it was never ready.
  if (LIVE_BROWSER !== "webkit")
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await settled(page);

  await setConnected(page, false);
  await page.reload();
  await expect(
    page.getByText(/^We couldn't reach your pod, so these are your trips/),
  ).toBeVisible();
  await expect(flight).toContainText("WALK01");
  await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeEnabled();
  await press(page, "Add bookings");
  await page.getByRole("menuitem", { name: "Enter the details", exact: true }).click();
  await page.getByLabel("Flight number", { exact: true }).fill("EX 10");
  await page.getByLabel("To", { exact: true }).fill("Porto");
  await page.getByLabel("Confirmation number", { exact: true }).fill("WALK02");
  await press(page, "Add booking");
  const onward = page.getByRole("article", { name: "Flight to Porto", exact: true });
  await expect(onward).toContainText("WALK02");
  await expect(page.getByText(/Your changes are on this device/)).toBeVisible();
  await page.reload();
  await expect(onward).toContainText("WALK02");

  await setConnected(page, true);
  await expect(page.getByText(/^We couldn't reach your pod/)).toHaveCount(0);
  await expect(flight).toContainText("WALK01");
  await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeEnabled();
  await expect(onward).toContainText("WALK02");
  await settled(page);
  await page.reload();
  await expect(onward).toContainText("WALK02");
  await expect(flight).toContainText("WALK01");

  // When the person declined offline storage, an open trip is still readable but cannot take edits.
  const tripUrl = page.url();
  await page.goto("/settings/offline");
  const copies = page.getByRole("checkbox", { name: "Keep my recent items available offline" });
  await copies.uncheck();
  await expect(copies).not.toBeChecked();
  await settled(page);
  await page.goto(tripUrl);
  await expect(flight).toContainText("WALK01");
  await ana.context.setOffline(true);
  try {
    await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeDisabled();
    await expect(onward).toContainText("WALK02");
  } finally {
    await ana.context.setOffline(false);
  }
  await expect(page.getByRole("button", { name: "Add bookings", exact: true })).toBeEnabled();
  await page.close();
});
