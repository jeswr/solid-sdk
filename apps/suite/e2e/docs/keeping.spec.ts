// AUTHORED-BY Claude Opus 5.6
/** Where a document is kept, who can open it, and what happens when the pod says no. */
import { expect, type Page, test } from "@playwright/test";
import { decodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page, { story: true });
});

const bodyOf = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const saved = (page: Page) =>
  expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible({
    timeout: 15_000,
  });
const resourceOf = (page: Page) =>
  decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);

/** Lets the tab turn the pod's answer to every write into a 403, as after access was withdrawn. */
async function refusable(page: Page) {
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const asked: typeof fetch = async (input, init) => {
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          return sessionStorage.getItem("refuse") && !["GET", "HEAD"].includes(method)
            ? new Response(null, { status: 403 })
            : send(input, init);
        };
        pod = Object.assign(next, { fetch: asked });
      },
    });
  });
}

test("names a new document's file after its title, and says in the list and the header who it is shared with", async ({
  page,
}, info) => {
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  await body.pressSequentially("Harbour walk in spring", { delay: 90 });
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  expect(resourceOf(page)).toMatch(/\/harbour-walk-in-spring[^/]*\.ttl$/);

  const share = page.getByRole("button", { name: "Share", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  const dialog = page.getByRole("dialog", { name: "Share Harbour walk in spring" });
  await dialog.getByRole("combobox", { name: "General access", exact: true }).click();
  await page.getByRole("option", { name: "Anyone with the link", exact: true }).click();
  await expect(dialog.getByText("Sharing saved", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(
    page.getByRole("button", { name: "Share", exact: true, description: "Shared: Link" }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("header.png") });

  await page.getByRole("link", { name: "Back to documents" }).click();
  const row = page.getByRole("row", { name: /Harbour walk in spring/ });
  await expect(row.locator(".docs-shared-with")).toHaveText("Link");
  await expect(row.locator(".docs-shared-with")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.body.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("list.png") });
});

test("the list is where it was left after opening a document and going back", async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 375, height: 420 });
  await page.goto("/docs");
  const last = page.locator(".docs-table tbody tr").last().getByRole("link").first();
  await expect(last).toBeVisible();
  const top = () => page.locator(".suite-main").evaluate((main) => main.scrollTop);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(top).toBeGreaterThan(40);
  const left = await top();
  for (const back of [
    () => page.goBack(),
    () => page.getByRole("link", { name: "Back to documents" }).click(),
  ]) {
    await last.click();
    await expect(bodyOf(page)).toBeVisible({ timeout: 20_000 });
    await back();
    await expect(last).toBeVisible();
    await expect.poll(top).toBe(left);
  }
});

test("changes a document no longer takes stay on the device, can be kept as a copy, and are saved once it takes them", async ({
  page,
}, info) => {
  await refusable(page);
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  await body.pressSequentially("Rota for June");
  await saved(page);
  // A new document gets its own address a moment after it is saved.
  await expect(page).toHaveURL(/\/docs\/d\//);
  const original = page.url();
  await page.evaluate(() => sessionStorage.setItem("refuse", "1"));
  await body.pressSequentially(" and July");
  const notice = page
    .getByRole("alert")
    .filter({ hasText: "You can no longer change this document" });
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("status").filter({ hasText: "Kept on this device" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("refused.png") });
  // Nothing written is lost over a reload, and it is saved once the pod takes it again.
  await page.reload();
  await expect(page.getByText("Rota for June and July").first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => sessionStorage.removeItem("refuse"));
  await saved(page).catch(() => page.reload());
  await saved(page);
  expect(page.url()).toBe(original);
  await expect(body).toHaveText("Rota for June and July");
  await expect(notice).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem("refuse", "1"));
  await body.press("End");
  await body.pressSequentially(" too");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => sessionStorage.removeItem("refuse"));
  await notice
    .getByRole("button", { name: "Keep my changes as a copy" })
    .or(page.getByRole("button", { name: "Keep my changes as a copy" }))
    .first()
    .click();
  await expect(page).not.toHaveURL(original);
  await expect(body).toHaveText("Rota for June and July too");
});
