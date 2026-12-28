// AUTHORED-BY Claude Opus 5.6
// Deleted events on a real server: kept for their owner alone, and given back.
import type { Page } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, settled, test } from "./people";

test.beforeEach(() => markKnownGap(test.info()));

const main = (page: Page) => page.getByRole("main");
const event = (page: Page, name: string) =>
  main(page).getByRole("button", { name: new RegExp(`^${name},`) });
const DAY = "/calendar/day?d=2027-02-10";
async function create(page: Page, name: string) {
  await page.goto(DAY);
  await expect(page.getByText(/events loaded/).or(page.getByText("starts here"))).toBeAttached({
    timeout: 20_000,
  });
  await page.goto("/calendar/e/new?d=2027-02-10&return=%2Fcalendar%2Fday%3Fd%3D2027-02-10");
  const title = page.getByLabel("Title", { exact: true });
  await title.fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(event(page, name)).toBeVisible();
  await settled(page);
}
/** Deletes it, and returns where the pod was asked to keep the copy. */
async function remove(page: Page, name: string): Promise<string> {
  const copy = page.waitForResponse(
    (answer) =>
      /\/calendar\/\.trash\/[^/]+\.ttl$/.test(answer.url()) && answer.request().method() === "PUT",
  );
  await event(page, name).click();
  await page.locator(".cal-details").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText(`Deleted '${name}'`)).toBeVisible();
  await expect(page.getByText("isn't in Trash")).toHaveCount(0);
  const answer = await copy;
  expect(answer.ok()).toBe(true);
  await settled(page);
  return answer.url();
}

test("a deleted event is kept for its owner alone, and can be restored", async ({
  page,
  browser,
}) => {
  await create(page, "Bell ringing");
  const copy = await remove(page, "Bell ringing");
  // Someone without an account is refused the copy, and the folder it is in.
  const visitor = await browser.newContext({ ignoreHTTPSErrors: true });
  const stranger = await visitor.newPage();
  for (const url of [copy, new URL(".", copy).href]) {
    const answer = await stranger.goto(url);
    expect([401, 403]).toContain(answer?.status());
  }
  await visitor.close();
  await page.goto("/calendar/trash");
  const trash = page.getByRole("region", { name: "Trash", exact: true });
  await trash.getByRole("button", { name: "Restore Bell ringing", exact: true }).click();
  await expect(trash.getByText("Bell ringing")).toHaveCount(0);
  await settled(page);
  await page.goto(DAY);
  await expect(event(page, "Bell ringing")).toBeVisible();
  // Deleted and undone, it leaves nothing in Trash.
  await remove(page, "Bell ringing");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(event(page, "Bell ringing")).toBeVisible();
  await settled(page);
  await page.goto("/calendar/trash");
  await expect(trash).toContainText("Trash is empty");
  // Deleted for good, it is gone from both.
  await page.goto(DAY);
  await remove(page, "Bell ringing");
  await page.goto("/calendar/trash");
  await trash.getByRole("button", { name: "Delete forever Bell ringing", exact: true }).click();
  const ask = page.getByRole("alertdialog");
  await ask.getByRole("button", { name: "Delete forever", exact: true }).click();
  await expect(trash).toContainText("Trash is empty");
  await settled(page);
  await page.reload();
  await expect(trash).toContainText("Trash is empty");
});
