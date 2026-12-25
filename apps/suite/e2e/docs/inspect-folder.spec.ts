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

test("files a new document in the open Drive folder when leaving before the first save", async ({
  page,
}) => {
  page.on("console", (message) => {
    if (message.text().includes("POD ")) console.log(message.text());
  });
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const asked: typeof fetch = async (input, init) => {
          const method = init?.method ?? "GET";
          const response = await send(input, init);
          if (method !== "GET" && method !== "HEAD")
            console.info("POD " + method + " " + input + " " + response.status);
          return response;
        };
        pod = Object.assign(next, { fetch: asked });
      },
      configurable: true,
    });
  });
  const describe = async () =>
    console.info(
      "drafts",
      await page.evaluate(async () => {
        const entries = await indexedDB.databases();
        return Promise.all(
          entries
            .filter((d) => d.name?.startsWith("suite.docs.draft:"))
            .map(
              async (d) =>
                new Promise((resolve) => {
                  const db = indexedDB.open(d.name as string);
                  db.onsuccess = () => {
                    const results: Record<string, unknown> = {};
                    const t = db.result.transaction("custom", "readonly");
                    for (const key of ["promoted", "startFolder", "creating", "pending", "title"]) {
                      const item = t.objectStore("custom").get(key);
                      item.onsuccess = () =>
                        (results[key] =
                          typeof item.result === "string"
                            ? item.result.substring(0, 130)
                            : !!item.result);
                    }
                    t.oncomplete = () => {
                      db.result.close();
                      resolve(results);
                    };
                  };
                }),
            ),
        );
      }),
    );
  const { row, open } = await newInFolder(page);
  console.info("url", page.url());
  const title = "Hillside directions";
  await page.keyboard.insertText(title);
  await expect(page).toHaveURL(/\/docs\/new\?/);
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByRole("link", { name: new RegExp(title) }).first()).toBeVisible({
    timeout: 20_000,
  });
  console.info(
    "found",
    await page
      .getByRole("link", { name: new RegExp(title) })
      .first()
      .getAttribute("href"),
  );
  await describe();
  await open();
  await describe();
  await expect(row(title)).toHaveCount(1);
});
