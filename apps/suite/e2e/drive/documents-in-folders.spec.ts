// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Documents from Docs, Sheets and Slides, handled in Drive like any other file: in folders, with
// the everyday actions, and as one thing in Trash.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { searchBox } from "../header-search";
import { historySettled } from "../history";

test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const row = (page: Page, name: string): Locator =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const said = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });
async function choose(page: Page, name: string, action: string | RegExp) {
  await row(page, name).press("Shift+F10");
  await page
    .getByRole(
      "menuitem",
      typeof action === "string" ? { name: action, exact: true } : { name: action },
    )
    .click();
}
async function keepAccess(page: Page, folder: string, name: string) {
  const offer = page.getByRole("dialog", {
    name: `Share with the 2 people who can open ${folder}?`,
  });
  await expect(offer.getByText(name, { exact: true })).toBeVisible();
  await expect(offer.getByRole("checkbox")).toHaveCount(2);
  await offer.getByRole("button", { name: "Keep existing access" }).click();
  await expect(offer).toBeHidden();
  await historySettled(page);
}
async function addTo(page: Page, name: string, folder: string) {
  await page.goto("/drive/documents");
  await expect(row(page, name)).toBeVisible();
  await choose(page, name, "Add to folder…");
  const dialog = page.getByRole("dialog", { name: `Add "${name}" to a folder` });
  await dialog.getByRole("treeitem", { name: folder }).first().click();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await keepAccess(page, folder, name);
  await expect(said(page, `Added ${name} to ${folder}`)).toBeVisible();
}
async function openFolder(page: Page, name: string) {
  await page.goto("/drive/my");
  if (phone(page)) await row(page, name).click();
  else await row(page, name).dblclick();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}
async function rename(page: Page, from: string, to: string) {
  await choose(page, from, /^Rename/);
  const field = phone(page)
    ? page.getByRole("dialog").getByLabel("Name")
    : page.getByLabel(`New name for ${from}`);
  await field.fill(to);
  await field.press("Enter");
}

test("only a completed move offers the destination folder’s people for the document", async ({
  page,
}) => {
  const name = "Harbour Map brief";
  await addTo(page, name, "Lisbon");
  // Both folders have seeded WAC rules. Exercise the move confirmation a WAC
  // pod requires, including Cancel, before the separate choice for the document.
  // By default the demo explicitly disables enforcement and skips that first prompt.
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (pod === next) return;
        const send = next.fetch;
        const folders = ["Lisbon", "Harbour Map"].map(
          (name) => `${next.root}drive/${encodeURIComponent(name)}/`,
        );
        const checked: typeof fetch = async (input, init) => {
          const response = await send(input, init);
          const url = input instanceof Request ? input.url : String(input);
          if (folders.some((folder) => url.startsWith(folder)))
            response.headers.delete("x-solid-demo-access-control");
          return response;
        };
        pod = Object.assign(next, { fetch: checked });
      },
    });
  });
  await openFolder(page, "Lisbon");
  const move = async () => {
    await choose(page, name, "Move to… M");
    const dialog = page.getByRole("dialog", { name: `Move "${name}"` });
    await dialog.getByRole("treeitem", { name: "Harbour Map", exact: true }).first().click();
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    const confirm = page.getByRole("alertdialog", { name: "Change who can access?" });
    await expect(confirm).toBeVisible();
    return confirm;
  };
  const first = await move();
  await first.getByRole("button", { name: "Cancel" }).click();
  await expect(first).toBeHidden();
  await historySettled(page);
  await expect(row(page, name)).toBeVisible();
  await expect(page.getByRole("dialog", { name: /Share with/ })).toHaveCount(0);
  await (await move()).getByRole("button", { name: "Move", exact: true }).click();
  const offer = page.getByRole("dialog", {
    name: /Share with the 2 people who can open Harbour Map/,
  });
  await expect(offer).toContainText("Undoing the move");
  await expect(offer.getByRole("checkbox", { name: /sam\.demo\.pod/ })).toBeChecked();
  await expect(offer.getByRole("checkbox", { name: /maya\.demo\.pod/ })).toHaveCount(0);
  await keepAccess(page, "Harbour Map", name);
  await expect(said(page, `Moved ${name} to Harbour Map`)).toBeVisible();
  await expect(row(page, name)).toHaveCount(0);
  await openFolder(page, "Harbour Map");
  await expect(row(page, name)).toBeVisible();
});

