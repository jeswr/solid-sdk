// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { fadedIn } from "./axe-results";
import { seedDemoSession } from "./demo-session";
import { editSavedPod, savedSnapshot } from "./demo-storage";
import { capture, demo } from "./forms-publish";
import { historySettled } from "./history";

test.beforeEach(demo);
async function checkPage(page: Page, separateFrames = false) {
  const builder = new AxeBuilder({ page });
  if (separateFrames) builder.setLegacyMode(true).options({ iframes: false });
  const result = await builder.analyze();
  expect(
    result.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function audit(page: Page) {
  await fadedIn(page);
  const preview = page.getByRole("dialog").locator('iframe[sandbox="allow-same-origin"]');
  if (!(await preview.count())) return checkPage(page);

  // The preview sandbox blocks timers used by axe. Check the dialog in place and
  // run the same rules on the rendered document at the frame's actual size.
  const { html, width, height } = await preview.evaluate((frame: HTMLIFrameElement) => {
    if (!frame.contentDocument) throw new Error("The preview is not ready");
    return {
      html: frame.contentDocument.documentElement.outerHTML,
      width: frame.clientWidth,
      height: frame.clientHeight,
    };
  });
  expect(html).not.toMatch(/<script/i);
  await checkPage(page, true);
  const copy = await page.context().newPage();
  try {
    await copy.setViewportSize({ width, height });
    const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;
    await copy.setContent(`<!doctype html>${html.replace("<head>", `<head>${policy}`)}`);
    await checkPage(copy);
  } finally {
    await copy.close();
  }
}
const button = (page: Page | Locator, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const title = (page: Page) => page.getByRole("textbox", { name: "Title", exact: true });
const text = (page: Page) => page.getByRole("textbox", { name: "Text", exact: true });
const saved = (page: Page) => expect(page.locator(".pub-save-state")).toHaveText("Saved");
const preview = (page: Page) =>
  page.frameLocator('iframe[title="Your site as readers will see it"]');
const site = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
/** The first paint waits for code and storage, which a busy machine can hold up; nothing later does. */
async function open(page: Page, path?: string) {
  await (path ? page.goto(path) : page.reload());
  await expect(
    page.getByRole("main").getByRole("heading", { level: 1 }).or(title(page)).first(),
  ).toBeVisible({ timeout: 30_000 });
}
/** Phones keep Preview in the menu, so that the header is one row. */
async function openPreview(page: Page) {
  if (!(await button(page, "Preview").isVisible())) {
    await button(page, "More").click();
    await page.getByRole("menuitem", { name: "Preview", exact: true }).click();
  } else await button(page, "Preview").click();
}
async function createSite(page: Page, name: string, look?: string) {
  await open(page, "/publish");
  await button(page, "New site").click();
  const create = page.getByRole("dialog", { name: "Create a site" });
  await create.getByLabel("Site name", { exact: true }).fill(name);
  if (look) await create.getByRole("radio", { name: new RegExp(look) }).check();
  await button(create, "Create site").click();
  await expect(site(page, name)).toBeVisible();
}
/** A real PNG drawn by the browser, larger than Publish keeps. */
async function picture(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400;
    canvas.height = 1200;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.fillStyle = "seagreen";
    context.fillRect(0, 0, 2400, 1200);
    return canvas.toDataURL("image/png").split(",")[1] as string;
  });
  return { name: "hill.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}
/** What a reader's browser is told about a page: the head that chats and search engines read. */
const shared = (page: Page) =>
  preview(page)
    .locator("head")
    .evaluate((head) =>
      Object.fromEntries(
        [...head.querySelectorAll("meta[property], meta[name]")].map((meta) => [
          meta.getAttribute("property") ?? meta.getAttribute("name"),
          (meta.getAttribute("content") ?? "").slice(0, 200),
        ]),
      ),
    );
const addPicture = async (page: Page) =>
  page.getByLabel("Choose pictures", { exact: true }).setInputFiles(await picture(page));

// The picture stays selected so that it can be described, and the next letter took its place.
test("words typed after adding a picture go under it", async ({ page }) => {
  await createSite(page, "Pictures and words");
  await button(page, "Start writing").click();
  await title(page).fill("A hill");
  await title(page).press("Enter");
  await page.keyboard.type("Above");
  await addPicture(page);
  await expect(text(page).locator("img")).toBeVisible();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type("Below");
  await expect(text(page).locator("img")).toBeVisible();
  await expect(
    text(page)
      .locator("p")
      .filter({ hasText: /^(Above|Below)$/ }),
  ).toHaveText(["Above", "Below"]);
});

test("goes from nothing to a published post with a picture, then updates and unpublishes it", async ({
  page,
}) => {
  await open(page, "/publish");
  await expect(site(page, "Sites")).toBeVisible();
  await expect(page.getByRole("link", { name: "The little field journal" }).last()).toBeVisible();
  await audit(page);
  await button(page, "New site").click();
  await audit(page);
  await page.keyboard.press("Escape");
  await createSite(page, "A small green notebook", "Garden");
  await expect(page.getByText("Only you can see this site.", { exact: false })).toBeVisible();
  await audit(page);

  await button(page, "Start writing").click();
  await title(page).fill("An autumn walk");
  await title(page).press("Enter");
  await page.keyboard.type("The leaves were ");
  // A phone's header stays one row, whatever it has to say.
  if ((page.viewportSize()?.width ?? 0) < 768)
    expect((await page.locator(".suite-topbar").boundingBox())?.height).toBeLessThan(72);
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("golden");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type(". <script>window.evil=true</script>");
  await page.keyboard.press("Enter");
  await addPicture(page);
  await page.getByLabel("Description", { exact: true }).fill("A green hill");
  await saved(page);
  await audit(page);

  // Everything is in storage: a reload brings all of it back, at the same address.
  await open(page);
  await expect(title(page)).toHaveValue("An autumn walk");
  await expect(text(page).locator("strong")).toHaveText("golden");
  await expect(page.getByLabel("Description", { exact: true })).toHaveValue("A green hill");
  // Kept at the size a page needs.
  const shown = page.getByRole("img", { name: "A green hill" });
  await expect(shown).toBeVisible();
  expect(await shown.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(2000);

  await openPreview(page);
  await expect(
    preview(page).getByRole("heading", { name: "An autumn walk", exact: true }),
  ).toBeVisible();
  await expect(preview(page).locator("strong")).toHaveText("golden");
  await expect(preview(page).getByRole("img", { name: "A green hill" })).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );
  const frame = page.locator('iframe[title="Your site as readers will see it"]');
  // Beside allow-same-origin, allow-scripts would undo the sandbox.
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  expect(await frame.getAttribute("srcdoc")).not.toMatch(/<script/i);
  await preview(page).getByRole("link", { name: "Home" }).click();
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText(
    "A small green notebook",
  );
  await button(page, "Close preview").click();

  await button(page, "Publish").click();
  const ask = page.getByRole("dialog", { name: "Publish “An autumn walk”?" });
  await expect(ask).toContainText("This post and its picture");
  await expect(ask).toContainText("The front page of A small green notebook");
  await audit(page);
  await button(ask, "Publish now").click();
  const done = page.getByRole("dialog", { name: "“An autumn walk” is live" });
  await expect(done).toContainText("public/sites/a-small-green-notebook/an-autumn-walk/");
  await audit(page);
  await button(done, "Keep writing").click();
  await expect(button(page, "Update")).toBeDisabled();

  await text(page).locator("p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" And cold.");
  await expect(page.getByText("Unpublished changes", { exact: true })).toBeVisible();
  await saved(page);
  await open(page);
  await expect(text(page)).toContainText("And cold.");
  await button(page, "Update").click();
  await expect(page.getByText("Your page is up to date.", { exact: true })).toBeVisible();
  await expect(button(page, "Update")).toBeDisabled();

  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Unpublish", exact: true }).click();
  await button(page.getByRole("alertdialog"), "Unpublish").click();
  await expect(button(page, "Publish")).toBeEnabled();
  await button(page, "Back to A small green notebook").click();
  await expect(page.getByRole("region", { name: "Drafts" })).toContainText("An autumn walk");
  await expect(page.getByText("Only you can see this site.", { exact: false })).toBeVisible();
});

test("the address names the open site and page, so reload, Back and a lost page all work", async ({
  page,
}) => {
  await open(page, "/publish");
  await page.getByRole("link", { name: "The little field journal" }).last().click();
  await expect(page).toHaveURL(/\/publish\?site=field-journal$/);
  await page.getByRole("link", { name: "A slower Sunday", exact: true }).click();
  await expect(title(page)).toHaveValue("A slower Sunday");
  await expect(page).toHaveURL(/site=field-journal&page=/);
  await open(page);
  await expect(title(page)).toHaveValue("A slower Sunday");
  // Looking at a page changes nothing about it.
  await expect(button(page, "Update")).toBeDisabled();
  await page.goBack();
  await expect(site(page, "The little field journal")).toBeVisible();
  await audit(page);
  await page.goBack();
  await expect(site(page, "Sites")).toBeVisible();
  await open(page, "/publish?site=field-journal&page=not-here");
  await expect(site(page, "This isn't here")).toBeVisible();
  await button(page, "Go to The little field journal").click();
  await expect(site(page, "The little field journal")).toBeVisible();
});

test("an empty new post leaves nothing behind", async ({ page }) => {
  await open(page, "/publish?site=field-journal");
  await button(page, "New post").click();
  await expect(title(page)).toHaveValue("");
  await button(page, "Publish").click();
  await expect(page.getByText("Give it a title first.")).toBeVisible();
  await button(page, "Back to The little field journal").click();
  await expect(page.getByRole("region", { name: "Drafts" }).getByRole("listitem")).toHaveCount(1);
});

test("what is deleted goes to Trash, and comes back by Undo or from there", async ({ page }) => {
  test.slow();
  await open(page, "/publish?site=field-journal");
  const entry = (name: string) => page.getByRole("link", { name, exact: true });
  const remove = async (name: string) => {
    await button(page, `More for ${name}`).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(entry(name)).toHaveCount(0);
    await expect(page.getByText(`Deleted “${name}”`)).toBeVisible();
  };
  const trash = async () => {
    if ((page.viewportSize()?.width ?? 0) < 768) await button(page, "Toggle sidebar").click();
    await page.getByRole("link", { name: "Trash", exact: true }).click();
    await expect(site(page, "Trash")).toBeVisible();
  };
  const draft = "A winter window box";
  await remove(draft);
  await button(page, "Undo").click();
  await expect(entry(draft)).toBeVisible();
  // A published post is public again after Undo, and a private draft from Trash.
  const posts = page.getByRole("region", { name: "Posts" });
  const post = (await posts.getByRole("listitem").first().getByRole("link").textContent()) ?? "";
  await remove(post);
  await button(page, "Undo").click();
  await expect(posts.getByRole("link", { name: post, exact: true })).toBeVisible();
  await expect(page.getByText(`“${post}” is back`)).toBeVisible();
  await remove(post);
  await trash();
  await audit(page);
  await capture(page, "trash-page");
  await button(page, `Restore ${post}`).click();
  await expect(page.getByText("Trash is empty")).toBeVisible();
  await open(page, "/publish?site=field-journal");
  await expect(
    page.getByRole("region", { name: "Drafts" }).getByRole("link", { name: post, exact: true }),
  ).toBeVisible();

  // Its old address says where a deleted page is, and there it can be deleted for good.
  await entry(draft).click();
  await expect(title(page)).toHaveValue(draft);
  const address = page.url();
  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(site(page, "The little field journal")).toBeVisible();
  await expect(page.getByText(`Deleted “${draft}”`)).toBeVisible();
  await open(page, address);
  await expect(site(page, "This is in Trash")).toBeVisible();
  await button(page, "Open Trash").click();
  await button(page, `Delete forever: ${draft}`).click();
  await audit(page);
  await capture(page, "trash-forever");
  await button(page.getByRole("alertdialog"), "Delete forever").click();
  await expect(page.getByText(`Deleted “${draft}” for good`)).toBeVisible();
  await expect(site(page, "Trash")).toBeFocused();
  await open(page, address);
  await expect(site(page, "This isn't here")).toBeVisible();
});

test("a deleted site comes back closed, and opens when its author says so", async ({ page }) => {
  test.slow();
  await open(page, "/publish?site=field-journal");
  await button(page, "More for this site").click();
  await page.getByRole("menuitem", { name: "Delete site", exact: true }).click();
  await expect(site(page, "Sites")).toBeVisible();
  await expect(page.getByText("Deleted “The little field journal”")).toBeVisible();
  await open(page, "/publish?view=trash");
  await expect(button(page, "Restore The little field journal")).toBeVisible();
  await expect(page.getByText(/at least 30 days/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Trash" })).toContainText("Site · Deleted");
  await capture(page, "trash-site");
  await button(page, "Restore The little field journal").click();
  await button(page, "Open").click();
  await expect(page.getByText("Nobody else can read this site now.")).toBeVisible();
  await audit(page);
  await button(page, "Make it public again").click();
  await expect(page.getByText("Your site is public again.")).toBeVisible();
  await expect(page.getByText("Nobody else can read this site now.")).toHaveCount(0);
});

test("changes the look, adds and orders pages, and deletes them", async ({ page }) => {
  test.slow();
  await open(page, "/publish?site=field-journal");
  await button(page, "Settings").click();
  const settings = page.getByRole("dialog", { name: "Site settings" });
  await settings.getByRole("radio", { name: /Garden/ }).check();
  await audit(page);
  await settings.getByLabel("Tagline", { exact: true }).fill("Now in green.");
  await settings.getByRole("combobox", { name: "Language", exact: true }).click();
  await page.getByRole("option", { name: "Welsh", exact: true }).click();
  await button(settings, "Save settings").click();
  await expect(page.getByText("Now in green.", { exact: true })).toBeVisible();

  await button(page, "New page").click();
  await title(page).fill("Contact");
  await title(page).press("Enter");
  await page.keyboard.type("Write to me.");
  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await button(page, "Go to the site").click();
  const pages = page.getByRole("region", { name: "Pages" });
  await expect(pages.getByRole("listitem")).toHaveCount(2);
  await button(pages, "Move Contact up").click();
  await expect(pages.getByRole("listitem").first()).toContainText("Contact");
  await expect(page.getByText("Updating your public site…")).toHaveCount(0);
  await open(page);
  await expect(pages.getByRole("listitem").first()).toContainText("Contact");

  await button(page, "More for Contact").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(pages.getByRole("listitem")).toHaveCount(1);
  await button(page, "More for this site").click();
  await page.getByRole("menuitem", { name: "Delete site", exact: true }).click();
  await expect(site(page, "Sites")).toBeVisible();
  await expect(page.getByText("Deleted “The little field journal”")).toBeVisible();
  await expect(page.getByRole("link", { name: "The little field journal" })).toHaveCount(0);
});

test("the first key after choosing Heading goes into the heading", async ({ page }) => {
  await createSite(page, "Day trips");
  await button(page, "New post").click();
  await title(page).fill("Walks");
  await text(page).click();
  await button(page, /^Text style/).click();
  const heading = page.getByRole("menuitem", { name: "Heading", exact: true });
  await heading.focus();
  // The first letter arrives before any timer or animation frame can return focus.
  await page.clock.install();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await page.keyboard.press("Enter");
  await page.keyboard.type("P");
  await page.clock.resume();
  await page.keyboard.type("lans");
  await expect(text(page).getByRole("heading")).toHaveText("Plans");
  await expect(text(page)).toBeFocused();
  await saved(page);
  await open(page);
  await expect(text(page).getByRole("heading")).toHaveText("Plans");
  const style = button(page, /^Text style/);
  await style.click();
  await page.keyboard.press("Escape");
  await expect(style).toBeFocused();
  await text(page).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await style.click();
  await page.getByRole("menuitem", { name: "Subheading", exact: true }).click();
  await page.keyboard.type("Dates");
  await expect(text(page).getByRole("heading", { level: 3 })).toHaveText("Dates");
});

test("writes with the toolbar, links, pasted Markdown and pasted pages", async ({ page }) => {
  await createSite(page, "Paste board");
  await button(page, "New post").click();
  await title(page).fill("Pasted");
  await text(page).click();
  await button(page, /^Text style/).click();
  await page.getByRole("menuitem", { name: "Heading", exact: true }).click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type("Plans");
  await page.keyboard.press("Enter");
  await button(page, "Bulleted list").click();
  await page.keyboard.type("One");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Link to", { exact: true }).fill("not a link");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Enter a web address" })).toBeVisible();
  await page.getByLabel("Link to", { exact: true }).fill("example.org");
  await page.keyboard.press("Enter");
  await expect(text(page).getByRole("link", { name: "example.org" })).toHaveAttribute(
    "href",
    "https://example.org/",
  );
  const paste = (type: string, value: string) =>
    text(page).evaluate(
      (element, [kind, content]) => {
        const data = new DataTransfer();
        data.setData(kind as string, content as string);
        element.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      [type, value],
    );
  await page.keyboard.press("Enter");
  await paste("text/plain", "## From another blog\n\nIt was **fine**.");
  await expect(text(page).getByRole("heading", { name: "From another blog" })).toBeVisible();
  await expect(text(page).locator("strong")).toHaveText("fine");
  await paste("text/html", '<p>Seen <img src="https://tracker.example/p.png"> here</p>');
  await expect(page.getByText("Pictures from another website", { exact: false })).toBeVisible();
  await expect(text(page).locator("img")).toHaveCount(0);
  await saved(page);
  await open(page);
  await expect(text(page).getByRole("heading")).toHaveText(["Plans", "From another blog"]);
  await expect(text(page).getByRole("listitem")).toHaveText(["One"]);
  await expect(text(page)).toContainText("Seen here");
});

test("sets the address, summary, tags, date and cover beside the writing", async ({ page }) => {
  await createSite(page, "Details matter");
  await button(page, "New post").click();
  await title(page).fill("Hens");
  await button(page, "Toggle details pane").click();
  const slug = page.getByLabel("Web address", { exact: true });
  await expect(slug).toHaveValue("hens");
  await slug.fill("Our Hens");
  await expect(page.getByText("small letters, numbers and single hyphens")).toBeVisible();
  await slug.fill("our-hens");
  await page.getByLabel("Summary", { exact: true }).fill("Four of them.");
  const tags = page.getByLabel("Tags", { exact: true });
  await tags.fill("birds");
  await tags.press("Enter");
  await tags.fill("garden");
  await tags.press("Enter");
  await page.getByLabel("Date", { exact: true }).fill("2026-05-04");
  await page
    .getByLabel("Choose a cover picture", { exact: true })
    .setInputFiles(await picture(page));
  await expect(page.getByRole("img", { name: "The cover" })).toBeVisible();
  await audit(page);
  await page.waitForTimeout(1500);
  await open(page);
  await expect(title(page)).toHaveValue("Hens");
  await saved(page);
  await button(page, "Toggle details pane").click();
  await expect(slug).toHaveValue("our-hens");
  await expect(page.getByLabel("Summary", { exact: true })).toHaveValue("Four of them.");
  await expect(button(page, "Remove tag birds")).toBeVisible();
  await expect(button(page, "Remove tag garden")).toBeVisible();
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("2026-05-04");
  await expect(page.getByRole("img", { name: "The cover" })).toBeVisible();
});

test("keeps writing on this device while offline and saves it after reconnecting", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => sessionStorage.getItem("publish-offline") !== "1",
    });
  });
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A winter window box", exact: true }).click();
  await expect(title(page)).toHaveValue("A winter window box");
  await page.evaluate(() => {
    sessionStorage.setItem("publish-offline", "1");
    dispatchEvent(new Event("offline"));
  });
  await text(page).locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Written while offline.");
  await expect(
    page.getByText("Your writing is kept on this device", { exact: false }),
  ).toBeVisible();
  await expect(button(page, "Publish")).toBeDisabled();
  await page.evaluate(() => {
    sessionStorage.removeItem("publish-offline");
    dispatchEvent(new Event("online"));
  });
  await saved(page);
  await button(page, "Back to The little field journal").click();
  await page.getByRole("link", { name: "A winter window box", exact: true }).click();
  await expect(text(page)).toContainText("Written while offline.");
  await audit(page);
});

