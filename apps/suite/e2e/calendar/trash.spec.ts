// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { accessible, eventEditor, prepareCalendar, saved } from "./fixtures";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const DAY = "/calendar/day?d=2027-01-06";
const event = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name},`) });
const details = (page: Page) => page.locator(".cal-details");
const trash = (page: Page) => page.getByRole("region", { name: "Trash", exact: true });
const inPod = (page: Page) =>
  page.evaluate(
    () =>
      window.__suiteDemoPod
        ?.snapshot()
        .resources.filter(([url]) => url.includes("/calendar/.trash/")).length,
  );
/** An event on 6 January 2027, open in its details. */
async function create(page: Page, name: string, fields: { allDay?: boolean } = {}) {
  await page.goto(DAY);
  await page.getByRole("button", { name: "New event", exact: true }).last().click();
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill(name);
  if (fields.allDay) await form.getByRole("switch", { name: "All day", exact: true }).click();
  await form.getByLabel("Location", { exact: true }).fill("Village hall");
  await form.getByLabel("Description", { exact: true }).fill("Bring a chair & a cup.");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page);
}
async function remove(page: Page, name: string) {
  await event(page, name).click();
  await details(page).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText(`Deleted '${name}'`)).toBeVisible();
  await expect(event(page, name)).toHaveCount(0);
  await saved(page);
}
async function openTrash(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/trash$/);
  await expect(trash(page).getByRole("heading", { name: "Trash", exact: true })).toBeVisible();
}

test("a deleted event is in Trash, and goes back where it was", async ({ page }, info) => {
  await create(page, "Choir");
  await create(page, "Quiz night");
  await remove(page, "Choir");
  await remove(page, "Quiz night");
  await openTrash(page);
  const rows = trash(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  const choir = rows.filter({ hasText: "Choir" });
  await expect(choir).toContainText("Wednesday, 6 January 2027");
  await expect(choir).toContainText("Deleted 1 Nov");
  await accessible(page);
  if ((page.viewportSize()?.width ?? 1280) < 640)
    expect((await choir.getByRole("button").first().boundingBox())?.height).toBeGreaterThanOrEqual(
      44,
    );
  await page.screenshot({ path: info.outputPath("trash.png"), fullPage: true });
  await choir.getByRole("button", { name: "Restore Choir", exact: true }).click();
  await expect(rows).toHaveCount(1);
  // The keyboard goes on to the event that is left.
  await expect(rows.getByRole("button", { name: "Restore Quiz night", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(event(page, "Choir")).toHaveCount(1);
  await event(page, "Choir").click();
  await expect(details(page)).toContainText("Village hall");
  await page.reload();
  await expect(event(page, "Quiz night")).toHaveCount(0);
  await expect.poll(() => inPod(page)).toBe(1);
});

test("undoing a deletion leaves nothing in Trash", async ({ page }) => {
  await create(page, "Choir");
  await remove(page, "Choir");
  expect(await inPod(page)).toBe(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(event(page, "Choir")).toHaveCount(1);
  await expect.poll(() => inPod(page)).toBe(0);
  await openTrash(page);
  await expect(trash(page)).toContainText("Trash is empty");
  await accessible(page);
});

test("deleting for good asks first, one event or all of them", async ({ page }, info) => {
  for (const name of ["Choir", "Quiz night"]) {
    await create(page, name);
    await remove(page, name);
  }
  await openTrash(page);
  const ask = page.getByRole("alertdialog");
  const forever = page.getByRole("button", { name: "Delete forever Choir", exact: true });
  await forever.click();
  await expect(ask).toContainText("Delete 'Choir' forever?");
  await page.screenshot({ path: info.outputPath("ask.png") });
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(forever).toBeFocused();
  await forever.click();
  await ask.getByRole("button", { name: "Delete forever", exact: true }).click();
  await expect(trash(page).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Empty trash", exact: true }).click();
  await expect(ask).toContainText("1 event will be deleted forever");
  await ask.getByRole("button", { name: "Empty trash", exact: true }).click();
  await expect(trash(page)).toContainText("Trash is empty");
  await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeFocused();
  expect(await inPod(page)).toBe(0);
});

test("an event is gone from Trash after 30 days", async ({ page }) => {
  await create(page, "Choir");
  await remove(page, "Choir");
  await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
  await page.goto("/calendar/trash");
  await expect(trash(page).getByRole("listitem")).toHaveCount(1);
  await page.clock.setFixedTime(new Date("2026-12-02T12:00:00Z"));
  await page.reload();
  await expect(trash(page)).toContainText("Trash is empty");
  expect(await inPod(page)).toBe(0);
});

test("guests of an all-day event get an email, and no second event is made", async ({ page }) => {
  // Events can't hold all-day dates, so there is no invitation to share by link.
  await page.addInitScript(() => {
    // The draft opens the email app. Keep its address instead.
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.protocol === "mailto:") Object.assign(window, { emailed: this.href });
      else click.call(this);
    };
  });
  await page.goto(DAY);
  await page.getByRole("button", { name: "New event", exact: true }).last().click();
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("River walk");
  await form.getByRole("switch", { name: "All day", exact: true }).click();
  await form.getByLabel("Description", { exact: true }).fill("My own notes");
  for (const address of ["alex@example.org", "pat@example.org"]) {
    await form.getByRole("combobox", { name: "Guests", exact: true }).fill(address);
    await form.getByRole("button", { name: `Add ${address} by email`, exact: true }).click();
  }
  await form.getByRole("button", { name: "Save", exact: true }).click();
  const invite = page.getByRole("dialog", { name: "Event saved", exact: true });
  await expect(invite).toContainText("Your description stays here.");
  await accessible(page);
  await invite.getByRole("button", { name: "Email guests", exact: true }).click();
  await expect(invite).toBeHidden();
  const address = new URL(await page.evaluate(() => Reflect.get(window, "emailed") as string));
  expect(address.searchParams.get("bcc")).toBe("alex@example.org,pat@example.org");
  expect(address.searchParams.get("body")).not.toContain("My own notes");
  await expect(event(page, "River walk")).toHaveCount(1);
  await event(page, "River walk").click();
  await expect(details(page).getByRole("link", { name: "Email guests" })).toHaveAttribute(
    "href",
    address.href,
  );
  await expect(details(page)).toContainText("My own notes");
  await details(page).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(eventEditor(page).getByRole("list", { name: "Email invitations" })).toContainText(
    "alex@example.org",
  );
});

test("people can be invited to an event of one's own, in Events", async ({ page }, info) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/events?new=1")) asked.push(request.url());
  });
  await create(page, "Tea & cake", { allDay: true });
  await event(page, "Tea & cake").click();
  const invite = details(page).getByRole("link", { name: "Invite people in Events", exact: true });
  await expect(invite).toBeVisible();
  await accessible(page);
  await page.screenshot({ path: info.outputPath("invite.png") });
  expect(asked).toEqual([]);
  await invite.click();
  await expect(page).toHaveURL(/\/events\?new=1/);
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Tea & cake");
  await expect(page.getByText("Bring a chair & a cup.").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("events.png") });
  // The event stays, and nothing was made in Events by opening its form.
  await page.goto(DAY);
  await expect(event(page, "Tea & cake")).toHaveCount(1);
  expect(
    await page.evaluate(
      () =>
        window.__suiteDemoPod
          ?.snapshot()
          .resources.filter(
            ([url, { body }]) =>
              url.includes("/events/") && new TextDecoder().decode(body).includes("Tea & cake"),
          ).length,
    ),
  ).toBe(0);
});

test("an event saved on another day offers its invitations in the message", async ({
  page,
}, info) => {
  const back = encodeURIComponent("/calendar/day?d=2026-11-01");
  await page.goto(`/calendar/e/new?start=2026-11-18&return=${back}`);
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Book fair");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  const message = page.locator("[data-sonner-toast]").filter({ hasText: "Event saved" });
  await expect(message.getByRole("button", { name: "View", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("saved.png") });
  await message.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page).toHaveURL(/\/events\?new=1/);
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("Book fair");
});