test("Back during the first save still puts the document in the folder it came from", async ({
  page,
}) => {
  // Hold the pod's reply until the editor has closed. Drive must file the saved
  // document without sending the person back to the editor.
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const asked: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (init?.method === "PUT" && url.includes("/docs/") && sessionStorage.hold) {
            sessionStorage.saving = "1";
            await new Promise<void>((resolve) =>
              addEventListener("releaseWrite", () => resolve(), { once: true }),
            );
          }
          const response = await send(input, init);
          if (init?.method === "PUT" && url.endsWith(".shortcut.ttl") && response.ok)
            sessionStorage.filed = "1";
          return response;
        };
        pod = Object.assign(next, { fetch: asked });
      },
    });
  });
  await openFolder(page, "Lisbon");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Document", exact: true }).click();
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await expect(body).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => sessionStorage.setItem("hold", "1"));
  await body.fill("The Lisbon diary");
  await page.waitForFunction(() => sessionStorage.saving === "1");
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await page.evaluate(() => {
    sessionStorage.removeItem("hold");
    dispatchEvent(new Event("releaseWrite"));
  });
  await expect.poll(() => page.evaluate(() => sessionStorage.filed)).toBe("1");
  await expect(page).toHaveURL(/\/docs$/);
  await page.getByRole("button", { name: "Review sharing" }).click();
  await keepAccess(page, "Lisbon", "The Lisbon diary");
  await openFolder(page, "Lisbon");
  await expect(row(page, "The Lisbon diary")).toBeVisible();
});

async function onlyOwner(share: Locator) {
  await expect(share.getByText("Only you", { exact: true })).toBeVisible();
  const access = share.getByRole("region", { name: "People with access" });
  await expect(access.getByRole("listitem")).toHaveCount(1);
  await expect(access.getByRole("listitem", { name: "Alice Wilder (you)" })).toContainText("Owner");
}

test("a new document in a shared folder offers a choice and does not grant access", async ({
  page,
}) => {
  await openFolder(page, "Harbour Map");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Document", exact: true }).click();
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await expect(body).toBeVisible({ timeout: 60_000 });
  await body.fill("The secret route");
  await page.getByRole("button", { name: "Review sharing" }).click();
  // Closing the offer gives nobody access. Each person is chosen in Share.
  await keepAccess(page, "Harbour Map", "The secret route");
  await openFolder(page, "Harbour Map");
  const document = row(page, "The secret route");
  await expect(document).toBeVisible();
  if (!phone(page)) await expect(document).toContainText("Not shared");
  await choose(page, "The secret route", /^Share/);
  const share = page.getByRole("dialog", { name: /Share The secret route/ });
  await expect(share).toBeVisible();
  await onlyOwner(share);
  await expect(share.getByText("Bob Meadow")).toHaveCount(0);
  const picker = share.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill("bob");
  await expect(share.getByRole("option")).toHaveCount(1);
  await picker.press("Enter");
  await expect(share.getByRole("list", { name: "Selected people" })).toContainText("Bob Meadow");
  await expect(share.getByRole("alert")).toHaveCount(0);
  await onlyOwner(share);
});

