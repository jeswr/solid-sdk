// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { expect, type Locator, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";

const folder = "Harbour Map";
const title = "Harbour Map brief";
const row = (page: Page, name: string) =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const person = (dialog: Locator, name: RegExp) =>
  dialog.getByRole("listitem", { name }).getByRole("combobox");
const offer = (page: Page) =>
  page.getByRole("dialog", { name: "Share with the 2 people who can open Harbour Map?" });

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

async function menu(page: Page, name: string, action: string) {
  await row(page, name).press("Shift+F10");
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
async function share(page: Page, name: string) {
  await menu(page, name, "Share");
  const dialog = page.getByRole("dialog", { name: `Share ${name}`, exact: true });
  await expect(dialog.getByRole("combobox", { name: "Add people" })).toBeEnabled();
  return dialog;
}
async function done(dialog: Locator) {
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  await historySettled(dialog.page());
}
async function keepAccess(page: Page) {
  await offer(page).getByRole("button", { name: "Keep existing access" }).click();
  await expect(offer(page)).toBeHidden();
  await historySettled(page);
}
async function add(page: Page) {
  await page.goto("/drive/documents");
  await menu(page, title, "Add to folder…");
  const dialog = page.getByRole("dialog", { name: `Add "${title}" to a folder` });
  await dialog.getByRole("treeitem", { name: folder, exact: true }).first().click();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(offer(page).getByText(title, { exact: true })).toBeVisible();
  await expect(offer(page).getByRole("checkbox")).toHaveCount(2);
  expect(await offer(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const heading = await offer(page).getByRole("heading").boundingBox();
  const close = await offer(page).getByRole("button", { name: "Close", exact: true }).boundingBox();
  if (!heading || !close) throw new Error("The sharing question or close button is missing");
  expect(heading.x + heading.width).toBeLessThanOrEqual(close.x);
}

test("adding a document grants only the folder editor left ticked, and removing them changes the document too", async ({
  page,
}) => {
  await add(page);
  const sam = offer(page).getByRole("checkbox", { name: /sam\.demo\.pod.*Editor/ });
  const bob = offer(page).getByRole("checkbox", { name: /bob\.demo\.pod.*Editor/ });
  await expect(sam).toBeChecked();
  await expect(bob).toBeChecked();
  await sam.press("Space");
  await expect(sam).not.toBeChecked();
  await offer(page).getByRole("button", { name: "Share document", exact: true }).click();
  const result = page.getByRole("dialog", { name: "Document sharing" });
  await expect(result).toContainText("Document access confirmed.");
  await done(result);
  await page.reload();
  const doc = await share(page, title);
  await expect(person(doc, /Bob Meadow|bob\.demo\.pod/)).toContainText("Editor");
  await expect(person(doc, /Sam Briar|sam\.demo\.pod/)).toHaveCount(0);
  await done(doc);
  await page.goto("/drive/my");
  const sharing = await share(page, folder);
  const scope = sharing.getByRole("checkbox", {
    name: "Changes here also apply to the document in it",
  });
  await expect(scope).toBeChecked();
  await expect(sharing.getByText(title, { exact: true })).toBeVisible();
  await person(sharing, /Bob Meadow|bob\.demo\.pod/).click();
  await page.getByRole("option", { name: "Remove access" }).click();
  await expect(person(sharing, /Bob Meadow|bob\.demo\.pod/)).toHaveCount(0);
  await expect(sharing.getByText(/may still have access to the following/)).toHaveCount(0);
  await done(sharing);
  await page.goto("/drive/documents");
  const after = await share(page, title);
  await expect(person(after, /Bob Meadow|bob\.demo\.pod/)).toHaveCount(0);
  await done(after);
});

async function allowRefusal(page: Page) {
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const checked: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (
            init?.method === "PUT" &&
            url.endsWith("/docs/harbour-map-brief.ttl.acl") &&
            sessionStorage.getItem("refuse-doc")
          ) {
            return new Response(null, { status: 403 });
          }
          return send(input, init);
        };
        pod = Object.assign(next, { fetch: checked });
      },
    });
  });
}

