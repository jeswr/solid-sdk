// AUTHORED-BY Claude Opus 5.6
// An event with a photo, published to one real account and closed again, on the live server.

import { type Locator, type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, newContext, pageErrors, type SignedIn, settled, signedIn } from "./people";

const PICTURE = {
  name: "lanterns.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAEUlEQVR42mM4EaWBBzEMoDQApBZAdTmtNMYAAAAASUVORK5CYII=",
    "base64",
  ),
};
/** No page in a journey may throw. Refusals are not failures here: an invitation starts with one. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
let bob: SignedIn;
test.beforeAll(async ({ browser }) => {
  [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
});
test.afterAll(async () => {
  await alice?.close();
  await bob?.close();
});

const button = (page: Page | Locator, name: string) =>
  page.getByRole("button", { name, exact: true });
const photo = (page: Page) => page.locator(".ev-cover-image img");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const more = async (page: Page, item: string) => {
  await button(page, "More actions").click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
/** On ACP, sharing reads the rules of every folder above, for each of an event's documents. */
const SHARING = { timeout: 45_000 };

test("an event with a photo reaches its one guest, tells them of a change, and closes again", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await alice.context.newPage();
  const pictures = new Set<string>();
  page.on("request", (request) => {
    const url = request.url();
    if (request.method() === "PUT" && /\/cover-[\da-f]{32}\.\w+$/.test(url)) pictures.add(url);
  });
  await page.goto("/events");
  await button(page, "New event").first().click();
  const form = page.getByRole("dialog", { name: "New event", exact: true });
  await form.getByLabel("Name", { exact: true }).fill("Lantern supper");
  await form.getByLabel("Start date", { exact: true }).fill("2030-10-10");
  await form.getByLabel("Start time", { exact: true }).fill("18:00");
  await form.getByLabel("Place", { exact: true }).fill("The Glasshouse");
  await form.locator("input[type=file]:not([capture])").setInputFiles(PICTURE);
  await expect(form.getByRole("img", { name: "The event's new cover" })).toBeVisible();
  await form.getByRole("radio", { name: /Only people I invite/ }).check();
  const guests = form.getByRole("combobox", { name: "Guests" });
  await guests.fill(bob.person.webId);
  await guests.press("Enter");
  await button(form, "Publish").click();
  await expect(heading(page, "Lantern supper")).toBeVisible(SHARING);
  await expect(photo(page)).toBeVisible();
  await settled(page);
  await more(page, "Copy invite link");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const [picture] = pictures;
  const address = new URL(link).searchParams.get("event");
  if (!picture || !address) throw new Error("No photo was stored");
  expect(pictures.size).toBe(1);

  // Without an account neither the event nor its photo opens.
  const context = await newContext(browser);
  const stranger = await context.newPage();
  const refused = async () => {
    expect([401, 403]).toContain((await context.request.get(picture)).status());
  };
  await refused();
  await stranger.goto(link);
  await expect(
    stranger.getByRole("heading", { name: "This invitation is only for invited guests" }),
  ).toBeVisible();

  // Bob agrees once, for the event's own folder: the photo needs no second click.
  const theirs = await bob.context.newPage();
  const answers: number[] = [];
  theirs.on("response", (response) => {
    if (response.url() === picture && response.request().method() === "GET")
      answers.push(response.status());
  });
  await theirs.goto(link);
  const opened = theirs.waitForResponse((response) => response.url() === address && response.ok());
  await button(theirs, "Open with your account").click();
  const turtle = await (await opened).text();
  await expect(heading(theirs, "Lantern supper")).toBeVisible();
  await expect(photo(theirs)).toBeVisible();
  await expect(theirs.getByRole("button", { name: /^Load cover image/ })).toHaveCount(0);
  await button(theirs, "Send reply").click();
  await expect(theirs.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
  await settled(theirs);

  // Alice moves it, and nobody hears of that until she says so.
  await page.reload();
  await expect(page.getByRole("region", { name: "Replies" })).toContainText(bob.person.name);
  await button(page, "Edit").click();
  const edit = page.getByRole("dialog", { name: "Edit event", exact: true });
  await edit.getByLabel("Start time", { exact: true }).fill("19:00");
  await button(edit, "Save changes").click();
  await expect(edit).toHaveCount(0, SHARING);
  const ask = page.getByRole("region", { name: "Tell your guests?" });
  await expect(ask).toContainText("You changed the time.");
  await settled(page);
  await button(ask, "Tell 1 guest").click();
  await expect(page.getByText(/^Sent to the Solid inbox of /)).toBeVisible(SHARING);
  await expect(ask).toHaveCount(0);

  await theirs.goto("/events?show=invited");
  const row = theirs.getByRole("article", { name: "Lantern supper", exact: true });
  await expect(row).toContainText("A message says this has changed", SHARING);
  await row.getByRole("link").click();
  const agree = button(theirs, "Open with your account");
  await expect(agree.or(heading(theirs, "Lantern supper"))).toBeVisible();
  if (await agree.isVisible()) await agree.click();
  await expect(theirs.getByText("The host changed the time since you replied.")).toBeVisible();
  await expect(photo(theirs)).toBeVisible();
  await button(theirs, "Update reply").click();
  await expect(theirs.getByText("The host changed the time since you replied.")).toHaveCount(0);
  await settled(theirs);

  // Sharing stops for the event and its photo together, and the photo is still Alice's.
  await more(page, "Stop sharing");
  await button(page.getByRole("alertdialog"), "Stop sharing").click();
  await expect(button(page, "Publish")).toBeVisible(SHARING);
  await settled(page);
  await refused();
  const denied = theirs.getByRole("heading", {
    name: "This invitation is only for invited guests",
  });
  await theirs.goto(link);
  await expect(denied).toBeVisible();
  await agree.click();
  await expect(theirs.getByText("The host hasn't invited this account.")).toBeVisible();
  await expect(denied).toBeVisible();
  // Even knowing the event as it was, Bob's account is refused the photo itself.
  let known = false;
  await theirs.route(address, (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-expose-headers": "*",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    return known
      ? route.fulfill({
          headers: { ...headers, "content-type": "text/turtle", etag: '"1"' },
          body: turtle,
        })
      : route.fulfill({ status: 401, headers });
  });
  await theirs.reload();
  await expect(denied).toBeVisible();
  known = true;
  answers.length = 0;
  await agree.click();
  await expect(heading(theirs, "Lantern supper")).toBeVisible();
  await expect.poll(() => answers.length).toBeGreaterThan(0);
  await settled(theirs);
  expect(answers.filter((status) => status !== 401 && status !== 403)).toEqual([]);
  await expect(photo(theirs)).toHaveCount(0);
  await page.reload();
  await expect(photo(page)).toBeVisible();
  await context.close();
  await theirs.close();
  await page.close();
});

