// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { searchFor } from "./header-search";
import { saveInReach } from "./journal-bookmarks-keyboard";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.route("**/__bookmarks-test-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset demo</title>" }),
  );
  await page.goto("/__bookmarks-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod deletion blocked"));
    });
  });
  await page.unroute("**/__bookmarks-test-reset");
});
async function saved(page: Page) {
  await expect(page.locator(".bkm-save-status")).toHaveText("");
}
async function view(page: Page, name: "All" | "Unread" | "Read") {
  const narrow = (page.viewportSize()?.width ?? 1280) < 1024;
  await page
    .getByRole(narrow ? "group" : "navigation", {
      name: narrow ? "Show" : "Bookmark views",
      exact: true,
    })
    .getByRole(narrow ? "button" : "link", { name: new RegExp(`^${name}`) })
    .click();
}
/** A row's actions are in its menu at every width. */
async function rowAction(
  page: Page,
  title: string,
  action: "Mark as read" | "Mark as unread" | "Delete" | "Select" | "Edit",
) {
  const row = page.locator(".bkm-item", { has: page.getByRole("link", { name: title }) });
  await row.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
async function option(page: Page, role: "menuitem" | "menuitemradio", name: string) {
  await page.getByRole("button", { name: "Bookmark options" }).click();
  await page.getByRole(role, { name, exact: true }).click();
}

test("saves a pasted link, edits, reads, tags, imports, exports and keeps it all", async ({
  page,
}) => {
  // The site is never contacted: a request would tell it what is being saved.
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await page.getByLabel("Link to save").fill("EXAMPLE.org/garden/the-orchard-notebook #garden");
  await page.keyboard.press("Enter");
  const link = page.getByRole("link", { name: "The orchard notebook", exact: true });
  await expect(link).toBeVisible();
  await saved(page);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(link).toHaveAttribute("href", "https://example.org/garden/the-orchard-notebook");
  await page.getByRole("button", { name: "Add details", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit bookmark" });
  await editor.getByLabel("Notes", { exact: true }).fill("Remember the spring planting plan");
  await editor.getByRole("combobox", { name: "Tags" }).fill("read");
  await editor.getByRole("option", { name: "reading" }).click();
  await editor.getByRole("button", { name: "Save changes" }).click();
  await saved(page);
  await page.getByLabel("Link to save").fill("http://www.example.org/garden/the-orchard-notebook/");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("already saved this link");
  await page.getByRole("button", { name: "Show it", exact: true }).click();
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await searchFor(page, "Search bookmarks", "remember spring");
  // What was searched for stays out of the address and so out of the browser's history.
  await expect(page).toHaveURL(/\/bookmarks$/);
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await expect(page.locator(".bkm-item mark").first()).toHaveText("Remember");
  await page.getByRole("button", { name: "Clear search: remember spring" }).click();
  await rowAction(page, "The orchard notebook", "Mark as read");
  await saved(page);
  await view(page, "Unread");
  await expect(link).toHaveCount(0);
  await view(page, "Read");
  await expect(link).toBeVisible();
  await rowAction(page, "The orchard notebook", "Mark as unread");
  await saved(page);
  await view(page, "All");
  await rowAction(page, "The orchard notebook", "Select");
  const bar = page.getByRole("region", { name: "Selected bookmarks" });
  await expect(bar).toContainText("1 selected");
  await bar.getByRole("button", { name: "Add tags", exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox", { name: "Tags" }).fill("weekend");
  await page.getByRole("dialog").getByRole("button", { name: "Add tags", exact: true }).click();
  await saved(page);
  await rowAction(page, "The orchard notebook", "Delete");
  await expect(link).toHaveCount(0);
  await page
    .getByRole("listitem")
    .filter({ hasText: "Deleted 'The orchard notebook'" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await saved(page);
  await expect(link).toBeVisible();
  await option(page, "menuitemradio", "Cards");
  await expect(page.locator(".bkm-collection")).toHaveClass(/bkm-cards/);
  await option(page, "menuitem", "Import");
  await page.getByLabel("HTML, CSV or ZIP file").setInputFiles({
    name: "bookmarks.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<DL><DT><H3>Imported folder</H3><DL><DT><A HREF="HTTPS://EXAMPLE.net/imported" ADD_DATE="1700000000" TAGS="reading">An imported idea</A></DL></DL>',
    ),
  });
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("1 bookmark to import");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Import bookmarks", exact: true })
    .click();
  await saved(page);
  await expect(page.getByRole("link", { name: "An imported idea" })).toHaveAttribute(
    "href",
    "https://example.net/imported",
  );
  const download = page.waitForEvent("download");
  await option(page, "menuitem", "Export");
  expect((await download).suggestedFilename()).toBe("bookmarks.html");
  await page.reload();
  await expect(link).toBeVisible();
  await expect(page.getByRole("link", { name: "An imported idea" })).toBeVisible();
  // The layout is remembered.
  await expect(page.locator(".bkm-collection")).toHaveClass(/bkm-cards/);
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
  expect(requests.filter((url) => new URL(url).hostname.startsWith("example."))).toEqual([]);
});

test("tags combine with a view, survive reload and Back, and can be merged", async ({ page }) => {
  // The tags are in the sidebar, which narrow screens keep in a drawer.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await view(page, "Unread");
  const tags = page.getByRole("navigation", { name: "Bookmark tags" });
  await tags.getByRole("link", { name: /^weekend/ }).click();
  await expect(page.locator(".bkm-item")).toHaveCount(2);
  await tags.getByRole("link", { name: /^outdoors/ }).click();
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Unread");
  await page.goBack();
  await expect(page.locator(".bkm-item")).toHaveCount(2);
  await page.goForward();
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await page.getByRole("button", { name: "Rename outdoors", exact: true }).click();
  await page.getByLabel("New name for outdoors").fill("weekend");
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".bkm-item")).toHaveCount(3);
  await saved(page);
  await page.reload();
  await expect(page.locator(".bkm-item")).toHaveCount(3);
  await expect(tags.getByRole("link", { name: /^outdoors/ })).toHaveCount(0);
});

test("works from the keyboard and with a link pasted on the page", async ({ page }) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await page.keyboard.press("a");
  await expect(page.getByLabel("Link to save")).toBeFocused();
  await page.getByLabel("Link to save").blur();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  const second = page.getByRole("link", { name: "The stories behind everyday objects" });
  await expect(second).toBeFocused();
  await page.keyboard.press("x");
  await expect(
    page.getByRole("checkbox", { name: "Select The stories behind everyday objects" }),
  ).toBeChecked();
  await page.keyboard.press("k");
  await page.keyboard.press("e");
  await expect(page.getByRole("dialog", { name: "Edit bookmark" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Phones have no such key, and keep the box behind a button.
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await page.keyboard.press("/");
    const search = page.getByRole("combobox", { name: "Search bookmarks", exact: true });
    await expect(search).toBeFocused();
    await search.blur();
  }
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://example.net/recipes/lemon-drizzle-cake");
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true }),
    );
  });
  await expect(page.getByRole("link", { name: "Lemon drizzle cake", exact: true })).toBeVisible();
});