test("every size of screen has one button in view for a new site and a new post", async ({
  page,
}) => {
  for (const [width, height] of [
    [1280, 900],
    [1024, 768],
    [820, 1180],
    [768, 1024],
    [600, 960],
    [375, 812],
  ] as const) {
    await page.setViewportSize({ width, height });
    await open(page, "/publish");
    await expect(button(page, "New site"), `${width}`).toHaveCount(1);
    await expect(button(page, "New site"), `${width}`).toBeInViewport({ ratio: 1 });
    await open(page, "/publish?site=field-journal");
    await expect(button(page, "New post"), `${width}`).toHaveCount(1);
    await expect(button(page, "New post"), `${width}`).toBeInViewport({ ratio: 1 });
  }
  await button(page, "New post").click();
  await expect(title(page)).toBeFocused();
});

test("a site of pages alone opens on its first page, with a table readers can use", async ({
  page,
}) => {
  await createSite(page, "Village hall");
  await button(page, "New page").click();
  await title(page).fill("Opening hours");
  await title(page).press("Enter");
  // Words that are selected stay, and the table follows them.
  await page.keyboard.type("When we are open:");
  await page.keyboard.press("Shift+Home");
  await button(page, "Table").click();
  await expect(text(page)).toContainText("When we are open:");
  // The table starts with its headings, and Tab goes from cell to cell and on to a new row.
  const table = text(page).getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(3);
  for (const words of ["Day", "From", "To", "Monday", "9:00", "17:00"]) {
    await page.keyboard.type(words);
    await page.keyboard.press("Tab");
  }
  await expect(table.getByRole("columnheader")).toHaveText(["Day", "From", "To"]);
  await button(page, "Change table").click();
  await audit(page);
  await page.getByRole("menuitem", { name: "Delete row", exact: true }).click();
  await expect(table.getByRole("row")).toHaveCount(2);
  await saved(page);
  await audit(page);
  await open(page);
  await expect(table.getByRole("cell")).toHaveText(["Monday", "9:00", "17:00"]);
  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await button(page, "Go to the site").click();
  const card = page.getByRole("region", { name: "Pages" }).getByRole("listitem");
  await expect(card).toContainText("front page");
  await button(page, "Preview Village hall").click();
  await expect(preview(page).getByRole("heading", { name: "Opening hours" })).toBeVisible();
  await expect(preview(page).getByRole("cell", { name: "17:00", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Preview Village hall")).toBeFocused();
  await historySettled(page);
  await open(page);

  // The next page can start from this one, and stays private until it is published.
  await button(page, "More for Opening hours").click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await button(page, "Open").click();
  await expect(title(page)).toHaveValue("Copy of Opening hours");
  await expect(table.getByRole("cell").first()).toHaveText("Monday");
  await expect(button(page, "Publish")).toBeEnabled();
  await button(page, "Back to Village hall").click();
  await expect(
    page.getByRole("region", { name: "Drafts" }).getByRole("link", {
      name: "Copy of Opening hours",
      exact: true,
    }),
  ).toBeVisible();
  await audit(page);
});

// Such a site used to open with "There are no posts to read yet."
test("a site of pages opens with its first page, and takes changes after it is published", async ({
  page,
}) => {
  test.slow();
  await createSite(page, "Rowan and Son", "Paper");
  await button(page, "New page").click();
  await title(page).fill("Hand-built boats");
  await title(page).press("Enter");
  await page.keyboard.type("We build small wooden boats.");
  // Chosen together, pictures stand side by side.
  await page
    .getByLabel("Choose pictures", { exact: true })
    .setInputFiles([await picture(page), { ...(await picture(page)), name: "two.png" }]);
  await expect(text(page).locator("img")).toHaveCount(2);
  const [one, two] = await Promise.all(
    [0, 1].map(async (n) => await text(page).locator("img").nth(n).boundingBox()),
  );
  expect(Math.abs((one?.y ?? 0) - (two?.y ?? 99))).toBeLessThan(2);
  await audit(page);
  await saved(page);

  await button(page, "Publish").click();
  const ask = page.getByRole("dialog", { name: "Publish “Hand-built boats”?" });
  await expect(ask).toContainText(
    "The front page of Rowan and Son, which will be this page until you publish a post",
  );
  await button(ask, "Publish now").click();
  await button(page, "Go to the site").click();
  await expect(page.getByRole("region", { name: "Pages" })).toContainText("Your front page");
  const view = page.locator(".pub-actions").getByRole("button", { name: "View site" });
  await view.click();
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("Hand-built boats");
  await expect(preview(page).locator(".row figure")).toHaveCount(2);
  const about = await shared(page);
  expect(about["og:title"]).toBe("Rowan and Son");
  expect(about["og:description"]).toBe("We build small wooden boats.");
  expect(about["og:image"]).toBeTruthy();
  expect(about["twitter:card"]).toBe("summary_large_image");
  // On a phone it fits, and pictures keep to the page.
  const phone = button(page, "Phone");
  if (await phone.isVisible()) await phone.click();
  expect(
    await preview(page)
      .locator("html")
      .evaluate((html) => html.scrollWidth <= html.clientWidth),
  ).toBe(true);
  await button(page, "Close preview").click();

  // A change is private until Update, and Preview shows it before then.
  await page.getByRole("link", { name: "Hand-built boats", exact: true }).click();
  await title(page).fill("Boats made by hand");
  await saved(page);
  await openPreview(page);
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("Boats made by hand");
  await button(page, "Close preview").click();
  await button(page, "Back to Rowan and Son").click();
  await expect(page.getByText("Unpublished changes", { exact: true })).toBeVisible();
  await view.click();
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("Hand-built boats");
  await button(page, "Close preview").click();
  await page.getByRole("link", { name: "Boats made by hand", exact: true }).click();
  await button(page, "Update").click();
  await expect(page.getByText("Your page is up to date.", { exact: true })).toBeVisible();

  // The first post takes over the front page, and the page moves into the menu.
  await button(page, "Back to Rowan and Son").click();
  await page.locator(".pub-fab, .pub-sidebar button").filter({ visible: true }).first().click();
  await title(page).fill("Launch day");
  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await button(page, "Go to the site").click();
  await view.click();
  await expect(preview(page).getByRole("heading", { level: 2, name: "Launch day" })).toBeVisible();
  await preview(page).getByRole("link", { name: "Boats made by hand" }).click();
  await expect(preview(page).getByRole("heading", { level: 1 })).toHaveText("Boats made by hand");
});

test("puts words side by side, one under the other on a phone, and takes them apart", async ({
  page,
}) => {
  await createSite(page, "Two sides");
  await button(page, "New page").click();
  await title(page).fill("What we do");
  await title(page).press("Enter");
  await page.keyboard.type("We do two things.");
  await button(page, "Columns").click();
  await page.keyboard.type("Building");
  await button(page, "Change columns").click();
  await audit(page);
  await page.getByRole("menuitem", { name: "Add a column after this one", exact: true }).click();
  const columns = text(page).locator("[data-column]");
  await expect(columns).toHaveCount(3);
  await page.keyboard.type("Mending");
  // Backspace leaves the other columns alone, and the third is deleted from its menu.
  await columns.nth(2).click();
  await page.keyboard.press("Backspace");
  await expect(columns).toHaveCount(3);
  await button(page, "Change columns").click();
  await page.getByRole("menuitem", { name: "Delete this column", exact: true }).click();
  await expect(columns).toHaveText(["Building", "Mending"]);
  // Deleting from the text on either side goes into the columns and takes no words along.
  await text(page).locator(":scope > p").last().click();
  await page.keyboard.type("Come and see.");
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("!");
  await expect(columns).toHaveText(["Building", "Mending!"]);
  await page.keyboard.press("Backspace");
  await text(page).getByText("We do two things.").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Delete");
  await page.keyboard.type("A");
  await expect(columns).toHaveText(["ABuilding", "Mending"]);
  await page.keyboard.press("Backspace");
  await expect(text(page).locator(":scope > p").last()).toHaveText("Come and see.");
  await saved(page);
  await audit(page);
  await open(page);
  await expect(columns).toHaveText(["Building", "Mending"]);

  await openPreview(page);
  const words = (name: string) => preview(page).getByText(name, { exact: true });
  const places = async () => [
    await words("Building").boundingBox(),
    await words("Mending").boundingBox(),
  ];
  // A tablet has the room as well.
  if ((page.viewportSize()?.width ?? 0) >= 700) {
    const [left, right] = await places();
    expect(Math.abs((left?.y ?? 0) - (right?.y ?? 99))).toBeLessThan(2);
    expect(right?.x).toBeGreaterThan(left?.x ?? 0);
    await button(page, "Phone").click();
  }
  await expect
    .poll(async () => {
      const [first, second] = await places();
      return (second?.y ?? 0) > (first?.y ?? 0) && first?.x === second?.x;
    })
    .toBe(true);
  await button(page, "Close preview").click();

  await columns.first().click();
  await button(page, "Change columns").click();
  await page.getByRole("menuitem", { name: "Put everything in one column", exact: true }).click();
  await expect(columns).toHaveCount(0);
  await expect(text(page)).toContainText("Mending");
});

test("a picture can leave the ones beside it, by keyboard, and keeps its place", async ({
  page,
}) => {
  await createSite(page, "Side by side");
  await button(page, "New post").click();
  await title(page).fill("Pictures");
  await page
    .getByLabel("Choose pictures", { exact: true })
    .setInputFiles([await picture(page), { ...(await picture(page)), name: "two.png" }]);
  await expect(text(page).locator("img")).toHaveCount(2);
  const beside = button(page, "Next to the picture before");
  await expect(beside).toHaveCount(1);
  // Even as the first thing on the page they line up, and their buttons fit on the picture.
  const box = (n: number) => text(page).locator("img").nth(n).boundingBox();
  expect(Math.abs(((await box(0))?.y ?? 0) - ((await box(1))?.y ?? 99))).toBeLessThan(2);
  const second = await box(1);
  for (const tool of await button(page, "Use as cover").all()) {
    const at = await tool.boundingBox();
    const holder = (at?.x ?? 0) >= (second?.x ?? 0) - 1 ? second : await box(0);
    expect(at?.x).toBeGreaterThanOrEqual(holder?.x ?? 0);
  }
  await expect(beside).toHaveAttribute("aria-pressed", "true");
  await beside.press("Enter");
  await expect(beside).toHaveAttribute("aria-pressed", "false");
  expect((await box(1))?.y).toBeGreaterThan((await box(0))?.y ?? 0);
  await saved(page);
  await open(page);
  await expect(beside).toHaveAttribute("aria-pressed", "false");
  await beside.click();
  await saved(page);
  await openPreview(page);
  await expect(preview(page).locator(".row figure")).toHaveCount(2);
});

test("keeps the first character typed immediately after choosing a text style", async ({
  page,
}) => {
  await createSite(page, "Orchard");
  await button(page, "New page").click();
  await title(page).fill("Working outdoors");
  await text(page).click();
  await button(page, /^Text style/).click();
  await page.getByRole("menuitem", { name: "Heading", exact: true }).click();
  await page.keyboard.type("Spring");
  await expect(text(page).getByRole("heading", { level: 2 })).toHaveText("Spring");
  await page.keyboard.press("Enter");
  await button(page, /^Text style/).press("Enter");
  await page.getByRole("menuitem", { name: "Subheading", exact: true }).press("Enter");
  await page.keyboard.type("Plants");
  await expect(text(page).getByRole("heading", { level: 3 })).toHaveText("Plants");
  await saved(page);
  await open(page);
  await expect(text(page).getByRole("heading")).toHaveText(["Spring", "Plants"]);
});

test("restores earlier words as a draft and keeps both versions after reloading", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A slower Sunday", exact: true }).click();
  await expect(title(page)).toHaveValue("A slower Sunday");
  await title(page).fill("The longer walk");
  await saved(page);
  async function history() {
    await button(page, "More").click();
    await page.getByRole("menuitem", { name: "Version history" }).click();
    return page.getByRole("dialog", { name: "Version history" });
  }
  const dialog = await history();
  await expect(button(dialog, "Restore as draft")).toBeDisabled();
  await button(dialog, /A slower Sunday/).click();
  const shown = page.frameLocator('iframe[title="Selected version"]');
  await expect(shown.getByRole("heading", { name: "A slower Sunday", exact: true })).toBeVisible();
  await expect(shown.locator("a[href]")).toHaveCount(0);
  await capture(page, "history");
  await audit(page);
  await button(dialog, "Restore as draft").click();
  await expect(dialog).toBeHidden();
  await expect(title(page)).toHaveValue("A slower Sunday");
  await expect(page.getByText("Unpublished changes", { exact: true })).toBeVisible();
  await historySettled(page);
  await open(page);
  await expect(title(page)).toHaveValue("A slower Sunday");
  await button(await history(), /The longer walk/).click();
  await expect(shown.getByRole("heading", { name: "The longer walk", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "More")).toBeFocused();
});

test("previews a site colour, a header and ordered footer links before saving and after reload", async ({
  page,
}) => {
  test.slow();
  await open(page, "/publish?site=field-journal");
  const settings = page.getByRole("dialog", { name: "Site settings" });
  async function customise() {
    await button(page, "Settings").click();
    await settings.getByText("Accent, header and footer").click();
  }
  await customise();
  await settings.getByRole("radio", { name: "Teal", exact: true }).check();
  await settings.getByLabel("Choose a header picture").setInputFiles(await picture(page));
  await expect(settings.getByRole("img", { name: "Site header" })).toBeVisible();
  await settings
    .getByText("Accent, header and footer")
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await capture(page, "site-header");
  await button(settings, "Add a footer link").click();
  const first = settings.getByRole("group", { name: "Link 1", exact: true });
  await first.getByLabel("Link text").fill("Contact us");
  await first.getByLabel("Address").fill("javascript:1");
  await button(settings, "Save settings").click();
  await expect(first.getByLabel("Address")).toBeFocused();
  await expect(settings.getByRole("alert")).toContainText("Enter a secure web address");
  await first.getByLabel("Address").fill("hello@example.org");
  await button(settings, "Add a footer link").click();
  const second = settings.getByRole("group", { name: "Link 2", exact: true });
  await expect(second.getByLabel("Link text")).toBeFocused();
  await second.getByLabel("Link text").fill("Read more");
  await second.getByLabel("Address").fill("example.org");
  await button(second, "Move link 2 up").click();
  await expect(first.getByLabel("Link text")).toHaveValue("Read more");
  await first.scrollIntoViewIfNeeded();
  await capture(page, "site-footer");
  await audit(page);
  await button(settings, "Save settings").click();
  await expect(settings).toBeHidden();
  await historySettled(page);
  await expect(page.getByText("Updating your public site…")).toHaveCount(0);
  await open(page);
  await button(page, "View site").click();
  const banner = preview(page).locator("header img");
  await expect(banner).toHaveAttribute("src", /^data:image\/png/);
  await capture(page, "site-preview");
  const footer = preview(page).getByRole("navigation", { name: "Footer" });
  await expect(footer.getByRole("link").first()).toHaveText("Read more");
  await expect(footer.getByRole("link", { name: "Contact us" })).toHaveAttribute(
    "href",
    "mailto:hello@example.org",
  );
  await footer.scrollIntoViewIfNeeded();
  await capture(page, "site-footer-preview");
  await footer.getByRole("link", { name: "Read more" }).click();
  await expect(page.getByText("https://example.org/", { exact: false })).toBeVisible();
  await audit(page);
  await page.keyboard.press("Escape");
  await customise();
  await expect(settings.getByRole("radio", { name: "Teal", exact: true })).toBeChecked();
  await settings.getByRole("radio", { name: "Theme colour" }).check();
  await button(settings, "Remove header").click();
  await button(first, "Remove link 1").click();
  await button(first, "Remove link 1").click();
  await button(settings, "Save settings").click();
  await expect(settings).toBeHidden();
  await button(page, "View site").click();
  await expect(preview(page).locator("header img")).toHaveCount(0);
  await expect(footer).toHaveCount(0);
});

test("links a button to a form that anyone can already answer and can change it back to text", async ({
  page,
}) => {
  test.slow();
  await page.goto("/forms");
  const form = "Can you help at the open day?";
  await expect(page.getByText(form, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await createSite(page, "Village garden");
  await button(page, "New page").click();
  await title(page).fill("The open day");
  await title(page).press("Enter");
  await button(page, "Button").click();
  await button(page, "Choose a form").click();
  const search = page.getByRole("searchbox", { name: "Your forms" });
  await expect(search).toBeFocused();
  await expect(button(page, form)).toBeVisible();
  await search.fill("Open day");
  await capture(page, "choose-form");
  await audit(page);
  await search.press("Enter");
  const label = page.getByLabel("Button text", { exact: true });
  await expect(label).toHaveValue(form);
  await label.fill("Offer to help");
  await capture(page, "button");
  await audit(page);
  await button(page, "Add button").click();
  const link = text(page).getByRole("link", { name: "Offer to help" });
  await expect(link).toHaveAttribute("data-button", "");
  await expect(link).toHaveAttribute("href", /\/forms\/f\?form=.*open-day-helpers\.ttl%23form/);
  await saved(page);
  await open(page);
  await expect(link).toHaveAttribute("data-button", "");
  await capture(page, "button-edit");
  const address = (await link.getAttribute("href")) as string;
  await openPreview(page);
  const visible = preview(page).getByRole("link", { name: "Offer to help" });
  await expect(visible).toHaveClass("button");
  await expect(visible).toHaveAttribute("href", address);
  await capture(page, "button-preview");
  await audit(page);
  await page.keyboard.press("Escape");
  await link.click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("switch", { name: "Show as a button" }).click();
  await button(page, "Change link").click();
  await expect(link).not.toHaveAttribute("data-button", "");
  await saved(page);
  await openPreview(page);
  await expect(visible).toBeVisible();
  await expect(visible).not.toHaveClass("button");
});

test("returning to a site after making it private updates access and keeps it closed on save", async ({
  page,
}) => {
  test.slow();
  await open(page, "/publish?site=field-journal");
  await expect(button(page, "View site")).toBeVisible();
  const permissions = await page.context().newPage();
  await seedDemoSession(permissions);
  await permissions.goto("/permissions/a/public");
  await expect(
    permissions.locator(".hm-permission-line").filter({ hasText: "The little field journal" }),
  ).toBeVisible();
  await button(permissions, "Make private").click();
  const confirm = permissions.getByRole("alertdialog", { name: "Make private?" });
  await button(confirm, "Remove access").click();
  await expect(confirm).toBeHidden();
  await expect(
    permissions
      .locator(".hm-permission-line")
      .filter({ hasText: "The little field journal" })
      .getByRole("switch"),
  ).toHaveCount(0);
  await permissions.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const closed = page.getByText(/Readers can't open this site/);
  await expect(closed).toBeVisible();
  await expect(button(page, "View site")).toHaveCount(0);
  await expect(button(page, "Copy link")).toHaveCount(0);
  await audit(page);
  await capture(page, "closed");
  await button(page, "Settings").click();
  await page.getByLabel("Tagline", { exact: true }).fill("A quiet day");
  await button(page, "Save settings").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await historySettled(page);
  await open(page);
  await expect(closed).toBeVisible();
  await button(page, "Make it public again").click();
  await expect(button(page, "View site")).toBeVisible();
});

test("Delete forever keeps a replacement picture and shows its address", async ({ page }) => {
  await createSite(page, "On the hill");
  await button(page, "Start writing").click();
  await title(page).fill("A green hill");
  await title(page).press("Enter");
  await addPicture(page);
  await page.getByLabel("Description", { exact: true }).fill("The hill");
  await saved(page);
  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted “A green hill”")).toBeVisible();

  const originals = (await savedSnapshot(page)).resources.filter(
    ([url]) => url.includes("/images/") && url.endsWith(".png"),
  );
  expect(originals).toHaveLength(1);
  const address = originals[0]?.[0] as string;
  // Another tab puts the full-sized PNG where the resized one used to be.
  const body = new Uint8Array((await picture(page)).buffer);
  const etag = '"full-size"';
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: snapshot.resources.map(([url, file]) => [
      url,
      url === address ? { ...file, body, etag, modified: Date.now() } : file,
    ]),
  }));

  await open(page, "/publish?view=trash");
  await button(page, "Delete forever: A green hill").click();
  await button(page.getByRole("alertdialog"), "Delete forever").click();
  await expect(page.getByText("Deleted “A green hill” for good")).toBeVisible();
  // The success toast must leave the warning and the full address readable.
  const warning = page.getByRole("main").getByRole("alert").filter({ hasText: address });
  await expect(warning).toContainText(`Publish kept ${address}`);
  await expect(warning).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await capture(page, "kept-picture");
  await button(warning, "Dismiss").focus();
  await page.keyboard.press("Enter");
  await expect(warning).toHaveCount(0);
  await expect(site(page, "Trash")).toBeFocused();
  const kept = (await savedSnapshot(page)).resources.find(([url]) => url === address);
  expect(kept?.[1].etag).toBe(etag);
  expect(kept?.[1].body).toEqual(body);
});

test("keeps another tab's offline words through a restore and offers both saved versions", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A slower Sunday", exact: true }).click();
  await title(page).fill("The longer walk");
  await saved(page);
  const other = await page.context().newPage();
  await open(other, page.url());
  await expect(title(other)).toHaveValue("The longer walk");

  async function history() {
    await button(page, "More").click();
    await page.getByRole("menuitem", { name: "Version history" }).click();
    return page.getByRole("dialog", { name: "Version history" });
  }
  const dialog = await history();
  await button(dialog, /A slower Sunday/).click();
  await other.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    dispatchEvent(new Event("offline"));
  });
  await title(other).fill("On the evening train");
  await expect(
    other.getByText("Your writing is kept on this device", { exact: false }),
  ).toBeVisible();
  await other.close();

  await button(dialog, "Restore as draft").click();
  await expect(title(page)).toHaveValue("A slower Sunday");
  await historySettled(page);
  await open(page);
  await expect(title(page)).toHaveValue("On the evening train");
  await expect(page.locator(".pub-save-state")).toHaveText("Not saved");
  await capture(page, "offline-restore");
  await button(page, "Keep this version").click();
  await saved(page);
  await history();
  await expect(button(dialog, /The longer walk/)).toBeVisible();
  await expect(button(dialog, /A slower Sunday/).first()).toBeVisible();
});

