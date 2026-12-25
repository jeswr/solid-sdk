// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5

import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { savedSnapshot } from "./demo-storage";

async function audit(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((violation) =>
      ["serious", "critical"].includes(violation.impact ?? ""),
    ),
  ).toEqual([]);
}
async function newDocument(page: Page, title: string) {
  await page.goto("/docs/new");
  const titleInput = page.getByRole("textbox", { name: "Document title", exact: true });
  await expect(titleInput).toBeVisible();
  await titleInput.fill(title);
  await titleInput.press("Enter");
  return page.getByRole("textbox", { name: "Document body", exact: true });
}
/**
 * ProseMirror learns of a keyboard-moved caret from the asynchronous selectionchange
 * event, and TipTap restores focus on the next animation frame. Let both settle before
 * the next key, as a person's typing would.
 */
async function settle(page: Page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

async function format(page: Page, label: string) {
  const button = page
    .getByRole("toolbar", { name: "Formatting", exact: true })
    .getByRole("button", { name: label, exact: true });
  if (await button.isVisible()) await button.click();
  else {
    await page.getByRole("button", { name: "More formatting", exact: true }).click();
    await page.getByRole("menuitem", { name: label, exact: false }).first().click();
  }
}

// App routes sit behind the shell session guard; start signed in to the demo account.
const SCREENS = "../../artifacts/screens/docs";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

test("creates, saves, reloads and formats a document accessibly", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mkdir(SCREENS, { recursive: true });
  const suffix = testInfo.project.name;
  await page.goto("/docs");
  // The demo account already has documents, so the list rather than the empty state shows.
  await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
  await audit(page);
  await page
    .getByRole("link", { name: "New document", exact: true })
    .filter({ visible: true })
    .last()
    .click();
  await expect(page).toHaveURL(/\/docs\/new\?draft=[0-9a-f-]+$/);
  const title = page.getByRole("textbox", { name: "Document title", exact: true });
  // A title the demo account does not already use ("Launch plan" is seeded).
  await title.fill("Editor test plan");
  await title.press("Enter");
  const menus = page.getByRole("menubar", { name: "Document menus" });
  for (const name of ["File", "Edit", "View", "Insert", "Format", "Tools", "Help"])
    await expect(menus.getByRole("menuitem", { name, exact: true })).toBeVisible();
  await menus.getByRole("menuitem", { name: "File", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(menus.getByRole("menuitem", { name: "Edit", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: /^Undo/ })).toBeVisible();
  await page.keyboard.press("Escape");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.pressSequentially("A clear plan for the launch.");
  await body.press("Enter");
  await body.pressSequentially("Keep every word in your own pod.");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to your pod · just now" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(body).toContainText("A clear plan for the launch.", { timeout: 15_000 });
  await expect(body).toContainText("Keep every word in your own pod.");
  await expect(title).toHaveValue("Editor test plan");
  // Click the paragraph itself: the editor reads a keyboard-moved caret from the
  // asynchronous selectionchange event, which can land after the toolbar acts.
  await body.getByText("A clear plan for the launch.", { exact: true }).click();
  await page.getByRole("combobox", { name: "Block type", exact: true }).click();
  await page.getByRole("option", { name: "Heading 1", exact: true }).click();
  await expect(body.locator("h1")).toHaveText("A clear plan for the launch.");
  // TipTap returns focus on the next animation frame; a key pressed before it lands
  // would be undone when the editor re-applies its stored selection.
  await expect(body).toBeFocused();
  await settle(page);
  await body.press("Control+End");
  await settle(page);
  await body.press("Enter");
  await format(page, "Checklist");
  await expect(body).toBeFocused();
  await settle(page);
  await body.pressSequentially("Prepare the release");
  await expect(
    body.getByRole("checkbox", { name: "Prepare the release", exact: true }),
  ).toBeVisible();
  const item = body.locator("li[data-checked]").first();
  const positions = await item.evaluate((element) => {
    const checkbox = element.querySelector("input")?.getBoundingClientRect();
    const text = element.querySelector("p")?.getBoundingClientRect();
    return { checkboxTop: checkbox?.top ?? 0, textTop: text?.top ?? 0 };
  });
  expect(Math.abs(positions.checkboxTop - positions.textTop)).toBeLessThan(16);
  await body.press("Enter");
  await body.press("Enter");
  await body.pressSequentially("/");
  await page.getByRole("combobox", { name: "Insert a block" }).fill("tab");
  await page.getByRole("combobox", { name: "Insert a block" }).press("Enter");
  await expect(body.locator("table")).toBeVisible();
  await expect(body.locator("table tr")).toHaveCount(3);
  // Header cells start labelled: an empty header is an axe empty-table-header error (sst-5afc).
  await expect(body.locator("table th")).toHaveText(["Column 1", "Column 2", "Column 3"]);
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to your pod · just now" }),
  ).toBeVisible({ timeout: 15_000 });
  await body.press("Escape");
  await expect(title).toBeFocused();
  await title.press("Escape");
  await expect(page.getByRole("link", { name: "Back to documents" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await audit(page);
  await page.screenshot({ path: `${SCREENS}/docs-editor-${suffix}.png`, fullPage: true });
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page.getByRole("link", { name: "Editor test plan", exact: true })).toBeVisible();
  await audit(page);
  await page.screenshot({ path: `${SCREENS}/docs-list-${suffix}.png`, fullPage: true });
  await page.getByRole("button", { name: "Actions for Editor test plan", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted “Editor test plan”", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("link", { name: "Editor test plan", exact: true })).toHaveCount(0, {
    timeout: 15_000,
  });
  // The message that it is being deleted has an Undo too, until it has faded out.
  await expect(page.getByText("Deleting “Editor test plan”…", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("link", { name: "Editor test plan", exact: true })).toBeVisible({
    timeout: 15_000,
  });
  expect(errors).toEqual([]);
});

// Keep the Next shell reachable across reloads while the injected pod transport is offline.
// The demo pod fetch rejects whenever navigator.onLine is false, just like real pod fetch.
async function demoOffline(page: Page, offline: boolean) {
  await page.evaluate((value) => {
    sessionStorage.setItem("docs-test-offline", value ? "1" : "0");
    dispatchEvent(new Event(value ? "offline" : "online"));
  }, offline);
}
async function podDocument(page: Page) {
  const { resources } = await savedSnapshot(page);
  const entry = resources.find(([url]) => url.endsWith("/docs/offline-notes.ttl"));
  const url = entry?.[0] ?? "";
  return {
    body: entry ? new TextDecoder().decode(entry[1].body) : "",
    updates: resources.filter(([child]) => child.startsWith(`${url.slice(0, -4)}/updates/`)).length,
  };
}
test("find replaces atomically and recovers failed offline writes across an offline reload", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => sessionStorage.getItem("docs-test-offline") !== "1",
    });
  });
  const body = await newDocument(page, "Offline notes");
  await body.pressSequentially("cat cat cat");
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to your pod · just now" }),
  ).toBeVisible({ timeout: 15_000 });
  await body.press("Control+f");
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("cat");
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Replace", exact: true }).fill("dog");
  await page.getByRole("button", { name: "Replace all", exact: true }).click();
  await expect(body).toContainText("dog dog dog");
  await page.getByRole("textbox", { name: "Find", exact: true }).press("Escape");
  await expect(body).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to your pod · just now" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await podDocument(page)).body).toContain("dog dog dog");
  const before = await podDocument(page);
  await demoOffline(page, true);
  await body.press("Control+End");
  await body.pressSequentially(" safely offline");
  await expect(
    page.getByRole("status").filter({ hasText: "Offline. Saved on this device" }),
  ).toBeVisible();
  const stillRemote = await podDocument(page);
  expect(stillRemote.body).not.toContain("safely offline");
  expect(stillRemote.updates).toBe(before.updates);
  await page.reload();
  await expect(body).toContainText("dog dog dog safely offline", { timeout: 15_000 });
  await expect(page.locator(".docs-view-only")).toContainText(/saved on this device/i);
  await demoOffline(page, false);
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to your pod · just now" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => (await podDocument(page)).body)
    .toContain("dog dog dog safely offline");
  await expect.poll(async () => (await podDocument(page)).updates).toBeGreaterThan(before.updates);
  await page.reload();
  await expect(body).toContainText("dog dog dog safely offline", { timeout: 15_000 });
});