test("an event's link opens its photo to anyone until sharing stops", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await alice.context.newPage();
  await page.goto("/events");
  await button(page, "New event").first().click();
  const form = page.getByRole("dialog", { name: "New event", exact: true });
  await form.getByLabel("Name", { exact: true }).fill("Apple pressing");
  await form.getByLabel("Start date", { exact: true }).fill("2030-09-10");
  await form.getByLabel("Start time", { exact: true }).fill("11:00");
  await form.locator("input[type=file]:not([capture])").setInputFiles(PICTURE);
  await expect(form.getByRole("img", { name: "The event's new cover" })).toBeVisible();
  await form.getByRole("radio", { name: /Anyone with the link/ }).check();
  await button(form, "Publish").click();
  await button(page, "Copy invite link").click(SHARING);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await settled(page);
  const context = await newContext(browser);
  const visitor = await context.newPage();
  await visitor.goto(link);
  await expect(heading(visitor, "Apple pressing")).toBeVisible();
  await expect(photo(visitor)).toBeVisible();
  await more(page, "Stop sharing");
  await button(page.getByRole("alertdialog"), "Stop sharing").click();
  await expect(button(page, "Publish")).toBeVisible(SHARING);
  await settled(page);
  await visitor.reload();
  await expect(
    visitor.getByRole("heading", { name: "This invitation is only for invited guests" }),
  ).toBeVisible();
  await expect(photo(visitor)).toHaveCount(0);
  await context.close();
  await page.close();
});