test("opens a same-named site at its own address with no earlier drafts", async ({ page }) => {
  await createSite(page, "Rose garden");
  await button(page, "Start writing").click();
  await title(page).fill("Private draft");
  await title(page).press("Enter");
  await page.keyboard.type("Original words");
  await saved(page);
  await open(page, "/publish?site=rose-garden");
  await button(page, "More for this site").click();
  await page.getByRole("menuitem", { name: "Delete site", exact: true }).click();
  await expect(page.getByText("Deleted “Rose garden”")).toBeVisible();
  const etag = '"newer-writing"';
  const draft = (await savedSnapshot(page)).resources.find(
    ([url]) => url.includes("/publish/rose-garden/pages/") && url.endsWith(".ttl"),
  );
  if (!draft) throw new Error("Expected a saved page");
  const [address, file] = draft;
  const text = new TextDecoder().decode(file.body);
  expect(text).toContain("Original words");
  const body = new TextEncoder().encode(text.replace("Original words", "Later private words"));
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: snapshot.resources.map(([url, resource]) => [
      url,
      url === address ? { ...resource, etag, body, modified: Date.now() } : resource,
    ]),
  }));
  await open(page, "/publish?view=trash");
  await button(page, "Delete forever: Rose garden").click();
  await button(page.getByRole("alertdialog"), "Delete forever").click();
  await expect(
    page.getByRole("main").getByRole("alert").filter({ hasText: address }),
  ).toBeVisible();
  await expect(page.getByText("Trash is empty")).toBeVisible();
  await createSite(page, "Rose garden");
  await expect(page).toHaveURL(/site=rose-garden-2/);
  await open(page);
  await expect(site(page, "Rose garden")).toBeVisible();
  await expect(button(page, "Start writing")).toBeVisible();
  await expect(page.getByText("Private draft")).toHaveCount(0);
  expect((await savedSnapshot(page)).resources.find(([url]) => url === address)?.[1]?.body).toEqual(
    body,
  );
  await audit(page);
  await capture(page, "publish-fresh-site");
});