test("on a phone the first bookmark is near the top and its actions are in a menu", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
    locale: "en-GB",
  });
  const page = await context.newPage();
  await seedDemoSession(page);
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  expect((await page.locator(".bkm-item").first().boundingBox())?.y).toBeLessThan(290);
  await expect(page.getByRole("checkbox").first()).toBeHidden();
  const menu = page.getByRole("button", { name: "Actions for A small guide to quieter gardens" });
  expect((await menu.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await menu.tap();
  await page.getByRole("menuitem", { name: "Select", exact: true }).tap();
  await expect(page.getByRole("region", { name: "Selected bookmarks" })).toContainText(
    "1 selected",
  );
  await expect(page.getByRole("checkbox").first()).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await context.close();
});

test("keeps notes and highlights from repeated Raindrop links", async ({ page }) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await option(page, "menuitem", "Import");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("HTML, CSV or ZIP file").setInputFiles({
    name: "raindrop.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "title,url,folder,note,highlights,excerpt",
        "Sourdough loaf,https://example.org/loaf,Baking,Sunday,Fold twice,Dough",
        "Loaf,http://www.example.org/loaf/?utm_source=a,Recipes,Wednesday,Rest overnight,Slow bread",
      ].join("\n"),
    ),
  });
  await expect(dialog.getByRole("status")).toContainText("1 bookmark to import");
  await dialog.getByRole("button", { name: "Import bookmarks", exact: true }).click();
  await expect(page.locator(".bkm-item")).toHaveCount(7);
  await saved(page);
  await page.reload();
  await searchFor(page, "Search bookmarks", "Sunday overnight");
  await expect(page.locator(".bkm-item")).toHaveCount(1);
  await rowAction(page, "Sourdough loaf", "Edit");
  await expect(dialog.getByLabel("Notes", { exact: true })).toHaveValue(
    "Sunday\n\nFold twice\n\nWednesday\n\nRest overnight",
  );
  await expect(dialog.getByLabel("Description", { exact: true })).toHaveValue(
    "Dough\n\nSlow bread",
  );
  await expect(dialog.getByRole("button", { name: "Remove Baking" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Remove Recipes" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Clear search: Sunday overnight" }).click();

  const anotherFile = async () => {
    await option(page, "menuitem", "Import");
    await dialog.getByLabel("HTML, CSV or ZIP file").setInputFiles({
      name: "later.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("title,url,note\nAnother recipe,https://example.org/loaf,Use spelt"),
    });
    await expect(dialog.getByRole("status")).toContainText("1 already saved");
  };
  const copy = dialog.getByRole("checkbox", { name: /Keep different notes/ });
  const submit = dialog.getByRole("button", { name: "Import bookmarks", exact: true });
  await anotherFile();
  await expect(copy).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await copy.click();
  await submit.click();
  await expect(page.locator(".bkm-item")).toHaveCount(8);
  await saved(page);
  await page.reload();
  await expect(page.getByRole("link", { name: "Sourdough loaf", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Another recipe", exact: true })).toBeVisible();
  await anotherFile();
  await expect(copy).toHaveCount(0);
  await expect(submit).toBeDisabled();
});

test("brings links from Raindrop, narrows to one site and explains the browser button", async ({
  page,
}) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await option(page, "menuitem", "Import");
  const dialog = page.getByRole("dialog");
  const picker = page.getByLabel("HTML, CSV or ZIP file");
  await picker.setInputFiles({
    name: "holiday.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("day,cost\nMonday,3"),
  });
  await expect(dialog.getByRole("alert")).toContainText("There are no bookmarks in this file");
  await picker.setInputFiles({
    name: "raindrop.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "id,title,note,excerpt,url,folder,tags,created,cover,highlights,favorite",
        '1,Café bread,Try on Sunday,,https://loaves.example/one,Baking,"slow, weekend",2024-03-01T10:00:00Z,,Fold it twice,false',
        "2,Café bread,,,http://www.loaves.example/one/,Sundays,,2024-03-02T10:00:00Z,,,false",
        "3,Rolls,,,https://loaves.example/two,Unsorted,,2024-03-03T10:00:00Z,,,false",
      ].join("\n"),
    ),
  });
  await expect(dialog.getByRole("status")).toHaveText(
    "2 bookmarks to import. 1 repeated in the file, with their tags put together.",
  );
  await dialog.getByRole("button", { name: "Import bookmarks", exact: true }).click();
  await expect(page.locator(".bkm-item")).toHaveCount(8);
  await saved(page);
  await page.reload();
  await searchFor(page, "Search bookmarks", "cafe twice");
  const row = page.locator(".bkm-item");
  await expect(row).toHaveCount(1);
  for (const tag of ["#Baking", "#Sundays", "#slow", "#weekend"])
    await expect(row.getByRole("button", { name: tag, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear search: cafe twice" }).click();
  await page.getByRole("button", { name: "loaves.example", exact: true }).first().click();
  await expect(row).toHaveCount(2);
  await expect(page).toHaveURL(/\/bookmarks$/);
  await page.getByRole("button", { name: "Stop showing only loaves.example" }).click();
  await expect(row).toHaveCount(8);
  await option(page, "menuitem", "Save from your browser");
  await expect(dialog.getByRole("link", { name: "Save to Bookmarks" })).toHaveAttribute(
    "href",
    /^javascript:/,
  );
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
});

test("the browser button brings a page's link, title and chosen words, and waits for Save", async ({
  page,
  context,
}) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await option(page, "menuitem", "Save from your browser");
  const code = await page.getByLabel("Code for the button").inputValue();
  const reading = await context.newPage();
  await context.route("https://reading.example/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Bread &amp; butter</title><p>Fold it twice</p>",
    }),
  );
  await reading.goto("https://reading.example/bread?a=1");
  await reading.locator("p").selectText();
  const asked: string[] = [];
  context.on("request", (request) => asked.push(request.url()));
  const opening = context.waitForEvent("page");
  await reading.evaluate((source) => {
    location.href = source;
  }, code);
  const suite = await opening;
  await expect(suite.getByLabel("Link to save")).toHaveValue("https://reading.example/bread?a=1");
  await expect(suite.getByLabel("Title", { exact: true })).toHaveValue("Bread & butter");
  await expect(suite.getByLabel("Notes", { exact: true })).toHaveValue("Fold it twice");
  await expect(suite).toHaveURL(/\/bookmarks$/);
  await suite.getByRole("button", { name: "Save", exact: true }).click();
  await expect(suite.getByRole("link", { name: "Bread & butter", exact: true })).toBeVisible();
  // Neither the site nor the suite's server hears what is being saved.
  expect(asked.filter((url) => /reading\.example|bread/i.test(url))).toEqual([]);
});

