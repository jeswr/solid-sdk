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

test.describe("organising and being invited", () => {
  test.beforeEach(({ page }) => seedDemoSession(page));
  test.setTimeout(180_000);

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
    const reply = sent.find(({ method }) => method === "POST");
    expect(reply?.url).toBe(`${Pod}events/picnic/rsvps/`);
    expect(reply?.body).toContain("Tavi Moss");
    await accessible(page);
    // Neither the cover image's host nor anyone else learns that the invitation was opened.
    expect(elsewhere).toEqual([]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "You replied: Maybe" })).toBeVisible();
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