test("keeps a later edit in history and allows a restored draft to be deleted again", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A slower Sunday", exact: true }).click();
  await title(page).fill("Selected draft");
  await saved(page);
  const changed = (await savedSnapshot(page)).resources.find(
    ([url]) => url.includes("/publish/field-journal/changes/") && url.endsWith(".ttl"),
  );
  if (!changed) throw new Error("Expected private changes");
  const [url, file] = changed;
  const words = new TextDecoder().decode(file.body);
  expect(words).toContain("Selected draft");
  const body = new TextEncoder().encode(words.replace("Selected draft", "Later writing"));
  const remove = async () => {
    await button(page, "More").click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(page.getByText("Deleted “Selected draft”")).toBeVisible();
  };
  await remove();
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: [
      ...snapshot.resources.filter(([at]) => at !== url),
      [url, { ...file, body, etag: '"late-edit"', modified: Date.now() }],
    ],
  }));
  await open(page, "/publish?view=trash");
  await button(page, "Restore Selected draft").click();
  await expect(page.getByText("Trash is empty")).toBeVisible();
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "Selected draft", exact: true }).click();
  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Version history" }).click();
  const history = page.getByRole("dialog", { name: "Version history" });
  await expect(button(history, /Later writing/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await remove();
  await open(page, "/publish?view=trash");
  await button(page, "Delete forever: Selected draft").click();
  await button(page.getByRole("alertdialog"), "Delete forever").click();
  await expect(page.getByText("Deleted “Selected draft” for good")).toBeVisible();
  await open(page);
  await expect(page.getByText("Trash is empty")).toBeVisible();
  expect((await savedSnapshot(page)).resources.some(([at]) => at === url)).toBe(false);
});

