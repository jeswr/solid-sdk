// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { historySettled } from "./history";

// Dates follow the browser's language; these tests read them in British English.
test.use({ locale: "en-GB" });

const OPEN_DAY = "Little Lantern open day";
const DRINKS = "Harbour Map launch drinks";
const card = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const saved = (page: Page) => expect(page.getByText("Saving…", { exact: true })).toHaveCount(0);
const more = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
/** The lists are in the sidebar on a wide window and above the page on a narrow one. */
const list = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Event lists" })
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .filter({ visible: true });
const accessible = async (page: Page) => {
  // Colours are only true once a dialog, message or theme has finished fading.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        ({ effect, playState }) =>
          playState !== "running" ||
          effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};
/** A large photo, as a phone would give it: noise, which hardly compresses. */
const photo = async (page: Page) =>
  Buffer.from(
    await page.evaluate(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 1800, height: 1200 });
      const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
      const pixels = pen.createImageData(1800, 1200);
      for (let at = 0; at < pixels.data.length; at++)
        pixels.data[at] = at % 4 === 3 ? 255 : (at * 7919) % 251;
      pen.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1] as string;
    }),
    "base64",
  );
/** The host's own look at the page that guests open. */
const openAsGuest = async (page: Page) => {
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  const opened = page.waitForEvent("popup");
  await page.getByRole("menuitem", { name: "See what guests see", exact: true }).click();
  // The menu's link gives the page no opener, so it may arrive as a page of the same browser.
  return opened;
};

