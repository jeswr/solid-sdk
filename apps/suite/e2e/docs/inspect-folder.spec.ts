// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page, test } from "@playwright/test";
import { decodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page, { story: true });
});

const bodyOf = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
async function newInFolder(page: Page) {
  const row = (name: string) =>
    page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  const open = async () => {
    await page.goto("/drive/my");
    if ((page.viewportSize()?.width ?? 0) < 768) await row("Lisbon").click();
    else await row("Lisbon").dblclick();
    await expect(page.getByRole("heading", { name: "Lisbon", exact: true })).toBeVisible();
  };
  await open();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Document", exact: true }).click();
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  return { row, open };
}

test("files a new document in the open Drive folder once when leaving before a lost first save response", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const asked: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const response = await send(input, init);
          // The first save reached storage but the editor never saw its acknowledgement.
          if (
            method === "PUT" &&
            /\/docs\/[^/]+\.ttl$/.test(url) &&
            response.ok &&
            !sessionStorage.getItem("first-save")
          ) {
            sessionStorage.setItem("first-save", url);
            throw new TypeError("Connection closed");
          }
          return response;
        };
        pod = Object.assign(next, { fetch: asked });
      },
      configurable: true,
    });
  });
  const { row, open } = await newInFolder(page);
  const title = "Hillside directions";
  await page.keyboard.insertText(title);
  await expect(page).toHaveURL(/\/docs\/new\?/);
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByRole("link", { name: new RegExp(title) }).first()).toBeVisible({
    timeout: 20_000,
  });
  const published = () => page.evaluate(() => sessionStorage.getItem("first-save"));
  await expect.poll(published).toMatch(/\/docs\/[^/]+\.ttl$/);
  const original = await published();
  await open();
  await expect(row(title)).toHaveCount(1);
  await page.reload();
  await expect(row(title)).toHaveCount(1);
  if ((page.viewportSize()?.width ?? 0) < 768) await row(title).click();
  else await row(title).dblclick();
  await expect(bodyOf(page)).toContainText(title);
  expect(decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string)).toBe(original);
  await page.goto("/docs");
  await expect(page.locator('a[href^="/docs/d/"]').filter({ hasText: title })).toHaveCount(1);
});
