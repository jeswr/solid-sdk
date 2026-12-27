// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// An event between its host, people who only have its link, and one guest with an account, on the
// live server.
import { type Locator, type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, newContext, pageErrors, type SignedIn, settled, signedIn } from "./people";

const PICTURE = {
  name: "kite.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAEUlEQVR42mM4EaWBBzEMoDQApBZAdTmtNMYAAAAASUVORK5CYII=",
    "base64",
  ),
};
/** No page in a journey may throw. Refusals are not failures here: closed links are refused. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let host: SignedIn;
let bob: SignedIn;
test.beforeAll(async ({ browser }) => {
  [host, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
});
test.afterAll(async () => {
  await host?.close();
  await bob?.close();
});
const button = (page: Page | Locator, name: string) =>
  page.getByRole("button", { name, exact: true });
const coming = (page: Page) => page.getByRole("region", { name: "Who's coming" });

/** On ACP, sharing reads the rules of every folder above, for each of an event's documents. */
const SHARING = { timeout: 45_000 };

test("guests with the link see the picture, who's coming and a new time, until sharing stops", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await host.context.newPage();
  await page.goto("/events");
  await button(page, "New event").first().click();
  const form = page.getByRole("dialog", { name: "New event", exact: true });
  await form.getByLabel("Name", { exact: true }).fill("Kite morning");
  await form.getByLabel("Picture", { exact: true }).setInputFiles(PICTURE);
  await expect(form.getByRole("img", { name: "Chosen for this event" })).toBeVisible();
  await form.getByLabel(/^Anyone with the link/).check();
  await form.getByLabel(/^Guests can see who's coming/).check();
  await button(form, "Publish").click();
  await expect(form).toBeHidden(SHARING);
  await settled(page);
  const replies = page.getByRole("region", { name: "Replies" });
  await expect(replies).toContainText("Guests can see who's coming");
  await button(page, "Copy invite link").click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const eventUrl = new URL(link).searchParams.get("event") as string;

  // A phone without an account.
  const context = await newContext(browser, { width: 375 });
  const guest = await context.newPage();
  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "Kite morning" })).toBeVisible();
  await expect(guest.locator(".ev-cover-image")).toHaveAttribute("src", /^data:image\//);
  await expect(guest.getByText(/^Anyone with the link can see your name/)).toBeVisible();
  await guest.getByLabel("Your name", { exact: true }).fill("Tavi Moss");
  await guest.getByLabel("Extra guests you're bringing").fill("3");
  await guest.getByLabel("Note for the host (optional)").fill("Allergic to wasps");
  await button(guest, "Send reply").click();
  await expect(guest.getByText("Your reply has been sent")).toBeVisible();

  // The host sees all of it, and the list then says the name and the answer alone.
  await page.reload();
  await expect(replies).toContainText("Allergic to wasps");
  await settled(page);
  await guest.reload();
  await expect(coming(guest)).toContainText("Tavi Moss");
  await expect(coming(guest)).not.toContainText("wasps");
  const list = new URL("guest-list.ttl", eventUrl).href;
  const read = (url: string) =>
    guest.evaluate(async (url) => {
      const response = await fetch(url, { cache: "no-store" });
      return { status: response.status, body: response.ok ? await response.text() : "" };
    }, url);
  const open = await read(list);
  expect(open.status).toBe(200);
  expect(open.body).toContain("Tavi Moss");
  expect(open.body).not.toMatch(/wasps|sha256|additional|rsvps/i);
  expect((await read(new URL("rsvps/", eventUrl).href)).status).toBe(401);

  await button(page, "Edit").click();
  const edit = page.getByRole("dialog", { name: "Edit event", exact: true });
  await edit.getByLabel("Start time", { exact: true }).fill("09:45");
  await edit.getByLabel("Place", { exact: true }).fill("Beacon hill");
  await button(edit, "Save changes").click();
  await expect(edit).toBeHidden();
  await settled(page);
  await guest.reload();
  await expect(guest.getByText("The time and place have changed since you replied.")).toBeVisible();
  await button(guest, "Can't go").click();
  await button(guest, "Update reply").click();
  await expect(guest.getByRole("heading", { name: "You replied: Can't go" })).toBeVisible();
  await expect(guest.getByText("Your reply has been sent")).toBeVisible();

  // Hidden again: the document itself is gone.
  await page.reload();
  await button(replies, "Hide from guests").click();
  await expect(replies).toContainText("Only you see this list");
  await settled(page);
  expect([401, 404]).toContain((await read(list)).status);
  await guest.reload();
  await expect(guest.getByText("Only the host can see your reply.")).toBeVisible();
  await expect(coming(guest)).toHaveCount(0);

  await button(page, "More actions").click();
  await page.getByRole("menuitem", { name: "Stop sharing", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByRole("heading", { name: "Only you can see this" })).toBeVisible();
  await settled(page);
  expect((await read(eventUrl)).status).toBe(401);
  await guest.reload();
  await expect(
    guest.getByRole("heading", { name: "This invitation is only for invited guests" }),
  ).toBeVisible();
  await context.close();
  await page.close();
});

