// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

const BOB = "https://bob.example.org/profile#me";

async function resetDemo(page: Page) {
  await page.route("**/__share-test-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset demo</title>" }),
  );
  await page.goto("/__share-test-reset");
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
  await page.unroute("**/__share-test-reset");
}

/** Add a raw WebID with a role through the shared dialog's picker. */
async function add(page: Page, dialog: Locator, webId: string, role = "Viewer") {
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(webId);
  await picker.press("Enter");
  await dialog.getByRole("combobox", { name: "New person's role" }).click();
  await page.getByRole("option", { name: role, exact: true }).click();
  await dialog.getByRole("button", { name: "Add anyway", exact: true }).click();
}
const person = (dialog: Locator, name: string | RegExp) =>
  dialog.getByRole("listitem", { name, exact: true });
async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("shares a file as Editor, persists across reload, enables link access and removes the person", async ({
  page,
}) => {
  await resetDemo(page);
  await page.goto("/drive");
  const row = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("notes.md", { exact: true }) });
  // On phones a row click opens the preview; Space selects at every viewport.
  await row.focus();
  await row.press("Space");
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Share", exact: true })
    .click();
  let dialog = page.getByRole("dialog", { name: "Share notes.md" });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds?.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 1280);
  await add(page, dialog, BOB, "Editor");
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Editor");
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await row.focus();
  await row.press("Space");
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Share", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: "Share notes.md" });
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Editor");
  await choose(
    page,
    dialog.getByRole("combobox", { name: "General access", exact: true }),
    "Anyone with the link",
  );
  await expect(dialog.getByRole("combobox", { name: "General access role" })).toContainText(
    "Viewer",
  );
  await choose(page, person(dialog, BOB).getByRole("combobox"), "Remove access");
  await expect(person(dialog, BOB)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
});

test("the first click on Add shares with an address that was just typed", async ({ page }) => {
  await resetDemo(page);
  await page.goto("/drive");
  const row = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("notes.md", { exact: true }) });
  await row.focus();
  await row.press("Space");
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Share", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Share notes.md" });
  await dialog.getByRole("combobox", { name: "Add people", exact: true }).pressSequentially(BOB);
  const button = dialog.getByRole("button", { name: "Add", exact: true });
  const at = await button.boundingBox();
  if (!at) throw new Error("Add is not on screen");
  // One press where the button is: `click()` would wait for it, and try again if it moved.
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2, { delay: 60 });
  // The press counted: the address was looked up, and nobody answers at it.
  await dialog.getByRole("button", { name: "Add anyway", exact: true }).click();
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Viewer");
});

test("a double-click on Add takes only the person whose name was typed", async ({ page }) => {
  await resetDemo(page);
  await page.goto("/drive");
  const row = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("notes.md", { exact: true }) });
  await row.focus();
  await row.press("Space");
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Share", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Share notes.md" });
  const box = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await box.click();
  const name = (await dialog.getByRole("option").first().locator("strong").innerText()).trim();
  for (const gap of [0, 700]) {
    await box.pressSequentially(name);
    const at = await dialog.getByRole("button", { name: "Add", exact: true }).boundingBox();
    if (!at) throw new Error("Add is not on screen");
    const press = () => page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await press();
    await page.waitForTimeout(gap);
    await press();
    // The role's own menu can be what the second click opens.
    if (await page.getByRole("option", { name: "Viewer" }).isVisible())
      await page.keyboard.press("Escape");
    const chosen = dialog.getByRole("list", { name: /selected/i }).getByRole("listitem");
    await expect(chosen).toHaveCount(1);
    await expect(chosen).toContainText(name);
    await expect(dialog.getByRole("option")).toHaveCount(0);
    await chosen.getByRole("button", { name: /Remove/ }).click();
  }
});

test("shares a folder as Editor and persists the row after reopening", async ({ page }) => {
  await resetDemo(page);
  await page.goto("/drive");
  const row = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("Photos", { exact: true }) });
  const open = async () => {
    await row.focus();
    await row.press("Space");
    await page
      .getByRole("toolbar", { name: "Selection actions" })
      .getByRole("button", { name: "Share", exact: true })
      .click();
    return page.getByRole("dialog", { name: "Share Photos" });
  };
  let dialog = await open();
  await expect(dialog.getByRole("note")).toContainText(
    "have their own sharing aren't shared with people you add here",
  );
  await add(page, dialog, BOB, "Editor");
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Editor");
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.reload();
  dialog = await open();
  await expect(person(dialog, BOB).getByRole("combobox")).toContainText("Editor");
  await dialog.getByRole("button", { name: "Done" }).click();
});

test("removes access copied from the folder's default once the file has its own sharing", async ({
  page,
}) => {
  // Listed by his profile's name.
  const Seeded = "Bob Meadow";
  const Carol = "https://carol.example.org/profile#me";
  await resetDemo(page);
  await page.goto("/drive");
  const work = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("Work", { exact: true }) });
  await work.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Work", exact: true })).toBeVisible();
  const row = page
    .locator("tr[data-url]")
    .filter({ has: page.getByText("Report.pdf", { exact: true }) });
  const open = async () => {
    await row.focus();
    await row.press("Space");
    await page
      .getByRole("toolbar", { name: "Selection actions" })
      .getByRole("button", { name: "Share", exact: true })
      .click();
    return page.getByRole("dialog", { name: "Share Report.pdf" });
  };
  let dialog = await open();
  // Work/'s default gives the seeded Bob Read; it is inherited until the file is first shared.
  await expect(person(dialog, Seeded).getByRole("combobox")).toBeDisabled();
  await add(page, dialog, Carol);
  await expect(person(dialog, Carol).getByRole("combobox")).toContainText("Viewer");
  // The first share copied Bob's access into the file's own ACL, so it is now removable.
  await expect(person(dialog, Seeded).getByRole("combobox")).toBeEnabled();
  await choose(page, person(dialog, Seeded).getByRole("combobox"), "Remove access");
  await expect(person(dialog, Seeded)).toHaveCount(0);
  await expect(dialog.getByText("Sharing saved", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.reload();
  dialog = await open();
  await expect(person(dialog, Carol).getByRole("combobox")).toContainText("Viewer");
  await expect(person(dialog, Seeded)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
});