test("a document is filed in a folder, renamed there, and taken out again", async ({ page }) => {
  await addTo(page, "Harbour Map brief", "Lisbon");
  await openFolder(page, "Lisbon");
  await expect(row(page, "Harbour Map brief")).toBeVisible();
  await rename(page, "Harbour Map brief", "The brief");
  await expect(said(page, "Renamed to The brief")).toBeVisible();
  await expect(row(page, "The brief")).toBeVisible();
  // It is the document itself: Docs has the new title too.
  await page.goto("/docs");
  await expect(page.getByText("The brief", { exact: true }).first()).toBeVisible();
  await openFolder(page, "Lisbon");
  await choose(page, "The brief", "Remove from folder");
  await expect(row(page, "The brief")).toHaveCount(0);
  await said(page, "Removed The brief from Lisbon").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "The brief")).toBeVisible();
  await row(page, "The brief").press("Enter");
  await expect(page).toHaveURL(/\/docs\/d\//);
});

test("a document deleted from a folder is one row in Trash, and comes back to the folder", async ({
  page,
}) => {
  await addTo(page, "Open day plan", "Lisbon");
  await openFolder(page, "Lisbon");
  await choose(page, "Open day plan", /^Delete/);
  await expect(said(page, "Deleted 'Open day plan'")).toBeVisible();
  await expect(row(page, "Open day plan")).toHaveCount(0);
  await page.goto("/drive/trash");
  await expect(row(page, "Open day plan")).toHaveCount(1);
  await expect(page.locator("tr[data-url]")).toHaveCount(1);
  if (!phone(page)) await expect(row(page, "Open day plan")).toContainText("Docs");
  await page.getByRole("button", { name: "Restore: Open day plan" }).click();
  await expect(said(page, "Restored Open day plan")).toBeVisible();
  await openFolder(page, "Lisbon");
  await expect(row(page, "Open day plan")).toBeVisible();
});

test("a copy of a document stands beside it, and a new spreadsheet in the open folder", async ({
  page,
}) => {
  await addTo(page, "Harbour Map brief", "Lisbon");
  await openFolder(page, "Lisbon");
  await choose(page, "Harbour Map brief", "Make a copy");
  await keepAccess(page, "Lisbon", "Copy of Harbour Map brief");
  await expect(row(page, "Copy of Harbour Map brief")).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Spreadsheet" }).click();
  await keepAccess(page, "Lisbon", "Untitled spreadsheet");
  await expect(page).toHaveURL(/\/sheets\/s\//);
  await openFolder(page, "Lisbon");
  await expect(row(page, "Untitled spreadsheet")).toBeVisible();
});

test("the search box suggests documents by title, once each", async ({ page }) => {
  await addTo(page, "Harbour Map brief", "Lisbon");
  const box = await searchBox(page, "Search in Drive");
  await box.click();
  await box.pressSequentially("harbour map br");
  const matches = page.getByRole("group", { name: "Matches in Drive" });
  await expect(matches.getByRole("option", { name: /Harbour Map brief/ })).toHaveCount(1);
  await expect(matches.getByRole("option", { name: /Harbour Map brief/ })).toContainText("Docs");
});

test("a link to something that is gone stays in Drive and leads back", async ({ page }) => {
  await page.goto("/drive/f/nothing-here");
  await expect(page.getByRole("heading", { name: "Nothing at this link" })).toBeVisible();
  await page.getByRole("link", { name: "Go to My Drive" }).click();
  await expect(page.getByRole("heading", { name: "My Drive", level: 1 })).toBeVisible();
});

test("an item shared with me keeps its name after it is opened", async ({ page }) => {
  await page.goto("/shared");
  const item = page.getByRole("main").getByRole("listitem").filter({ hasText: "Launch plan" });
  // The demo makes everybody's items the first time something asks for them.
  await expect(item).toHaveCount(1, { timeout: 40_000 });
  const link = item.getByRole("link").first();
  await link.click();
  await expect(page).toHaveURL(/\/(drive|docs)\//);
  await page.waitForTimeout(1500);
  await page.goto("/shared");
  await expect(item).toHaveCount(1);
  await expect(page.getByRole("main").getByText("launch.ttl")).toHaveCount(0);
});