test("one link shows the next four dates and drops a deleted exception from the public list", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await host.context.newPage();
  const phone = await newContext(browser, { width: 375 });
  const guest = await phone.newPage();
  const reader = await bob.context.newPage();
  const date = (tab: Page, index: number) =>
    tab.getByRole("radiogroup", { name: "Dates" }).getByRole("radio").nth(index);
  const next = async (tab: Page, index = 0) => {
    await date(tab, index).press("ArrowRight");
    await expect(date(tab, index + 1)).toBeChecked();
  };
  try {
    await page.goto("/events");
    await button(page, "New event").first().click();
    const form = page.getByRole("dialog", { name: "New event", exact: true });
    await form.getByLabel("Name", { exact: true }).fill("Park run");
    await form.getByLabel("Start date", { exact: true }).fill("2030-03-21");
    await form.getByLabel("Start time", { exact: true }).fill("10:00");
    await form.getByLabel("Repeats", { exact: true }).selectOption("week");
    await form.getByLabel("Ends repeating").selectOption("count");
    await form.getByLabel(/^Number of dates/).fill("5");
    await form.getByLabel(/^Anyone with the link/).check();
    await form.getByLabel(/^Guests can see who's coming/).check();
    await button(form, "Publish").click();
    await expect(form).toBeHidden(SHARING);
    await settled(page);
    await button(page, "Copy invite link").click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    await guest.goto(link);
    await expect(guest.getByLabel("Every date", { exact: true })).toBeChecked();
    await guest.getByLabel("Your name", { exact: true }).fill("Morgan");
    await button(guest, "Send reply").click();
    await expect(guest.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
    await next(guest);
    await guest.getByRole("radio", { name: /^Only / }).check();
    await button(guest, "Maybe").click();
    await guest.getByLabel("Note for the host (optional)").fill("Waiting for a lift");
    await button(guest, "Update reply").click();
    await expect(guest.getByRole("heading", { name: "You replied: Maybe" })).toBeVisible();

    // The host alone can read the note, and publishes names and answers for four dates.
    await page.reload();
    await next(page);
    const replies = page.getByRole("region", { name: /^Replies for / });
    await expect(replies).toContainText("Waiting for a lift");
    await settled(page);
    await reader.goto(link);
    await expect(coming(reader)).toContainText("Morgan");
    await expect(coming(reader).getByRole("heading", { name: "Going" })).toBeVisible();
    await next(reader);
    await expect(coming(reader).getByRole("heading", { name: "Maybe" })).toBeVisible();
    await expect(reader.getByText("Waiting for a lift")).toHaveCount(0);
    await next(reader, 1);
    await next(reader, 2);
    await expect(coming(reader)).toContainText("Morgan");
    await next(reader, 3);
    await expect(coming(reader)).toContainText("Nobody is on the list for this date yet");

    // Only the answer for date two goes. The original answer then applies again.
    const remove = button(replies, "Delete the reply from Morgan");
    const question = page.getByRole("alertdialog", { name: "Delete this reply?" });
    await remove.click();
    await expect(question).toContainText("This reply is only for");
    await button(question, "Delete").click();
    await expect(replies).not.toContainText("Waiting for a lift");
    await settled(page);
    await reader.reload();
    await next(reader);
    await expect(coming(reader).getByRole("heading", { name: "Going" })).toBeVisible();
    await expect(coming(reader)).toContainText("Morgan");
    await remove.click();
    await expect(question).toContainText("This reply covers every date");
    await button(question, "Keep").click();
    await page.reload();
    await next(page);
    await expect(replies).toContainText("Morgan");
    await expect(replies).not.toContainText("Waiting for a lift");
  } finally {
    await phone.close();
    await reader.close();
    await page.close();
  }
});

test("an event with a picture reaches its one guest, tells them of a change, and closes again", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await host.context.newPage();
  const more = async (item: string) => {
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await page.goto("/events");
  await button(page, "New event").first().click();
  const form = page.getByRole("dialog", { name: "New event", exact: true });
  await form.getByLabel("Name", { exact: true }).fill("Lantern supper");
  await form.getByLabel("Start date", { exact: true }).fill("2030-10-10");
  await form.getByLabel("Start time", { exact: true }).fill("18:00");
  await form.getByLabel("Place", { exact: true }).fill("The Glasshouse");
  await form.getByLabel("Picture", { exact: true }).setInputFiles(PICTURE);
  await expect(form.getByRole("img", { name: "Chosen for this event" })).toBeVisible();
  await form.getByRole("radio", { name: /Only people I invite/ }).check();
  const guests = form.getByRole("combobox", { name: "Guests" });
  await guests.fill(bob.person.webId);
  await guests.press("Enter");
  await button(form, "Publish").click();
  await expect(page.getByRole("heading", { level: 1, name: "Lantern supper" })).toBeVisible(
    SHARING,
  );
  await expect(form).toBeHidden(SHARING);
  await settled(page);
  await more("Copy invite link");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const eventUrl = new URL(link).searchParams.get("event") as string;

  // Without an account neither the event nor who answered opens.
  const context = await newContext(browser);
  const stranger = await context.newPage();
  await stranger.goto(link);
  const closed = (someone: Page) =>
    someone.getByRole("heading", { name: "This invitation is only for invited guests" });
  await expect(closed(stranger)).toBeVisible();
  await expect(stranger.getByText("Lantern supper")).toHaveCount(0);
  const refused = async () => {
    // From the page: only the browser knows where the test's pods are.
    for (const url of [eventUrl, new URL("rsvps/", eventUrl).href]) {
      const status = stranger.evaluate(
        async (url) => (await fetch(url, { cache: "no-store" })).status,
        url,
      );
      expect([401, 403]).toContain(await status);
    }
  };
  await refused();

  // Bob agrees to use his account there, sees the picture and answers.
  const theirs = await bob.context.newPage();
  const title = theirs.getByRole("heading", { level: 1, name: "Lantern supper" });
  const agree = button(theirs, "Open with your account");
  await theirs.goto(link);
  await agree.click();
  await expect(title).toBeVisible();
  await expect(theirs.locator(".ev-cover-image")).toHaveAttribute("src", /^data:image\//);
  await button(theirs, "Send reply").click();
  await expect(theirs.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
  await expect(theirs.getByText("Your reply has been sent")).toBeVisible();
  await settled(theirs);

  // Alice moves it, and nobody hears of that until she says so.
  await page.reload();
  await expect(page.getByRole("region", { name: "Replies" })).toContainText(bob.person.name);
  await button(page, "Edit").click();
  const edit = page.getByRole("dialog", { name: "Edit event", exact: true });
  await edit.getByLabel("Start time", { exact: true }).fill("19:00");
  await button(edit, "Save changes").click();
  await expect(edit).toBeHidden(SHARING);
  const ask = page.getByRole("region", { name: "Tell your guests?" });
  await expect(ask).toContainText("You changed the time.");
  await settled(page);
  await button(ask, "Tell 1 guest").click();
  // An account on this server has no inbox until its owner makes one. Then Alice is told so.
  const sent = page.getByText(/^Sent to the Solid inbox of /);
  await expect(sent.or(page.getByText(/^Couldn't reach .* through their inbox/))).toBeVisible(
    SHARING,
  );
  const told = await sent.isVisible();
  if (told) await expect(ask).toHaveCount(0);

  await theirs.goto("/events?show=invited");
  const row = theirs.getByRole("article", { name: "Lantern supper", exact: true });
  await expect(row).toBeVisible(SHARING);
  if (told) await expect(row).toContainText("A message says this has changed", SHARING);
  await row.getByRole("link").click();
  await expect(agree.or(title)).toBeVisible();
  if (await agree.isVisible()) await agree.click();
  const changed = theirs.getByText("The time has changed since you replied.");
  await expect(changed).toBeVisible();
  await button(theirs, "Update reply").click();
  await expect(changed).toHaveCount(0);
  await settled(theirs);

  // Sharing stops: Bob can no longer read it, and Alice still has all of it.
  await more("Stop sharing");
  await button(page.getByRole("alertdialog"), "Stop sharing").click();
  await expect(button(page, "Publish")).toBeVisible(SHARING);
  await settled(page);
  await refused();
  await theirs.goto(link);
  await expect(closed(theirs)).toBeVisible();
  await agree.click();
  await expect(theirs.getByText("The host hasn't invited this account.")).toBeVisible();
  await expect(closed(theirs)).toBeVisible();
  await expect(theirs.locator(".ev-cover-image")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".ev-cover-image")).toHaveAttribute("src", /^data:image\//);
  await context.close();
  await theirs.close();
  await page.close();
});