test("two tabs can compare a new title and new paragraphs and save both privately", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A winter window box", exact: true }).click();
  await expect(title(page)).toHaveValue("A winter window box");
  await historySettled(page);
  const other = await page.context().newPage();
  try {
    await open(other, page.url());
    await expect(title(other)).toHaveValue("A winter window box");
    await expect(text(other)).toContainText("There is still time");
    await other.evaluate(() => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      dispatchEvent(new Event("offline"));
    });
    await expect(other.locator(".pub-save-state")).toHaveText("Offline");
    await text(other).locator("p").last().click();
    await other.keyboard.press("End");
    await other.keyboard.type(" Try one pot of thyme.");
    await expect(text(other)).toContainText("Try one pot of thyme.");
    await title(page).fill("Our winter plans");
    await saved(page);
    await other.evaluate(() => {
      Reflect.deleteProperty(navigator, "onLine");
      dispatchEvent(new Event("online"));
    });
    await button(other, "Compare versions").focus();
    await other.keyboard.press("Enter");
    const dialog = other.getByRole("dialog", { name: "Compare versions" });
    await expect(dialog).toContainText("Our winter plans");
    await expect(dialog).toContainText("Try one pot of thyme.");
    await audit(other);
    await capture(other, "compare");
    await button(dialog, "Save combination").click();
    await saved(other);
    await expect(title(other)).toHaveValue("Our winter plans");
    await expect(text(other)).toContainText("Try one pot of thyme.");
    await open(other);
    await expect(title(other)).toHaveValue("Our winter plans");
    await expect(text(other)).toContainText("Try one pot of thyme.");
    await expect(button(other, "Publish")).toBeEnabled();
  } finally {
    await other.close();
  }
});

