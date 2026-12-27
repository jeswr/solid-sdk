// AUTHORED-BY Claude Opus 5.5
// DRV-10 (sst-gjv): 04-drive §9 scenario 14 (usage without a reported limit) and the
// requiresOnline parts of scenario 13 (Share and Empty trash need a connection), and the
// invalid-reference part of scenario 15.
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

const OFFLINE = "You're offline. This needs a connection.";

async function trashNotes(page: Page) {
  await page.goto("/drive");
  const notes = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("notes.md", { exact: true }) });
  await notes.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Delete");
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Deleted 'notes.md'" }),
  ).toBeVisible();
}

test("the sidebar says how much My Drive uses once measured (scenario 14, quota=false)", async ({
  page,
}) => {
  await page.goto("/drive");
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page
      .getByRole("button", { name: /menu|sidebar/i })
      .first()
      .click();
  const meter = page.locator(".drv-usage");
  // "Calculating…" first; the walk never blocks the listing.
  await expect(meter.locator("p")).toHaveText(
    [/^[\d.,]+ \w+ in My Drive$/, "Sample files don't use storage."],
    { timeout: 30_000 },
  );
  await expect(meter.getByRole("link", { name: "See all your storage" })).toBeVisible();
  // No storage reports a quota yet, so there is no meter element with a maximum.
  await expect(meter.getByRole("meter")).toHaveCount(0);
});

test("offline, Share and Empty trash are disabled with the reconnect reason (scenario 13)", async ({
  page,
  context,
}) => {
  await trashNotes(page);
  // Offline navigations fail, so each check goes offline on an already loaded page.
  await context.setOffline(true);
  try {
    const photos = page
      .locator("tr[data-url]")
      .filter({ has: page.getByText("Photos", { exact: true }) });
    await photos.click({ button: "right" });
    const share = page.getByRole("menuitem", { name: /^Share/ });
    await expect(share).toBeDisabled();
    await expect(share).toContainText(OFFLINE);
    await page.keyboard.press("Escape");
  } finally {
    await context.setOffline(false);
  }
  await page.goto("/drive/trash");
  const empty = page.getByRole("button", { name: "Empty trash", exact: true });
  await expect(empty).toBeEnabled();
  await context.setOffline(true);
  try {
    await expect(empty).toBeDisabled();
    await expect(page.getByRole("group", { name: OFFLINE, exact: true }).first()).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await expect(empty).toBeEnabled();
});

test("an invalid folder reference shows the not-found page (scenario 15)", async ({ page }) => {
  await page.goto("/drive/f/not%20a%20ref");
  await expect(
    page.getByRole("heading", { level: 1, name: "Nothing at this link", exact: true }),
  ).toBeVisible();
});
