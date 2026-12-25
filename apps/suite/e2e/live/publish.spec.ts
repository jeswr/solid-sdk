// AUTHORED-BY Claude Opus 5.6
// Who can read a site is decided by the server, so it is asked here, as a visitor who has never
// signed in: nothing of a draft, everything of a published page, and nothing again afterwards.
import type { Browser, Page } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { POD_ORIGIN } from "./origins";
import { expect, newContext, podTrouble, settled, test } from "./people";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** The first site is offered as "Create site"; another journey may have made this person one. */
const startSite = (page: Page) =>
  page
    .getByRole("button", { name: /^(Create|New) site$/ })
    .first()
    .click();
const saved = (page: Page) => expect(page.locator(".pub-save-state")).toHaveText("Saved");
/** The storage addresses this page has used that match. */
function seen(page: Page, pattern: RegExp) {
  const urls = new Set<string>();
  const add = (url: string | undefined) => {
    if (url && pattern.test(url)) urls.add(url);
  };
  page.on("response", (response) => {
    add(response.url());
    const location = response.headers().location;
    if (location) add(new URL(location, response.url()).href);
  });
  return urls;
}
async function picture(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 60;
    canvas.height = 40;
    canvas.getContext("2d")?.fillRect(0, 0, 60, 40);
    return canvas.toDataURL("image/png").split(",")[1] as string;
  });
  return { name: "pond.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}
const PRIVATE = [401, 403];
const GONE = [401, 403, 404];
/** A browser that has never signed in, reading straight from the server. */
async function newVisitor(browser: Browser) {
  const context = await newContext(browser);
  const page = await context.newPage();
  await page.goto(`${POD_ORIGIN}/.account/login/password/register/`);
  const get = (url: string) =>
    page.evaluate(async (url) => {
      const response = await fetch(url, { credentials: "omit", cache: "no-store" });
      return { status: response.status, text: await response.text() };
    }, url);
  return { get, close: () => context.close() };
}
type Visitor = Awaited<ReturnType<typeof newVisitor>>;
const status = async (visitor: Visitor, url: string) => (await visitor.get(url)).status;

test.beforeEach(() => markKnownGap(test.info()));

test("a visitor can read a post and its picture only while it is published", async ({
  page,
  me,
  browser,
}) => {
  test.slow();
  const visitor = await newVisitor(browser);
  const pictures = seen(page, /\/publish\/pond-notes\/images\/[0-9a-f-]{36}\.png$/);
  const sources = seen(page, /\/publish\/pond-notes\/pages\/[0-9a-f-]{36}\.ttl$/);
  await page.goto("/publish");
  await startSite(page);
  const create = page.getByRole("dialog", { name: "Create a site" });
  await create.getByLabel("Site name", { exact: true }).fill("Pond notes");
  await create.getByRole("button", { name: "Create site", exact: true }).click();
  await button(page, "New post").first().click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("The pond");
  await page.getByRole("textbox", { name: "Text", exact: true }).click();
  await page.keyboard.type("Still water.");
  await page.keyboard.press("Enter");
  await page.getByLabel("Choose pictures", { exact: true }).setInputFiles(await picture(page));
  await page.getByLabel("Description", { exact: true }).fill("A dark pond");
  await saved(page);
  await settled(page);

  // The draft and its picture are there for their owner, and refused to everyone else.
  const root = `${me.person.storage}public/sites/pond-notes/`;
  const address = `${root}the-pond/index.html`;
  const [source] = sources;
  const [original] = pictures;
  if (!source || !original) throw new Error("The draft and its picture were never stored");
  for (const url of [source, original, new URL("./", original).href, new URL("./", source).href])
    expect(PRIVATE, url).toContain(await status(visitor, url));
  for (const url of [address, `${root}index.html`, `${root}feed.xml`])
    expect(GONE, url).toContain(await status(visitor, url));

  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await expect(page.getByRole("dialog", { name: "“The pond” is live" })).toBeVisible();
  await button(page, "Keep writing").click();
  const html = (await visitor.get(address)).text;
  expect(html).toContain("Still water.");
  expect(html).not.toMatch(/<script/i);
  const shown = /<img[^>]* src="([^"]+)" alt="A dark pond"/.exec(html)?.[1];
  const copy = new URL(shown as string, address).href;
  expect(copy.startsWith(root), "a public page shows its own copy of a picture").toBe(true);
  for (const url of [address, copy, `${root}index.html`, `${root}feed.xml`])
    expect(await status(visitor, url), url).toBe(200);
  expect((await visitor.get(`${root}feed.xml`)).text).toContain("The pond");
  // Publishing makes a copy public, never the original.
  for (const url of [source, original]) expect(PRIVATE, url).toContain(await status(visitor, url));

  // Edits wait for Update, wherever a visitor might look for them.
  const changes = seen(page, /\/publish\/pond-notes\/changes\/[0-9a-f-]{36}\.ttl$/);
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("The frozen pond");
  await expect(page.getByText("Unpublished changes", { exact: true })).toBeVisible();
  await saved(page);
  await settled(page);
  expect((await visitor.get(address)).text).not.toContain("frozen");
  expect((await visitor.get(`${root}index.html`)).text).not.toContain("frozen");
  expect(changes.size).toBeGreaterThan(0);
  for (const url of changes) expect(PRIVATE, url).toContain(await status(visitor, url));
  await button(page, "Update").click();
  await expect
    .poll(async () => (await visitor.get(address)).text, { timeout: 30_000 })
    .toContain("The frozen pond");

  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Unpublish", exact: true }).click();
  // While readers can still open the page, it isn't called a draft yet.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const changing = /^(?:PUT|POST|PATCH|DELETE)$/;
  await page.route(`${POD_ORIGIN}/**`, async (route) => {
    if (changing.test(route.request().method())) await held;
    await route.continue();
  });
  await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(page.locator(".pub-status")).toHaveText("Unpublishing…");
  await expect(page.getByText(/^Unpublishing… Readers can still open it/)).toBeVisible();
  expect(await status(visitor, address)).toBe(200);
  release();
  await expect(page.getByText(/^Unpublished\. It is a private draft again/)).toBeVisible({
    timeout: 45_000,
  });
  await page.unroute(`${POD_ORIGIN}/**`);
  await expect(page.locator(".pub-status")).toHaveText("Draft");
  await expect(button(page, "Publish")).toBeEnabled();
  await settled(page);
  for (const url of [address, copy, `${root}index.html`, `${root}feed.xml`, source, original])
    expect(GONE, url).toContain(await status(visitor, url));
  // The writing is still the author's.
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    "The frozen pond",
  );
  await expect(page.getByRole("img", { name: "A dark pond" })).toBeVisible();
  await visitor.close();
});

