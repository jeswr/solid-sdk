// AUTHORED-BY Claude Opus 5.6
// An event between its host and people who only have its link, on the live server.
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
test.beforeAll(async ({ browser }) => {
  host = await signedIn(browser, "Alice");
});
test.afterAll(async () => {
  await host?.close();
});
const button = (page: Page | Locator, name: string) =>
  page.getByRole("button", { name, exact: true });
const coming = (page: Page) => page.getByRole("region", { name: "Who's coming" });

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
  await expect(form).toBeHidden();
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
