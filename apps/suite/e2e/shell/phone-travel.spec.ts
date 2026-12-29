// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, locale: "en-GB", actionTimeout: 20_000 });
test.beforeEach(({ page }) => seedDemoSession(page));
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("Places finds an edited café and keeps the visits when it is restored", async ({ page }) => {
  const requests: string[] = [];
  await page.route(/openstreetmap\.org/, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto("/places?view=places");
  const cafe = page
    .getByRole("list", { name: "Places", exact: true })
    .getByRole("button", { name: "Fern & Finch café", exact: true });
  await cafe.tap();
  const details = page.getByRole("region", { name: "Place details" });
  const visits = details.getByRole("heading", { name: /^\d+ visits?$/ });
  await expect(visits).toBeVisible();
  const count = await visits.innerText();
  await action(page, "Edit place").tap();
  const editor = page.getByRole("region", { name: "Edit place" });
  const address = "8 Blackbird Lane, Merewick";
  await editor.getByLabel("Address").fill(address);
  await editor.getByRole("button", { name: "Save changes" }).tap();
  await expect(details.getByText(address)).toBeVisible();
  await page.goBack();
  await expect(details).toBeHidden();
  await searchFor(page, "Search places", "blackbird");
  await expect(page).toHaveURL(/q=blackbird/);
  await cafe.tap();
  await expect(details.getByText(address)).toBeVisible();
  await action(page, "Delete place").tap();
  await expect(page.getByText(/visits? (was|were) deleted with it/)).toBeVisible();
  await expect(cafe).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(cafe).toBeVisible();
  await expect(action(page, "Undo")).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  await cafe.tap();
  await expect(visits).toHaveText(count);
  await expect(details.getByText(address)).toBeVisible();
  await noSidewaysScroll(page, "Restored place with visits");
  expect(requests).toEqual([]);
});

test("Trips keeps the bookings after renaming, searching, deleting and undoing a trip", async ({
  page,
}) => {
  await page.goto("/trips");
  await page.getByRole("link", { name: "A long weekend in Lisbon", exact: true }).tap();
  const stay = page.getByRole("article", { name: "Casa da Aurora (fictional)", exact: true });
  await expect(stay).toBeVisible();
  const stayDates = () =>
    stay.locator("time").evaluateAll((dates) => dates.map((date) => date.getAttribute("datetime")));
  const nights = await stayDates();
  expect(nights.length).toBeGreaterThan(0);
  const change = async (name: string) => {
    await action(page, "More actions for this trip").tap();
    await page.getByRole("menuitem", { name, exact: true }).tap();
  };
  await change("Edit trip");
  const name = "Lisbon waterfront";
  await page.getByLabel("Trip name", { exact: true }).fill(name);
  await action(page, "Save changes").tap();
  const title = page.getByRole("heading", { level: 1, name, exact: true });
  await expect(title).toBeVisible();
  const saving = page.getByText("Saving to your pod…", { exact: true });
  await expect(saving).toBeHidden();
  await historySettled(page);
  await page.goto("/search?q=waterfront");
  await page.getByRole("link", { name: /Lisbon waterfront/ }).tap();
  await expect(title).toBeVisible();
  await change("Delete");
  await expect(page.getByText(`Deleted '${name}'`, { exact: true })).toBeVisible();
  const trip = page.getByRole("link", { name, exact: true });
  await expect(trip).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(trip).toBeVisible();
  await expect(saving).toBeHidden();
  await historySettled(page);
  await page.reload();
  await trip.tap();
  await expect(stay).toBeVisible();
  expect(await stayDates()).toEqual(nights);
  await noSidewaysScroll(page, "Restored trip");
});