test("a failed placement keeps just the chosen person through a reload and waits for Retry", async ({
  page,
}) => {
  await allowRefusal(page);
  await add(page);
  await offer(page)
    .getByRole("checkbox", { name: /sam\.demo\.pod/ })
    .press("Space");
  await page.evaluate(() => sessionStorage.setItem("refuse-doc", "1"));
  await offer(page).getByRole("button", { name: "Share document", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Document sharing" });
  await expect(dialog.getByRole("alert")).toContainText("bob.demo.pod");
  await expect(dialog).not.toContainText("sam.demo.pod");
  await page.evaluate(() => sessionStorage.removeItem("refuse-doc"));
  await page.reload();
  await expect(dialog).toContainText("Sharing in Harbour Map was interrupted.");
  await expect(dialog.getByRole("alert")).toContainText("bob.demo.pod");
  await expect(dialog).not.toContainText("sam.demo.pod");
  await expect(dialog.getByText(title, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Retry documents" }).click();
  await expect(dialog).toContainText("Document access confirmed.");
  await done(dialog);
  await page.reload();
  const doc = await share(page, title);
  await expect(person(doc, /Bob Meadow|bob\.demo\.pod/)).toContainText("Editor");
  await expect(person(doc, /Sam Briar|sam\.demo\.pod/)).toHaveCount(0);
  await done(doc);
  await expect(dialog).toHaveCount(0);
});

test("a refused document change remains visible and can be retried independently of the folder", async ({
  page,
}) => {
  await allowRefusal(page);
  await add(page);
  await keepAccess(page);
  await expect(
    page.getByRole("status").filter({ hasText: `Added ${title} to ${folder}` }),
  ).toBeVisible();
  await page.goto("/drive/my");
  const dialog = await share(page, folder);
  await expect(dialog.getByRole("checkbox", { name: /Changes here also apply/ })).toBeChecked();
  await page.evaluate(() => sessionStorage.setItem("refuse-doc", "1"));
  const input = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await input.fill("Carol");
  await dialog.getByRole("option", { name: /Carol Wilder/ }).click();
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  await expect(person(dialog, /Carol Wilder|carol\.demo\.pod/)).toContainText("Viewer");
  await expect(dialog.getByText(/Couldn't confirm sharing these documents/)).toBeVisible();
  const retry = dialog.getByRole("button", { name: "Retry documents", exact: true });
  await expect(retry).toBeEnabled();
  await page.evaluate(() => sessionStorage.removeItem("refuse-doc"));
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(dialog.getByText("Sharing not saved as chosen")).toHaveCount(0);
  await expect(dialog.getByText(/Couldn't confirm sharing these documents/)).toHaveCount(0);
  await done(dialog);
  await page.goto("/drive/documents");
  const after = await share(page, title);
  await expect(person(after, /Carol Wilder|carol\.demo\.pod/)).toContainText("Viewer");
  await done(after);
});

test("a failed removal names the document still shared, stays visible and can finish later", async ({
  page,
}) => {
  await allowRefusal(page);
  await add(page);
  await offer(page).getByRole("button", { name: "Share document", exact: true }).click();
  const result = page.getByRole("dialog", { name: "Document sharing" });
  await expect(result).toContainText("Document access confirmed.");
  await done(result);
  await page.goto("/drive/my");
  const sharing = await share(page, folder);
  const bob = /Bob Meadow|bob\.demo\.pod/;
  await expect(sharing.getByRole("checkbox", { name: /Changes here also apply/ })).toBeChecked();
  await page.evaluate(() => sessionStorage.setItem("refuse-doc", "1"));
  await person(sharing, bob).click();
  await page.getByRole("option", { name: "Remove access" }).click();
  await expect(person(sharing, bob)).toHaveCount(0);
  await expect(sharing.getByText(/may still have access to the following documents/)).toBeVisible();
  await expect(page.getByText(/Removed access for/)).toHaveCount(0);
  await done(sharing);
  await page.reload();
  const reopened = await share(page, folder);
  await expect(
    reopened.getByText(/may still have access to the following documents/),
  ).toBeVisible();
  await page.evaluate(() => sessionStorage.removeItem("refuse-doc"));
  const retry = reopened.getByRole("button", { name: "Retry documents" });
  await retry.click();
  await expect(retry).toBeHidden();
  await done(reopened);
  await page.goto("/drive/documents");
  const doc = await share(page, title);
  await expect(person(doc, bob)).toHaveCount(0);
  await expect(person(doc, /Sam Briar|sam\.demo\.pod/)).toContainText("Editor");
  await done(doc);
});

test("opening a link to a new document cannot put its title in a shared folder", async ({
  page,
}) => {
  await page.goto("/drive/my");
  const address = await row(page, folder).getAttribute("data-url");
  if (!address) throw new Error("Missing shared folder");
  await page.goto(`/docs/new?folder=${encodeRef(address)}`);
  const privateTitle = "Private notes for the committee";
  await page.getByRole("textbox", { name: "Document body", exact: true }).fill(privateTitle);
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page.getByText(privateTitle, { exact: true }).first()).toBeVisible();
  await expect(offer(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review sharing" })).toHaveCount(0);
  await page.goto(`/drive/f/${encodeRef(address)}`);
  await expect(row(page, "Map sketch.svg")).toBeVisible();
  await expect(row(page, privateTitle)).toHaveCount(0);
});

test("Back during the first Docs save keeps the folder and offers its people on return", async ({
  page,
}) => {
  await page.goto("/drive/my");
  await row(page, folder).press("Enter");
  await expect(row(page, "Map sketch.svg")).toBeVisible();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Document", exact: true }).click();
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  const name = "Maps for the December walk";
  await body.fill(name);
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page).toHaveURL(/\/docs\/?$/);
  const review = page.getByRole("button", { name: "Review sharing" });
  await expect(page.getByRole("status").filter({ has: review })).toContainText(name, {
    timeout: 30000,
  });
  await review.click();
  await expect(offer(page).getByText(name, { exact: true })).toBeVisible({ timeout: 30000 });
  await keepAccess(page);
  await expect(page.getByRole("button", { name: "Refresh documents" })).toBeFocused();
  await page.goto("/drive/my");
  await row(page, folder).press("Enter");
  await expect(row(page, name)).toHaveCount(1);
  await row(page, name).press("Enter");
  await expect(page.getByRole("textbox", { name: "Document body" })).toContainText(name);
});