test.describe("organising and being invited", () => {
  test.beforeEach(({ page }) => seedDemoSession(page));
  test.setTimeout(180_000);

  test("a long mail link leaves the event times and buttons in reach", async ({ page }) => {
    const description = `From this email: https://suite.example/mail/?message=${"a".repeat(220)}`;
    const query = new URLSearchParams({ new: "1", name: "Dinner", description });
    await page.goto(`/events?${query}`);
    const form = page.getByRole("dialog", { name: "New event" });
    await expect(form.getByLabel(/^Description/)).toHaveValue(description, { timeout: 60_000 });
    const size = page.viewportSize();
    if (!size) throw new Error("The test needs a viewport.");
    for (const width of [size.width, 320]) {
      await page.setViewportSize({ ...size, width });
      await expect.poll(() => form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      for (const field of ["Start date", "Start time", "End date", "End time"]) {
        const input = form.getByLabel(field, { exact: true });
        await expect(input).toBeVisible();
        // Leave room for the year and the time of day beside the native picker icons.
        expect((await input.boundingBox())?.width).toBeGreaterThanOrEqual(
          field.endsWith("date") ? 138 : 128,
        );
        expect(
          await input.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const bounds = el.closest('[role="dialog"]')?.getBoundingClientRect();
            return !!bounds && box.left >= bounds.left && box.right <= bounds.right;
          }),
        ).toBe(true);
      }
      for (const name of ["Cancel", "Save draft", "Publish"]) {
        await expect(form.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
      }
    }
  });

  // Calendar links here to invite people to one of its events.
  test("a link fills in a new event, and saves nothing until the person does", async ({ page }) => {
    const times = await page.evaluate(() =>
      ["2027-12-10T18:30", "2027-12-10T20:00"].map((time) => new Date(time).toISOString()),
    );
    const query = new URLSearchParams({
      new: "1",
      name: "Choir practice",
      start: times[0] as string,
      end: times[1] as string,
      place: "The Glasshouse",
      description: "Bring the green book.",
    });
    await page.goto(`/events?${query}`);
    const form = page.getByRole("dialog", { name: "New event" });
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Choir practice", {
      timeout: 60_000,
    });
    await expect(form.getByLabel("Start date", { exact: true })).toHaveValue("2027-12-10");
    await expect(form.getByLabel("Start time", { exact: true })).toHaveValue("18:30");
    await expect(form.getByLabel("End time", { exact: true })).toHaveValue("20:00");
    await expect(form.getByLabel("Place", { exact: true })).toHaveValue("The Glasshouse");
    await expect(form.getByLabel(/^Description/)).toHaveValue("Bring the green book.");
    // Neither a reload nor Back starts it again.
    await expect(page).toHaveURL(/\/events$/);
    await form.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Choir practice" })).toBeVisible();
    await saved(page);
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible();
    await expect(form).toHaveCount(0);
    await expect(card(page, "Choir practice")).toHaveCount(0);
  });

  test("an event is written, published, answered, edited, cancelled and deleted", async ({
    page,
  }) => {
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    await form.getByLabel("Name", { exact: true }).fill("Lanterns in the garden");
    await form.getByLabel("Start date", { exact: true }).fill("2027-12-10");
    await form.getByLabel("Start time", { exact: true }).fill("18:30");
    // The end keeps the evening's length.
    await expect(form.getByLabel("End date", { exact: true })).toHaveValue("2027-12-10");
    await expect(form.getByLabel("End time", { exact: true })).toHaveValue("21:30");
    await form.getByLabel("Place", { exact: true }).fill("The Glasshouse");
    await form.getByLabel(/^Anyone with the link/).check();
    await form.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Lanterns in the garden" })).toBeVisible();
    await expect(page.getByText("Friday 10 December 2027, 18:30 to 21:30")).toBeVisible();
    await saved(page);
    await expect(page).toHaveURL(/[?&]event=/);
    await expect(page.getByRole("button", { name: "Copy invite link", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Add yourself", exact: true }).click();
    await page.getByRole("button", { name: "Add me", exact: true }).click();
    await expect(page.getByText("You're on the list", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Replies" })).toContainText("Alice Wilder");
    await accessible(page);

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit event" });
    await edit.getByLabel("Name", { exact: true }).fill("Lanterns & supper");
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Lanterns & supper" })).toBeVisible();
    await saved(page);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Lanterns & supper" })).toBeVisible();

    await more(page, "Cancel event");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel event" }).click();
    await expect(page.getByText("Cancelled", { exact: true }).last()).toBeVisible();
    await saved(page);
    await more(page, "Delete");
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Deleted 'Lanterns & supper'", { exact: true })).toBeVisible();
    await list(page, "Cancelled").click();
    await expect(page).toHaveURL(/show=cancelled/);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(card(page, "Lanterns & supper")).toHaveCount(0);
  });

  test("a draft is deleted at once and brought back with Undo", async ({ page }) => {
    await page.goto("/events?show=drafts");
    await card(page, "Seed swap").getByRole("link").click({ timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "2 people invited" })).toBeVisible();
    await more(page, "Delete");
    await expect(page.getByText("Deleted 'Seed swap'", { exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]event=/);
    await expect(card(page, "Seed swap")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(card(page, "Seed swap")).toBeVisible();
    await saved(page);
    await page.reload();
    await card(page, "Seed swap").getByRole("link").click();
    await expect(page.getByRole("heading", { name: "2 people invited" })).toBeVisible();
  });

  test("an event that changed in another tab is not overwritten, and the form keeps what was typed", async ({
    page,
    context,
  }) => {
    await page.goto("/events");
    await card(page, OPEN_DAY).getByRole("link").click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit event" });
    await form.getByLabel("Description (optional)", { exact: true }).fill("Typed before the clash");

    const other = await context.newPage();
    await seedDemoSession(other);
    await other.goto(page.url());
    await other.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 60_000 });
    const theirs = other.getByRole("dialog", { name: "Edit event" });
    await theirs.getByLabel("Place", { exact: true }).fill("The long barn");
    await theirs.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(theirs).toHaveCount(0);
    await saved(other);
    await other.close();

    await form.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(form.getByRole("alert")).toContainText("changed or deleted after you opened it");
    await expect(form.getByLabel("Description (optional)", { exact: true })).toHaveValue(
      "Typed before the clash",
    );
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await page
      .getByRole("alertdialog", { name: "Discard your changes?" })
      .getByRole("button", { name: "Discard" })
      .click();
    await expect(form).toHaveCount(0);
    await expect(page.getByText(/The long barn/).first()).toBeVisible();
  });

  test("a form with unsaved work asks before it closes, and keeps to the window's left edge", async ({
    page,
  }) => {
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    const title = form.getByRole("heading", { name: "New event" });
    expect(await title.evaluate((node) => getComputedStyle(node).textAlign)).toBe("start");
    // Each date and its time share a line, with nothing written under them.
    const [day, time] = await Promise.all(
      ["Start date", "Start time"].map((name) =>
        form.getByLabel(name, { exact: true }).boundingBox(),
      ),
    );
    expect(day?.y).toBe(time?.y);
    await expect(form.getByText(/Try tomorrow/)).toHaveCount(0);
    // An untouched form closes at once.
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await page.getByRole("button", { name: "New event", exact: true }).click();
    await form.getByLabel("Name", { exact: true }).fill("Half written");
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    const ask = page.getByRole("alertdialog", { name: "Discard this event?" });
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Half written");
    await page.keyboard.press("Escape");
    await ask.getByRole("button", { name: "Discard" }).click();
    await expect(form).toHaveCount(0);
  });

  test("guests are added and taken off an event that already exists", async ({ page }) => {
    await page.goto("/events");
    await card(page, DRINKS).getByRole("link").click({ timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "3 people invited" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Replies" })).toContainText("No answer yet");
    await page.getByRole("button", { name: "Invite people", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Invite people" });
    // The suggestions open below the field, not over it, and leave what follows where it was.
    const remove = dialog.getByRole("button", { name: "Remove Bob Meadow" });
    const before = await remove.boundingBox();
    await dialog.getByRole("combobox").click();
    const suggestions = await dialog.getByRole("listbox").boundingBox();
    const field = await dialog.getByRole("combobox").boundingBox();
    if (!suggestions || !field) throw new Error("The picker is not shown");
    expect(suggestions.y).toBeGreaterThanOrEqual(field.y + field.height);
    expect(await remove.boundingBox()).toEqual(before);
    await dialog.getByRole("combobox").fill("https://carol.demo.pod/profile/card#me");
    await dialog.getByRole("combobox").press("Enter");
    await dialog.getByRole("button", { name: "Invite 1 person", exact: true }).click();
    await expect(page.getByRole("heading", { name: "4 people invited" })).toBeVisible();
    await page.getByRole("button", { name: "Invite people", exact: true }).click();
    await dialog.getByRole("button", { name: "Remove Maya Quill" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(dialog.getByRole("button", { name: "Remove Maya Quill" })).toHaveCount(0);
    await accessible(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "3 people invited" })).toBeVisible();
    await historySettled(page);
    await page.reload();
    await expect(page.getByRole("heading", { name: "3 people invited" })).toBeVisible();
  });

  test("an invitation in the inbox is opened, answered and remembered", async ({ page }) => {
    await page.goto("/events");
    await page.getByRole("link", { name: "1 invitation is waiting for your reply" }).click();
    await expect(page).toHaveURL(/show=invited/);
    // Nothing the sender wrote is shown as fact before the invitation is opened.
    await expect(card(page, "Event invitation")).toContainText("Claims to be from alex.demo.pod");
    await card(page, "Event invitation").getByRole("link").click();
    await expect(page.getByRole("heading", { name: "Book club at Alex's" })).toBeVisible();
    await expect(page.getByText("Hosted by Alex Fern")).toBeVisible();
    await page.getByLabel("Note for the host (optional)").fill("No mushrooms, please");
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
    await accessible(page);
    await page
      .getByRole("link", { name: "Invited", exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(card(page, "Book club at Alex's")).toContainText("You replied: Going");
    await page.reload();
    await expect(card(page, "Book club at Alex's")).toContainText("You replied: Going");
  });

  test("an accepted invitation is in the calendar by itself, until the answer is no", async ({
    page,
  }) => {
    await page.goto("/events?show=invited");
    await card(page, "Event invitation").getByRole("link").click();
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByText(/^'Book club at Alex's' is in your .+ calendar$/)).toBeVisible();
    await saved(page);
    await page.goto("/calendar/agenda");
    const entry = page.getByRole("button", { name: /Book club at Alex's/ });
    await entry.first().click();
    // Someone else's event isn't the person's to invite others to.
    await expect(page.getByRole("link", { name: "Invite people in Events" })).toHaveCount(0);
    await page.getByRole("link", { name: "Open the invitation in Events", exact: true }).click();
    await expect(page.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
    await page.getByRole("button", { name: "Can't go", exact: true }).click();
    await page.getByRole("button", { name: "Update reply", exact: true }).click();
    await expect(
      page.getByText("'Book club at Alex's' is no longer in your calendar"),
    ).toBeVisible();
    await saved(page);
    await page.goto("/calendar/agenda");
    await expect(page.locator("main")).toBeVisible();
    await expect(page.getByRole("button", { name: "Load more", exact: true })).toBeVisible();
    await expect(page.locator(".cal-screen .cal-warning")).toHaveCount(0);
    await expect(entry).toHaveCount(0);
  });

  test("an event has a picture from the device, which its guests see at once", async ({ page }) => {
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    await form.getByLabel("Name", { exact: true }).fill("Kite morning");
    await form.getByLabel(/^Anyone with the link/).check();
    const input = form.getByLabel("Picture", { exact: true });
    await input.setInputFiles({
      name: "notes.png",
      mimeType: "image/png",
      buffer: Buffer.from("not a picture"),
    });
    await expect(form.getByRole("alert")).toContainText("can't open that picture");
    await input.setInputFiles({
      name: "kites.png",
      mimeType: "image/png",
      buffer: await photo(page),
    });
    const picture = form.getByRole("img", { name: "Chosen for this event" });
    await expect(picture).toBeVisible({ timeout: 30_000 });
    await expect(form.getByRole("alert")).toHaveCount(0);
    const kept = (await picture.getAttribute("src")) ?? "";
    expect(kept).toMatch(/^data:image\/(webp|jpeg);base64,/);
    // Small enough for every guest's phone, however large the photo was.
    expect(kept.length).toBeLessThan(164_000);
    // Two quick presses still make one event.
    await form.getByRole("button", { name: "Publish", exact: true }).dblclick();
    await expect(page.getByRole("heading", { name: "Kite morning" })).toBeVisible();
    await saved(page);
    await page.goto("/events");
    await expect(card(page, "Kite morning")).toHaveCount(1);
    await expect(card(page, "Kite morning").locator("img")).toHaveAttribute("src", kept);
    // An event without a picture leaves no gap for one.
    await expect(card(page, OPEN_DAY).locator("img")).toHaveCount(0);
    await card(page, "Kite morning").getByRole("link").click();
    await expect(page.locator(".ev-cover-image")).toHaveAttribute("src", kept);
    const guest = await openAsGuest(page);
    await expect(guest.getByRole("heading", { name: "Kite morning" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(guest.locator(".ev-cover-image")).toHaveAttribute("src", kept);
    await guest.close();

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit event" });
    // A copy keeps the picture, and taking it off one leaves the other alone.
    await edit.getByRole("button", { name: "Cancel", exact: true }).click();
    await more(page, "Duplicate");
    const copy = page.getByRole("dialog", { name: "Duplicate event" });
    await expect(copy.getByRole("img", { name: "Chosen for this event" })).toBeVisible();
    await copy.getByLabel("Name", { exact: true }).fill("Kite evening");
    await copy.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
    await expect(page.locator(".ev-cover-image")).toHaveAttribute("src", kept);
    await saved(page);
    await page.goto("/events");
    await card(page, "Kite morning").getByRole("link").click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await edit.getByRole("button", { name: "Remove picture" }).click();
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(edit).toHaveCount(0);
    await expect(page.getByText("Changes saved", { exact: true })).toBeVisible();
    await saved(page);
    await expect(page.locator(".ev-cover-image")).toHaveCount(0);
    await page.goto("/events?show=drafts");
    await expect(card(page, "Kite evening").locator("img")).toBeVisible();
  });

  test("the host shows guests who's coming, and takes the list away again", async ({ page }) => {
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    await form.getByLabel("Name", { exact: true }).fill("Canal walk");
    await form.getByLabel(/^Anyone with the link/).check();
    // Nobody but the host sees it unless the host says so.
    await expect(form.getByLabel(/^Guests can see who's coming/)).not.toBeChecked();
    await form.getByRole("button", { name: "Publish", exact: true }).click();
    const replies = page.getByRole("region", { name: "Replies" });
    await expect(replies).toContainText("Only you see this list");
    await saved(page);
    let guest = await openAsGuest(page);
    await expect(guest.getByText("Only the host can see your reply.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(guest.getByRole("region", { name: "Who's coming" })).toHaveCount(0);
    await guest.close();

    await replies.getByRole("button", { name: "Show to guests" }).click();
    const ask = page.getByRole("alertdialog", { name: "Show guests who's coming?" });
    await accessible(page);
    await ask.getByRole("button", { name: "Show to guests" }).click();
    await expect(replies).toContainText("Guests can see who's coming");
    await saved(page);
    await page.getByRole("button", { name: "Add yourself", exact: true }).click();
    // Servers date replies to the second. One from the very second the list began may be from
    // before guests were told of it, so it is left out.
    await page.waitForTimeout(1_500);
    await page.getByRole("button", { name: "Add me", exact: true }).click();
    await expect(page.getByText("You're on the list", { exact: true })).toBeVisible();
    await expect(replies).toContainText("Alice Wilder");
    guest = await openAsGuest(page);
    const coming = guest.getByRole("region", { name: "Who's coming" });
    await expect(async () => {
      await guest.reload();
      await expect(coming).toContainText("Alice Wilder", { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    await accessible(guest);

    await replies.getByRole("button", { name: "Hide from guests" }).click();
    await expect(replies).toContainText("Only you see this list");
    await saved(page);
    await guest.reload();
    await expect(guest.getByRole("heading", { name: "Canal walk" })).toBeVisible();
    await expect(coming).toHaveCount(0);
    await guest.close();
  });

  test("a change of time or place asks whether to tell guests, and tells nobody by itself", async ({
    page,
  }) => {
    await page.goto("/events");
    await card(page, DRINKS).getByRole("link").click({ timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "3 people invited" })).toBeVisible();
    const edit = async (field: string, value: string) => {
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Edit event" });
      await form.getByLabel(field, { exact: true }).fill(value);
      await form.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(form).toHaveCount(0);
      await saved(page);
    };
    const ask = page.getByRole("region", { name: "Tell your guests?" });
    await edit("Description (optional)", "Bring a friend.");
    await expect(page.getByText("Bring a friend.")).toBeVisible();
    await expect(ask).toHaveCount(0);
    await edit("Place", "The Glasshouse");
    await expect(ask).toContainText("You changed the place.");
    await expect(ask).toBeInViewport({ ratio: 1 });
    await accessible(page);
    await ask.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("heading", { name: DRINKS })).toBeFocused();
    await edit("Place", "The long barn");
    await ask.getByRole("button", { name: "Tell 3 guests", exact: true }).click();
    // Everyone is named: whoever heard of it, and whoever has to be told another way.
    const told = page.getByText(/Solid inbox of|through their inbox/).first();
    for (const name of ["Bob Meadow", "Sam", "Maya Quill"]) await expect(told).toContainText(name);
    await expect(ask).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: DRINKS })).toBeVisible();
    await expect(ask).toHaveCount(0);
  });

  test("a wrong date is explained beside it, and cancelling leaves the keyboard on the event", async ({
    page,
  }) => {
    await page.goto("/events");
    await card(page, OPEN_DAY).getByRole("link").click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit event" });
    await form.getByLabel("End date", { exact: true }).fill("2020-01-01");
    await form.getByRole("button", { name: "Save changes", exact: true }).click();
    const end = form.getByLabel("End date", { exact: true });
    await expect(end).toBeFocused();
    await expect(end).toHaveAttribute("aria-invalid", "true");
    await expect(end).toHaveAccessibleDescription("The end must be after the start.");
    await accessible(page);
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Discard", exact: true }).click();
    await more(page, "Cancel event");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel event" }).click();
    await expect(page.getByRole("heading", { name: OPEN_DAY })).toBeFocused();
  });

  test("a draft changes who it is for, and a published event opens to its link after a question", async ({
    page,
  }) => {
    await page.goto("/events?show=drafts");
    await card(page, "Seed swap").getByRole("link").click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit event" });
    await form.getByLabel(/^Anyone with the link/).check();
    await form.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(form).toHaveCount(0);
    await saved(page);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(form.getByLabel(/^Anyone with the link/)).toBeChecked();
    await form.getByLabel(/^Only people I invite/).check();
    await form.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(form).toHaveCount(0);
    await saved(page);

    await page.goto("/events");
    await card(page, DRINKS).getByRole("link").click();
    await more(page, "Let anyone with the link open it");
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("without an account");
    await accessible(page);
    await ask.getByRole("button", { name: "Let anyone open it", exact: true }).click();
    await expect(page.getByText("Anyone with the link can open it now")).toBeVisible();
    await saved(page);
    await page.reload();
    await expect(page.getByRole("button", { name: "Copy invite link", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await expect(
      page.getByRole("menuitem", { name: "Let anyone with the link open it" }),
    ).toHaveCount(0);
  });

  test("a new event is written without scrolling past its buttons, and its address opens a map", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    for (const name of ["Publish", "Save draft"])
      await expect(form.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
    await form.getByLabel("Name", { exact: true }).fill("Tide pools");
    await form.getByLabel("Address", { exact: true }).fill("Harbour steps, Merewick");
    await form.getByRole("button", { name: "Add an online link", exact: true }).click();
    await expect(form.getByLabel("Online link", { exact: true })).toBeFocused();
    await form.getByLabel("Online link", { exact: true }).fill("https://meet.example/tide");
    await form.getByRole("button", { name: "Save draft", exact: true }).click();
    const map = page.getByRole("link", { name: /Harbour steps, Merewick/ });
    await expect(map).toHaveAttribute(
      "href",
      "https://www.openstreetmap.org/search?query=Harbour+steps%2C+Merewick",
    );
    await expect(map).toHaveAttribute("rel", /noreferrer/);
  });

  // A reload lost it all, and a phone can close the page while its camera is open.
  test("a new event that was being written is there again after a reload", async ({ page }) => {
    await page.goto("/events");
    await expect(card(page, OPEN_DAY)).toBeVisible({ timeout: 60_000 });
    const start = () =>
      page
        .getByRole("button", { name: "New event", exact: true })
        .filter({ visible: true })
        .click();
    const form = page.getByRole("dialog", { name: "New event" });
    const name = form.getByLabel("Name", { exact: true });
    const kept = form.getByText("This is what you had written before.");
    await start();
    await name.fill("Lantern making");
    await form.getByLabel("Start date", { exact: true }).fill("2027-12-10");
    await form.getByLabel("Place", { exact: true }).fill("The Glasshouse");
    await form.getByLabel("Picture", { exact: true }).setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer: await photo(page),
    });
    await expect(form.getByRole("img", { name: "Chosen for this event" })).toBeVisible();
    await form
      .getByRole("combobox", { name: "Guests" })
      .fill("https://carol.demo.pod/profile/card#me");
    await form.getByRole("combobox", { name: "Guests" }).press("Enter");
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();

    await start();
    await expect(kept).toBeVisible();
    await expect(name).toHaveValue("Lantern making");
    await expect(form.getByLabel("Start date", { exact: true })).toHaveValue("2027-12-10");
    await expect(form.getByLabel("Place", { exact: true })).toHaveValue("The Glasshouse");
    await expect(form.getByRole("img", { name: "Chosen for this event" })).toBeVisible();
    await expect(form.getByLabel("Selected people")).toContainText("carol.demo.pod");
    await accessible(page);
    await form.getByRole("button", { name: "Start again", exact: true }).click();
    const discard = page.getByRole("alertdialog", { name: "Discard this event?" });
    await discard.getByRole("button", { name: "Keep editing" }).click();
    await expect(name).toHaveValue("Lantern making");
    await form.getByRole("button", { name: "Start again", exact: true }).click();
    await discard.getByRole("button", { name: "Discard" }).click();
    await expect(kept).toHaveCount(0);
    await expect(name).toHaveValue("");
    await name.fill("Lantern making again");
    await form.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(form).toHaveCount(0);
    await saved(page);
    await page.goto("/events");
    await start();
    await expect(kept).toHaveCount(0);
    await expect(name).toHaveValue("");
  });

  test("the host deletes a reply that shouldn't be there", async ({ page }) => {
    await page.goto("/events");
    await card(page, OPEN_DAY).getByRole("link").click({ timeout: 60_000 });
    const replies = page.getByRole("region", { name: "Replies" });
    await expect(replies).toContainText("6 going, including 3 extra guests.");
    const remove = replies.getByRole("button", { name: "Delete the reply from Carol Wilder" });
    await remove.click();
    const question = page.getByRole("alertdialog", { name: "Delete this reply?" });
    await expect(question).toContainText("can't be undone");
    await accessible(page);
    await question.getByRole("button", { name: "Keep" }).click();
    await expect(remove).toBeFocused();
    await remove.click();
    await question.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Reply deleted", { exact: true })).toBeVisible();
    await expect(remove).toHaveCount(0);
    await expect(replies.getByRole("heading", { name: "Replies" })).toBeFocused();
    await expect(replies).toContainText("3 going, including 1 extra guest.");
  });

  test("the host copies who is coming, extra guests and notes included", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/events");
    await card(page, OPEN_DAY).getByRole("link").click({ timeout: 60_000 });
    const replies = page.getByRole("region", { name: "Replies" });
    await expect(replies).toContainText("6 going, including 3 extra guests.");
    await more(page, "Copy guest list");
    await expect(page.getByText("Guest list copied", { exact: true })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("Going (6, including 3 extra guests)");
    expect(text).toContain("- Carol Wilder +2: The children want to plant something.");
  });

  test("a past event is found again and starts the next one", async ({ page }) => {
    await page.goto("/events?show=past");
    const last = page.getByRole("article").first();
    await expect(last).toBeVisible({ timeout: 60_000 });
    const name = (await last.getByRole("heading").textContent()) ?? "";
    await last.getByRole("link").click();
    await expect(page.getByText("Ended", { exact: true })).toBeVisible();
    await more(page, "Duplicate");
    const form = page.getByRole("dialog", { name: "Duplicate event" });
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(name);
    const day = await form.getByLabel("Start date", { exact: true }).inputValue();
    expect(+new Date(`${day}T23:59:59`)).toBeGreaterThan(Date.now());
    await form.getByLabel("Name", { exact: true }).fill(`${name} again`);
    await form.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByRole("heading", { name: `${name} again` })).toBeVisible();
    await saved(page);
    // Back goes to where it was opened from, and the old event is as it was.
    await page.goto("/events?show=past");
    await expect(card(page, name)).toBeVisible();
    await list(page, "Drafts").click();
    await expect(card(page, `${name} again`)).toBeVisible();
  });

  test("showing who's coming stays the host's choice after an event is opened to its link", async ({
    page,
  }) => {
    await page.goto("/events");
    await card(page, DRINKS).getByRole("link").click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Change who can open it", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Let anyone open it" }).click();
    const replies = page.getByRole("region", { name: "Replies" });
    await expect(replies).toContainText("Only you see this list");
    await saved(page);
    await replies.getByRole("button", { name: "Show to guests" }).click();
    const ask = page.getByRole("alertdialog", { name: "Show guests who's coming?" });
    await expect(ask).toContainText("already answered won't be on the list");
    await ask.getByRole("button", { name: "Show to guests" }).click();
    await expect(replies).toContainText("Guests can see who's coming");
    await saved(page);
    const guest = await openAsGuest(page);
    await expect(guest.getByRole("region", { name: "Who's coming" })).toContainText(
      "Nobody is on the list yet",
      { timeout: 60_000 },
    );
    await guest.close();
  });

  for (const width of [375, 768, 1280])
    test(`events fit a ${width}px window in both themes`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/events");
      await expect(card(page, OPEN_DAY)).toContainText("going", { timeout: 60_000 });
      const check = async () => {
        for (const dark of [false, true]) {
          await page.evaluate(
            (value) => document.documentElement.classList.toggle("dark", value),
            dark,
          );
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          await accessible(page);
        }
      };
      await check();
      await card(page, OPEN_DAY).getByRole("link").click();
      await expect(page.getByRole("region", { name: "Replies" })).toContainText("Carol Wilder");
      await check();
      // One way to make an event at every width: the sidebar's, the page's, or a phone's +.
      await page.getByRole("link", { name: "Upcoming", exact: true }).last().click();
      await expect(card(page, OPEN_DAY)).toBeVisible();
      await expect(page.getByRole("button", { name: "New event", exact: true })).toHaveCount(1);
      await page.getByRole("button", { name: "New event", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "New event" })).toBeVisible();
      await check();
    });
});

test.describe("a guest with only the link", () => {
  const Pod = "https://host.example/";
  const Event = `${Pod}events/picnic/index.ttl`;
  const Link = `/events/view?event=${encodeURIComponent(Event)}`;

  test("sees the event, saves it to a calendar and replies without an account", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const sent: { method: string; url: string; body: string | null }[] = [];
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-expose-headers": "*",
    };
    await page.route(`${Pod}**`, async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      sent.push({ method: request.method(), url: request.url(), body: request.postData() });
      if (request.method() === "POST")
        return route.fulfill({
          status: 201,
          headers: { ...cors, location: `${Pod}events/picnic/rsvps/one.ttl` },
        });
      if (request.url() !== Event) return route.fulfill({ status: 404, headers: cors });
      return route.fulfill({
        headers: { ...cors, "content-type": "text/turtle", etag: '"1"' },
        body: `@prefix s: <https://schema.org/>. @prefix ev: <https://jeswr.org/ns/events#>.
          @prefix dct: <http://purl.org/dc/terms/>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
          <#it> a s:Event; s:name "Riverside picnic"; s:organizer <${Pod}profile#me>;
            s:startDate "2030-06-01T12:00:00Z"^^xsd:dateTime; s:location "Willow bank";
            s:image <https://images.example/picnic.jpg>;
            s:eventStatus s:EventScheduled; ev:visibility "link"; ev:guestListVisible false;
            ev:publication "published"; dct:created "2030-01-01T00:00:00Z"^^xsd:dateTime;
            dct:modified "2030-01-01T00:00:00Z"^^xsd:dateTime.`,
      });
    });
    const elsewhere: string[] = [];
    page.on("request", (request) => {
      const { protocol, hostname } = new URL(request.url());
      if (
        /^https?:$/.test(protocol) &&
        !["127.0.0.1", "localhost", "host.example"].includes(hostname)
      )
        elsewhere.push(request.url());
    });
    await page.goto(Link);
    await expect(page.getByRole("heading", { name: "Riverside picnic" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("Willow bank")).toBeVisible();
    const file = page.waitForEvent("download");
    await page.getByRole("button", { name: "Add to calendar", exact: true }).click();
    expect((await file).suggestedFilename()).toBe("Riverside-picnic.ics");
    await page.getByLabel("Your name", { exact: true }).fill("Tavi Moss");
    await page.getByRole("button", { name: "Maybe", exact: true }).click();
    await page.getByRole("button", { name: "Send reply", exact: true }).click();
    await expect(page.getByRole("heading", { name: "You replied: Maybe" })).toBeVisible();
    // The answer shows at once, while it is on its way.
    const reply = () => sent.find(({ method }) => method === "POST");
    await expect.poll(() => reply()?.url).toBe(`${Pod}events/picnic/rsvps/`);
    expect(reply()?.body).toContain("Tavi Moss");
    await accessible(page);
    // Neither the cover image's host nor anyone else learns that the invitation was opened.
    expect(elsewhere).toEqual([]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "You replied: Maybe" })).toBeVisible();
  });

  test("is told what changed since they answered, and changes the answer", async ({ page }) => {
    test.setTimeout(120_000);
    const plan = { start: "2030-06-01T12:00:00Z", place: "Willow bank", list: false };
    const guests = ["Bo Reed"];
    const replies: string[] = [];
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-expose-headers": "*",
    };
    const prefixes = `@prefix s: <https://schema.org/>. @prefix ev: <https://jeswr.org/ns/events#>.
      @prefix dct: <http://purl.org/dc/terms/>. @prefix xsd: <http://www.w3.org/2001/XMLSchema#>.`;
    const turtle = (body: string) => ({
      headers: { ...headers, "content-type": "text/turtle", etag: '"1"' },
      body: `${prefixes}\n${body}`,
    });
    await page.route(`${Pod}**`, async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (request.method() === "POST") {
        replies.push(request.postData() ?? "");
        return route.fulfill({
          status: 201,
          headers: { ...headers, location: `${Pod}events/picnic/rsvps/${replies.length}.ttl` },
        });
      }
      if (request.url() === Event)
        return route.fulfill(
          turtle(`<#it> a s:Event; s:name "Riverside picnic"; s:organizer <${Pod}profile#me>;
            s:startDate "${plan.start}"^^xsd:dateTime; s:location "${plan.place}";
            s:eventStatus s:EventScheduled; ev:visibility "link";
            ev:guestListVisible ${plan.list}; ev:publication "published";
            dct:created "2026-01-01T00:00:00Z"^^xsd:dateTime;
            dct:modified "2026-01-01T00:00:00Z"^^xsd:dateTime.`),
        );
      if (plan.list && request.url() === `${Pod}events/picnic/guest-list.ttl`)
        return route.fulfill(
          turtle(
            `<> dct:created "2026-01-01T00:00:00Z"^^xsd:dateTime. ${guests
              .map(
                (name, index) =>
                  `<#guest-${index + 1}> a s:RsvpAction; s:object <${Event}#it>; s:name "${name}"; s:rsvpResponse s:RsvpResponseYes.`,
              )
              .join("\n")}`,
          ),
        );
      return route.fulfill({ status: 404, headers });
    });
    await page.goto(Link);
    const reply = page.getByRole("button", { name: "Send reply", exact: true });
    await expect(page.getByText("Only the host can see your reply.")).toBeVisible({
      timeout: 60_000,
    });
    await page.getByLabel("Your name", { exact: true }).fill("Tavi Moss");
    // The host turns the list on while the form is open: the guest is told before anything goes.
    plan.list = true;
    await reply.click();
    await expect(page.getByText(/Your reply wasn't sent/)).toBeVisible();
    expect(replies).toEqual([]);
    await expect(page.getByText(/^Anyone with the link can see your name/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Who's coming" })).toContainText("Bo Reed");
    await accessible(page);
    await reply.click();
    await expect(page.getByText("Your reply has been sent")).toBeVisible();
    await expect(page.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
    expect(replies).toHaveLength(1);

    plan.start = "2030-06-02T15:00:00Z";
    plan.place = "The boathouse";
    await page.reload();
    const changed = page.getByText("The time and place have changed since you replied.");
    await expect(changed).toBeVisible();
    await expect(page.getByText(/It was Saturday 1 June 2030.*at Willow bank/)).toBeVisible();
    await accessible(page);
    await page.getByRole("button", { name: "Can't go", exact: true }).click();
    await page.getByRole("button", { name: "Update reply", exact: true }).click();
    // The answer is kept before the page says that the change has been seen.
    await expect(changed).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "You replied: Can't go" })).toBeVisible();
    expect(replies).toHaveLength(2);
    expect(replies[1]).toContain("RsvpResponseNo");
  });

  test("is told to sign in when the event is for invited guests only", async ({ page }) => {
    await page.route(`${Pod}**`, (route) =>
      route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*" } }),
    );
    await page.goto(Link);
    await expect(
      page.getByRole("heading", { name: "This invitation is only for invited guests" }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  });
});