test("a new offline page stays within reach from the site until saved", async ({ page }) => {
  await open(page, "/publish?site=field-journal");
  await button(page, "New page").click();
  await expect(title(page)).toBeFocused();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    dispatchEvent(new Event("offline"));
  });
  await title(page).fill("Written on the bus");
  await title(page).press("Enter");
  await page.keyboard.type("Before I get home.");
  await button(page, "Back to The little field journal").click();
  const local = page.getByRole("link", { name: "Written on the bus", exact: true });
  await expect(local).toBeVisible();
  await expect(page.getByRole("heading", { name: "On this device" })).toBeVisible();
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, "onLine");
    dispatchEvent(new Event("online"));
  });
  await open(page);
  await expect(local).toBeVisible();
  await audit(page);
  await capture(page, "local-draft");
  await local.click();
  await expect(text(page)).toContainText("Before I get home.");
  await saved(page);
  await expect(page).not.toHaveURL(/new=/);
  await button(page, "Back to The little field journal").click();
  await expect(page.getByRole("heading", { name: "On this device" })).toHaveCount(0);
  await expect(local).toBeVisible();
  await expect(local.locator("..")).toContainText("Page");
});

test("a tab can keep its writing as a new draft when another tab chooses Delete", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A winter window box", exact: true }).click();
  await expect(title(page)).toHaveValue("A winter window box");
  const other = await page.context().newPage();
  try {
    await open(other, page.url());
    await button(other, "More").click();
    await other.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(other.getByText(/Deleted .*winter window box/i)).toBeVisible();
    await title(page).fill("A place for thyme");
    await button(page, "Save as a new draft").focus();
    await expect(title(page)).toHaveValue("A place for thyme");
    await audit(page);
    await capture(page, "recover-page");
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveValue("Copy of A place for thyme");
    await saved(page);
    await open(page);
    await expect(title(page)).toHaveValue("Copy of A place for thyme");
    await open(page, "/publish?view=trash");
    await expect(page.getByText("A winter window box", { exact: true })).toBeVisible();
  } finally {
    await other.close();
  }
});

