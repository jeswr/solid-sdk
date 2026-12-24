// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.use({ viewport: { width: 375, height: 800 }, hasTouch: true });
test.beforeEach(({ page }) => seedDemoSession(page));

const header = (page: Page) => page.locator(".suite-topbar");
const height = async (page: Page) => (await header(page).boundingBox())?.height ?? 0;

for (const [path, action] of [
  ["/bookmarks", "Search bookmarks"],
  ["/recipes", "New recipe"],
] as const)
  test(`${path} keeps its actions on the header's one line on a phone`, async ({ page }) => {
    await page.goto(path);
    const button = header(page).getByRole("button", { name: action, exact: true });
    await expect(button).toBeVisible();
    expect(await height(page)).toBeLessThan(56);
    const box = await button.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

test("three actions keep their own line on a phone", async ({ page }) => {
  await page.goto("/trips");
  const action = header(page).getByRole("button", { name: "New trip", exact: true });
  await expect(action).toBeVisible();
  expect(await height(page)).toBeLessThan(56);
  // No app has three header actions on a phone today, so copies of this one make up the number.
  await action.evaluate((button) => {
    const actions = button.closest(".suite-topbar-actions") as HTMLElement;
    const copy = [...actions.children].find((child) => child.contains(button)) as HTMLElement;
    while (actions.children.length < 3) actions.append(copy.cloneNode(true));
  });
  expect(await height(page)).toBeGreaterThan(80);
});

test("going offline leaves the app name and actions readable on a phone", async ({
  page,
  context,
}) => {
  await page.goto("/recipes");
  await expect(header(page).getByRole("button", { name: "New recipe" })).toBeVisible();
  await context.setOffline(true);
  const offline = header(page).getByRole("button", { name: /^Offline/ });
  await expect(offline).toBeVisible();
  expect((await offline.boundingBox())?.width).toBeLessThanOrEqual(48);
  const name = page.locator(".suite-topbar-app");
  expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  );
  expect(await height(page)).toBeLessThan(110);
});

test("the smallest phones show the whole app name, with the actions on the line below", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  for (const path of ["/recipes", "/notes", "/bookmarks"]) {
    await page.goto(path);
    await expect(header(page).locator(".suite-topbar-actions button").first()).toBeVisible();
    const name = page.locator(".suite-topbar-app");
    expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});