test("a link shared from an Android phone's share sheet arrives ready to save", async ({
  page,
  context,
}) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
  const asked: string[] = [];
  context.on("request", (request) => asked.push(request.url()));
  // What the phone sends: many apps put the address among the words, and no address of its own.
  const [shared] = await Promise.all([
    page.waitForEvent("framenavigated"),
    page.evaluate(() => {
      const form = document.createElement("form");
      form.method = "POST";
      form.action = "/bookmarks";
      form.enctype = "multipart/form-data";
      const sent = {
        title: "A quiet page",
        text: "Look at this https://reading.example/quiet",
        url: "",
      };
      for (const [name, value] of Object.entries(sent)) {
        const field = document.createElement("input");
        field.name = name;
        field.value = value;
        form.append(field);
      }
      document.body.append(form);
      form.submit();
    }),
  ]);
  expect(shared.parentFrame()).toBeNull();
  await expect(page.getByLabel("Link to save")).toHaveValue("https://reading.example/quiet");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("A quiet page");
  await expect(page).toHaveURL(/\/bookmarks$/);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "A quiet page", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "A quiet page", exact: true })).toBeVisible();
  // The site never hears of it.
  expect(asked.filter((url) => new URL(url).host === "reading.example")).toEqual([]);
});

test("Undo remains available while its toast is hovered", async ({ page }) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await page.clock.install();
  await rowAction(page, "A small guide to quieter gardens", "Delete");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.hover();
  await page.clock.fastForward(9000);
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(
    page.getByRole("link", { name: "A small guide to quieter gardens", exact: true }),
  ).toBeVisible();
});