test("merges the cells picked with the mouse and splits them again", async ({ page }) => {
  const body = await newDocument(page, "Merged cells");
  await body.pressSequentially("/table");
  await page.keyboard.press("Enter");
  const cells = body.locator("td");
  await expect(cells).toHaveCount(6);
  // The first heading is selected, to be typed over, and on a phone its buttons are just below it.
  await cells.last().click();
  await cells.first().click();
  await page.keyboard.type("Ferry");
  const [from, to] = [await cells.nth(0).boundingBox(), await cells.nth(1).boundingBox()];
  if (!from || !to) throw new Error("The table isn't shown");
  await page.mouse.move(from.x + 8, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  const table = page.getByRole("button", { name: "Table", exact: true });
  await table.click();
  await page.getByRole("menuitem", { name: "Merge cells", exact: true }).click();
  await expect(cells).toHaveCount(5);
  await expect(cells.first()).toHaveAttribute("colspan", "2");
  await expect(cells.first()).toHaveText("Ferry");
  await table.click();
  await page.getByRole("menuitem", { name: "Split cell", exact: true }).click();
  await expect(cells).toHaveCount(6);
});

// Nothing pasted is ever lost: the question about a picture used to stand between it and the page.
test("keeps a pasted picture in the document whatever is done about its description", async ({
  page,
}) => {
  const body = await newDocument(page, "Pasted picture");
  await body.pressSequentially("Before the picture");
  await body.evaluate(async (editor) => {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 150;
    canvas.getContext("2d")?.fillRect(0, 0, 300, 150);
    const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([picture as Blob], "shot.png", { type: "image/png" }));
    editor.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  const picture = body.getByRole("img", { name: "Image without a description" });
  await expect(picture).toBeVisible();
  const question = page.getByRole("dialog", { name: "Describe the picture", exact: true });
  await expect(question).toBeVisible();
  await body.getByText("Before the picture").click({ position: { x: 3, y: 3 }, force: true });
  await expect(question).toBeHidden();
  await expect(picture).toBeVisible();
});
