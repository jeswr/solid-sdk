// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  // App routes sit behind the shell session guard; start signed in to the demo account.
  await seedDemoSession(page);
  await page.route("**/__docs-history-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset demo</title>" }),
  );
  await page.goto("/__docs-history-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__docs-history-reset");
});
/** Zero axe violations at any impact, as the Docs accessibility suite requires (sst-eb46). */
async function accessible(page: Page) {
  await expect(page).toHaveTitle(/\S/);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, impact, nodes }) => ({
      id,
      impact,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    })),
  ).toEqual([]);
}
async function historyMenu(page: Page) {
  // A mouse resting where the menu opens would take over from the keyboard as soon as it moves.
  await page.mouse.move(0, 0);
  const file = page.getByRole("menuitem", { name: "File", exact: true });
  await file.focus();
  await file.press("ArrowDown");
  const history = page.getByRole("menuitem", { name: "Version history", exact: true });
  await history.focus();
  await history.press("ArrowRight");
}
test("names, previews, restores and persists a version while retaining Before restore", async ({
  page,
}) => {
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("History plan");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Original text for the plan");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await historyMenu(page);
  await page.getByRole("menuitem", { name: "Name current version…", exact: true }).click();
  const naming = page.getByRole("dialog", { name: "Name current version" });
  await naming.getByLabel("Version name").fill("First draft");
  await naming.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(naming).toBeHidden();
  await body.fill("Changed text for the plan");
  await historyMenu(page);
  // On a phone this menu used to run off the screen.
  const width = page.viewportSize()?.width ?? 0;
  for (const menu of await page.getByRole("menu").all())
    await expect
      .poll(async () => {
        const box = await menu.boundingBox();
        return box && box.x >= 0 && box.x + box.width <= width;
      })
      .toBe(true);
  await page.getByRole("menuitem", { name: /See version history/ }).click();
  const panel = page.getByRole("complementary", { name: "Version history" });
  await panel.getByRole("button", { name: /First draft/ }).click();
  const preview = page.getByRole("textbox", { name: "Version preview", exact: true });
  await expect(preview).toContainText("Original text for the plan");
  await expect(preview).toHaveAttribute("contenteditable", "false");
  await expect(preview).toHaveAttribute("aria-readonly", "true");
  await panel.getByRole("button", { name: "Restore this version", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Restore this version?" })
    .getByRole("button", { name: "Restore", exact: true })
    .click();
  await expect(panel).toBeHidden();
  await expect(body).toContainText("Original text for the plan");
  await expect(body).not.toContainText("Changed text for the plan");
  await expect(body).toHaveAttribute("contenteditable", "true");
  await page.reload();
  await expect(body).toContainText("Original text for the plan");
  await body.focus();
  await page.keyboard.press("Control+Alt+Shift+H");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: /Before restore/ })).toBeVisible();
  await panel.getByRole("button", { name: /Before restore/ }).click();
  await expect(preview).toContainText("Changed text for the plan");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(body).toContainText("Original text for the plan");
});

// AUTHORED-BY Claude Opus 5.5
// DOC-10 (sst-i5x): the panel links to `/docs/d/[ref]/history`, which browses by address.
test("opens version history as a page, keeps the selection in the address and restores from it", async ({
  page,
}) => {
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Routed plan");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Named text");
  await expect(page).toHaveURL(/\/docs\/d\/[^/]+$/);
  const documentUrl = new URL(page.url()).pathname;
  await historyMenu(page);
  await page.getByRole("menuitem", { name: "Name current version…", exact: true }).click();
  const naming = page.getByRole("dialog", { name: "Name current version" });
  await naming.getByLabel("Version name").fill("Milestone");
  await naming.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(naming).toBeHidden();
  await body.fill("Edited text");
  await page.keyboard.press("Control+Alt+Shift+H");
  const panel = page.getByRole("complementary", { name: "Version history" });
  await panel.getByRole("link", { name: "Open version history as a page" }).click();
  await expect(page).toHaveURL(`${documentUrl}/history`);
  await panel.getByRole("button", { name: /Milestone/ }).click();
  await expect(page).toHaveURL(new RegExp(`${documentUrl}/history\\?version=`));
  const preview = page.getByRole("textbox", { name: "Version preview", exact: true });
  await expect(preview).toContainText("Named text");
  // A reload of the address opens the same version.
  await page.reload();
  await expect(preview).toContainText("Named text");
  // The history route, with a version previewed, passes axe (sst-eb46).
  await accessible(page);
  const versions = panel.getByRole("button", { name: /Milestone|Autosaved|Before restore/ });
  const before = await versions.count();
  await panel.getByRole("button", { name: "Restore this version", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Restore this version?" })
    .getByRole("button", { name: "Restore", exact: true })
    .click();
  await expect(page).toHaveURL(documentUrl);
  await expect(body).toContainText("Named text");
  await expect(body).not.toContainText("Edited text");
  // Restoring adds a "Before restore" revision; nothing is deleted.
  await page.goto(`${documentUrl}/history`);
  await expect(panel.getByRole("button", { name: /Before restore/ })).toBeVisible();
  await expect.poll(() => versions.count()).toBeGreaterThan(before);
  await panel.getByRole("button", { name: "Back to document", exact: true }).click();
  await expect(page).toHaveURL(documentUrl);
  await expect(body).toHaveAttribute("contenteditable", "true");
});