test("a deleted bookmark can be restored from Recently deleted, or deleted for good", async ({
  page,
}) => {
  const name = "A small guide to quieter gardens";
  const row = page.locator(".bkm-deleted", { hasText: name });
  const link = page.getByRole("link", { name, exact: true });
  /** Deletes it, and waits until Undo has gone and it has been moved. */
  const remove = async () => {
    await rowAction(page, name, "Delete");
    await expect(link).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0, {
      timeout: 15_000,
    });
    await saved(page);
  };
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await remove();
  await option(page, "menuitem", "Recently deleted");
  await expect(page).toHaveURL(/\?view=deleted$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Recently deleted");
  await expect(row).toContainText("deleted for good in 30 days");
  await page.reload();
  await expect(row).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include(".bkm-page").analyze();
  expect(violations).toEqual([]);
  await row.getByRole("button", { name: `Restore ${name}`, exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByText("Nothing deleted recently")).toBeVisible();
  await page.goto("/bookmarks");
  await expect(link).toBeVisible();
  await remove();
  await page.goto("/bookmarks?view=deleted");
  await row.getByRole("button", { name: `Delete for good: ${name}`, exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("can't be undone");
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    row.getByRole("button", { name: `Delete for good: ${name}`, exact: true }),
  ).toBeFocused();
  await row.getByRole("button", { name: `Delete for good: ${name}`, exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete for good", exact: true })
    .click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Nothing deleted recently")).toBeVisible();
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(5);
});

test("responsive light and dark views, empty search, keyboard controls and offline browsing", async ({
  page,
  context,
}) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  for (const width of [375, 768, 1280])
    for (const dark of [false, true]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark);
      await option(page, "menuitemradio", "Cards");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
          .violations,
      ).toEqual([]);
      await option(page, "menuitemradio", "List");
    }
  await searchFor(page, "Search bookmarks", "no such bookmark");
  await expect(page.getByText("No bookmarks match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await context.setOffline(true);
  await expect(page.locator(".bkm-notice")).toContainText("You're offline");
  await page.getByLabel("Link to save").fill("example.org/later");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await context.setOffline(false);
});

test("a link from the browser button is still there after signing in", async ({ page }) => {
  // Signed out: what the browser button opens first is the sign-in page.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("started")) {
      sessionStorage.setItem("started", "1");
      localStorage.setItem("suite.accounts.v1", JSON.stringify({ accounts: [], activeId: null }));
    }
  });
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.goto(
    `/bookmarks#${"add"}=https%3A%2F%2Freading.example%2Fslow-bread&title=Slow+bread&note=Fold+it`,
  );
  await expect(page).toHaveURL(/\/signin\?next=%2Fbookmarks$/);
  await page.getByRole("button", { name: /demo/i }).click();
  await expect(page).toHaveURL(/\/bookmarks$/);
  await expect(page.getByLabel("Link to save")).toHaveValue("https://reading.example/slow-bread");
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Slow bread");
  // Nothing is saved until the person says so, and no server heard of the link.
  await expect(page.getByRole("link", { name: "Slow bread", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Slow bread", exact: true })).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(page.getByRole("link", { name: "Slow bread", exact: true })).toBeVisible();
  await expect(page.getByLabel("Link to save")).toHaveValue("");
  expect(asked.filter((url) => /reading\.example|slow-bread/i.test(url))).toEqual([]);
});

test("one press saves the link that was copied, and a wrong one is explained at the box", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  const copy = (text: string) =>
    page.evaluate((value) => navigator.clipboard.writeText(value), text);
  const paste = page.getByRole("button", { name: "Paste and save the link you copied" });
  await copy("https://example.net/recipes/lemon-drizzle-cake");
  await paste.click();
  const added = page.locator(".bkm-item").filter({ hasText: "Lemon drizzle cake" });
  await expect(added).toBeVisible();
  await expect(added.locator("time")).toHaveText(/now|seconds? ago|minutes? ago/);
  await saved(page);
  await copy("not something to save");
  await paste.click();
  const box = page.getByLabel("Link to save");
  await expect(box).toBeFocused();
  await expect(box).toHaveAccessibleDescription(/^What you copied isn't a link\..*Add tags after/);
  await expect(page.locator("main")).not.toContainText("not something to save");
  await box.fill("two words");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(box).toBeFocused();
  await expect(box).toHaveAccessibleDescription(/^That doesn't look like a link/);
  await page.reload();
  await expect(added).toBeVisible();
});

test("a search made far down a long list starts at its first result", async ({ page }) => {
  await page.goto("/bookmarks");
  await expect(page.locator(".bkm-item")).toHaveCount(6);
  await option(page, "menuitem", "Import");
  const days = Array.from({ length: 50 }, (_, day) => new Date(Date.UTC(2024, 0, day + 1)));
  await page.getByLabel("HTML, CSV or ZIP file").setInputFiles({
    name: "raindrop.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "id,title,note,excerpt,url,folder,tags,created,cover,highlights,favorite",
        ...days.map(
          (day, at) =>
            `${at},Rye ${at + 1},,,https://loaves.example/${at},Unsorted,,${day.toISOString()},,,false`,
        ),
      ].join("\n"),
    ),
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Import bookmarks", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await saved(page);
  await page.locator(".bkm-item").nth(35).scrollIntoViewIfNeeded();
  const top = () => page.locator("#main-content").evaluate((main) => main.scrollTop);
  expect(await top()).toBeGreaterThan(1000);
  await searchFor(page, "Search bookmarks", "rye");
  await expect(page.locator(".bkm-item").first()).toContainText("Rye 50");
  await expect(page.locator(".bkm-item").first()).toBeInViewport();
  expect(await top()).toBe(0);
});

test.describe("Editing", () => {
  test.use({ hasTouch: true });

  test("recovers an unfinished bookmark edit after reload without sending it", async ({ page }) => {
    await page.goto("/bookmarks");
    await expect(page.locator(".bkm-item")).toHaveCount(6);
    const link = page.getByLabel("Link to save");
    await link.fill("example.org/a-new-garden");
    await link.press("Enter");
    await expect(page.getByRole("link", { name: "A new garden", exact: true })).toBeVisible();
    await saved(page);
    await rowAction(page, "A new garden", "Edit");
    const dialog = page.getByRole("dialog", { name: "Edit bookmark" });
    const notes = dialog.getByLabel("Notes", { exact: true });
    await notes.fill("Save the seeds.\nKeep some for May.");
    await dialog.getByLabel("Title", { exact: true }).fill("The seed box");
    await dialog.getByRole("combobox", { name: "Tags" }).fill("seeds");
    page.once("dialog", (question) => question.accept());
    await page.reload();
    await expect(page.getByRole("link", { name: "A new garden", exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
    const resume = page.getByRole("button", { name: "Continue editing" });
    await resume.click();
    await expect(notes).toHaveValue("Save the seeds.\nKeep some for May.");
    await expect(dialog.getByRole("combobox", { name: "Tags" })).toHaveValue("seeds");
    await saveInReach(
      page,
      [notes, dialog.getByLabel("URL", { exact: true })],
      dialog.getByRole("button", { name: "Save changes", exact: true }),
    );
    await expect(dialog).toBeHidden();
    await saved(page);
    await page.reload();
    await rowAction(page, "The seed box", "Edit");
    await expect(notes).toHaveValue("Save the seeds.\nKeep some for May.");
    await expect(dialog.getByRole("button", { name: "Remove seeds" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(resume).toHaveCount(0);
  });

  test("keeps Save changes above the keyboard and preserves the notes on reload", async ({
    page,
  }) => {
    await page.goto("/bookmarks");
    await expect(page.locator(".bkm-item")).toHaveCount(6);
    const row = page.locator(".bkm-item", { hasText: "A small guide to quieter gardens" });
    await row.getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Edit bookmark" });
    const notes = dialog.getByLabel("Notes", { exact: true });
    const save = dialog.getByRole("button", { name: "Save changes", exact: true });
    await notes.fill("Plant the bluebells beside the path.");
    await saveInReach(page, [notes, dialog.getByLabel("URL", { exact: true })], save);
    await expect(dialog).toBeHidden();
    await saved(page);
    await page.reload();
    await row.getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    await expect(notes).toHaveValue("Plant the bluebells beside the path.");
  });
});
