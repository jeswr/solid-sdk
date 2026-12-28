// AUTHORED-BY Claude Opus 5.6
// Opening something to read it never changes it. Docs once saved every document it opened, which
// marked it as changed "just now" and moved it to the top of every recent list.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { savedSnapshot } from "./demo-storage";

// The demo a visitor sees, with its story.
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 900 } });
/** The browser keeps the demo a few seconds after its first page opens, and later on a slow one. */
const KEPT_MS = 6000;
async function kept(page: Page) {
  await page.waitForTimeout(KEPT_MS);
  await expect(() => files(page)).toPass({ timeout: 30_000 });
}
/** What the person's own files say, by address: everything kept for these apps in the pod. */
async function files(page: Page) {
  const { resources } = await savedSnapshot(page);
  const own = /^https:\/\/alice\.demo\.pod\/(docs|sheets|slides|forms|publish)\//;
  // The first person to open a spreadsheet writes the starting point that later co-editors share.
  // It is kept beside the spreadsheet, whose own file and date stay as they were.
  const shared = /\/collab\/[0-9a-f-]{36}\/seed$/;
  return Object.fromEntries(
    resources
      .filter(([url]) => own.test(url) && !shared.test(url))
      .map(([url, { body }]) => [url, new TextDecoder().decode(body)]),
  );
}
const changed = (before: Record<string, string>, after: Record<string, string>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (url) => before[url] !== after[url],
  );

test("reading documents leaves them as they were", async ({ page }) => {
  test.setTimeout(90_000);
  await seedDemoSession(page, { story: true });
  await page.goto("/docs");
  const links = page.locator('main a[href^="/docs/d/"]');
  // The first page of a visit fills the demo first.
  await expect(links.nth(3)).toBeVisible({ timeout: 20_000 });
  const addresses = await links.evaluateAll((all) =>
    all.map((link) => (link as HTMLAnchorElement).href),
  );
  await kept(page);
  const before = await files(page);
  for (const address of addresses) {
    await page.goto(address);
    await expect(page.locator(".ProseMirror")).toBeVisible();
    // Long enough for the save that follows a change.
    await page.waitForTimeout(3000);
    expect(changed(before, await files(page)), address).toEqual([]);
  }
});

test("reading a spreadsheet, a presentation or a form leaves it as it was", async ({ page }) => {
  test.setTimeout(90_000);
  await seedDemoSession(page, { story: true });
  const open = async (list: string, name: RegExp, ready: Locator) => {
    await page.goto(list);
    await kept(page);
    const before = await files(page);
    await page
      .getByRole("main")
      .getByRole(list === "/slides" ? "button" : "link", { name })
      .first()
      .click();
    await expect(ready).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(3000);
    expect(changed(before, await files(page)), list).toEqual([]);
  };
  await open(
    "/sheets",
    /Lisbon costs/,
    page.locator('canvas[id^="univer-sheet-main-canvas"]').first(),
  );
  await open(
    "/slides",
    /^(Open )?Harbour Map/,
    page.getByRole("button", { name: "Present", exact: true }),
  );
  await open("/forms", /./, page.getByRole("tablist", { name: "Form" }));
});

test("a list that ends a document can still be written after", async ({ page }) => {
  await seedDemoSession(page, { story: true });
  await page.goto("/docs");
  await page.getByRole("link", { name: "Harbour Map brief", exact: true }).first().click();
  const editor = page.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  await page.keyboard.press("Control+End");
  const last = editor.locator("> *").last();
  await last.scrollIntoViewIfNeeded();
  const box = await last.boundingBox();
  if (!box) throw new Error("The document is empty");
  await page.mouse.click(box.x + 20, box.y + box.height + 12);
  await page.keyboard.type("Written after the end.");
  await expect(editor.locator("> p").last()).toHaveText("Written after the end.");
});