test("a new look reaches readers without publishing again", async ({ page, me, browser }) => {
  test.slow();
  const visitor = await newVisitor(browser);
  await page.goto("/publish");
  await startSite(page);
  const create = page.getByRole("dialog", { name: "Create a site" });
  await create.getByLabel("Site name", { exact: true }).fill("Shed news");
  await create.getByRole("button", { name: "Create site", exact: true }).click();
  await button(page, "New post").first().click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("New roof");
  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await button(page, "Go to the site").click({ timeout: 30_000 });
  await button(page, "Settings").click();
  await page.getByRole("radio", { name: /Garden/ }).check();
  await page.getByLabel("Tagline", { exact: true }).fill("Dry at last");
  await button(page, "Save settings").click();
  const address = `${me.person.storage}public/sites/shed-news/new-roof/index.html`;
  await expect
    .poll(async () => (await visitor.get(address)).text, { timeout: 30_000 })
    .toMatch(/class="garden"[\s\S]*Dry at last/);
  await visitor.close();
});

test("a site made private in Permissions stays private until it is opened again", async ({
  page,
  me,
  browser,
}) => {
  // Publish went on saying "Public", and the next change of any kind made it public again.
  test.slow();
  const visitor = await newVisitor(browser);
  await page.goto("/publish");
  await startSite(page);
  const create = page.getByRole("dialog", { name: "Create a site" });
  await create.getByLabel("Site name", { exact: true }).fill("Family news");
  await create.getByRole("button", { name: "Create site", exact: true }).click();
  await button(page, "New post").first().click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Baby photos");
  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await button(page, "Go to the site").click({ timeout: 30_000 });
  const root = `${me.person.storage}public/sites/family-news/`;
  const address = `${root}baby-photos/index.html`;
  expect(await status(visitor, address)).toBe(200);
  const site = new URL(page.url());

  await page.goto("/permissions/a/public");
  await page
    .locator(".hm-permission-line")
    .filter({ hasText: "Family news" })
    .getByRole("switch")
    .click();
  await expect.poll(() => status(visitor, address), { timeout: 30_000 }).toBe(401);

  await page.goto("/publish");
  await expect(page.getByRole("article").filter({ hasText: "Family news" })).toContainText(
    "Closed",
  );
  await page.goto(`${site.pathname}${site.search}`);
  await expect(page.getByText(/Readers can't open this site/)).toBeVisible();
  await button(page, "Settings").click();
  await page.getByLabel("Tagline", { exact: true }).fill("Just for us");
  await button(page, "Save settings").click();
  await settled(page);
  await expect(page.getByText(/Readers can't open this site/)).toBeVisible();
  expect(await status(visitor, address)).toBe(401);

  await button(page, "Make it public again").click();
  await expect(page.getByText("Your site is public again.")).toBeVisible();
  expect((await visitor.get(address)).text).toContain("Just for us");
  await visitor.close();
});

test("a storage that fails takes neither Publish's own frame nor the way out of it", async ({
  page,
  me,
}) => {
  await podTrouble(page, ({ url }) => (url.startsWith(me.person.storage) ? 500 : undefined));
  await page.goto("/publish");
  await expect(button(page, "Try again")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("banner")).toBeVisible();
});

test("a site of pages alone gives readers its first page, with its table", async ({
  page,
  me,
  browser,
}) => {
  test.slow();
  const visitor = await newVisitor(browser);
  await page.goto("/publish");
  await startSite(page);
  const create = page.getByRole("dialog", { name: "Create a site" });
  await create.getByLabel("Site name", { exact: true }).fill("Village hall");
  await create.getByRole("button", { name: "Create site", exact: true }).click();
  await button(page, "New page").click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Opening hours");
  await page.getByRole("textbox", { name: "Title", exact: true }).press("Enter");
  await button(page, "Table").click();
  for (const words of ["Day", "From", "To", "Monday", "9:00", "17:00"]) {
    await page.keyboard.type(words);
    await page.keyboard.press("Tab");
  }
  await button(page, "Publish").click();
  await button(page, "Publish now").click();
  await button(page, "Go to the site").click({ timeout: 30_000 });
  const front = await visitor.get(`${me.person.storage}public/sites/village-hall/index.html`);
  expect(front.status).toBe(200);
  expect(front.text).toMatch(/<th[^>]*>Day<\/th>[\s\S]*<td[^>]*>17:00<\/td>/);

  // The copy is private until it is published, like any other draft.
  const copies = seen(page, /\/publish\/village-hall\/pages\/[0-9a-f-]{36}\.ttl$/);
  const known = new Set(copies);
  await button(page, "More for Opening hours").click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(page.getByText("Made “Copy of Opening hours”")).toBeVisible();
  const made = [...copies].filter((url) => !known.has(url));
  expect(made.length).toBeGreaterThan(0);
  for (const url of made) expect(PRIVATE, url).toContain(await status(visitor, url));
  await visitor.close();
});