test("a full device offers a text download and asks before leaving offline writing", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await button(page, "New post").click();
  await expect(title(page)).toBeFocused();
  await page.evaluate(() => {
    const keep = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("publish:editor:")) throw new DOMException("Full", "QuotaExceededError");
      keep.call(this, key, value);
    };
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    dispatchEvent(new Event("offline"));
  });
  await title(page).fill("Along the shore");
  await title(page).press("Enter");
  await page.keyboard.type("A notebook for tomorrow.");
  await expect(page.getByText(/This device can't keep a copy/)).toBeVisible();
  const download = page.waitForEvent("download");
  await button(page, "Download writing").click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const writing = Buffer.concat(chunks).toString("utf8");
  expect(writing).toContain("Along the shore");
  expect(writing).toContain("A notebook for tomorrow.");
  await button(page, "Back to The little field journal").click();
  const warning = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await expect(warning).toBeVisible();
  await capture(page, "keep-writing");
  await button(warning, "Cancel").click();
  await expect(text(page)).toContainText("A notebook for tomorrow.");
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, "onLine");
    dispatchEvent(new Event("online"));
  });
  await saved(page);
  await open(page);
  await expect(text(page)).toContainText("A notebook for tomorrow.");
});

test("an open page offers changes from a second tab and the site list follows later edits", async ({
  page,
}) => {
  await open(page, "/publish?site=field-journal");
  await page.getByRole("link", { name: "A winter window box", exact: true }).click();
  await expect(title(page)).toHaveValue("A winter window box");
  await historySettled(page);
  const other = await page.context().newPage();
  try {
    await open(other, page.url());
    await expect(title(other)).toHaveValue("A winter window box");
    await title(page).selectText();
    await title(other).fill("Bringing the garden indoors");
    await saved(other);
    await page.bringToFront();
    const load = button(page, "Load changes");
    await expect(load).toBeVisible();
    await expect(title(page)).toHaveValue("A winter window box");
    await expect(button(page, "Publish")).toBeDisabled();
    await audit(page);
    await capture(page, "changes-ready");
    await load.focus();
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveValue("Bringing the garden indoors");
    await expect(title(page)).toBeFocused();
    await saved(page);
    await button(page, "Back to The little field journal").click();
    await expect(page.getByRole("link", { name: "Bringing the garden indoors" })).toBeVisible();
    await title(other).fill("A garden on the windowsill");
    await saved(other);
    await expect(page.getByRole("link", { name: "A garden on the windowsill" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Bringing the garden indoors" })).toHaveCount(0);
  } finally {
    await other.close();
  }
});
