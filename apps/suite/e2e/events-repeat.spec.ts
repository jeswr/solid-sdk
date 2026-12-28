// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { parseRdf } from "@jeswr/fetch-rdf";
import { EVENT_STATUS, entities, RSVP_RESPONSE, type RsvpData } from "@jeswr/solid-events";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.use({ locale: "en-GB", timezoneId: "Europe/London", actionTimeout: 20_000 });
test.setTimeout(150_000);

const dates = (page: Page) => page.getByRole("radiogroup", { name: "Dates" });
const day = (page: Page, index: number) => dates(page).getByRole("radio").nth(index);
const button = (where: Page | Locator, name: string) =>
  where.getByRole("button", { name, exact: true });
const saved = (page: Page) => expect(page.getByText("Saving…", { exact: true })).toHaveCount(0);

/** The radio is visually hidden. Its entire label, including the focus outline, must be visible. */
async function visibleDay(page: Page, index: number) {
  await expect(day(page, index)).toBeFocused();
  await expect(dates(page).locator("label").nth(index)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width as number,
  );
}

async function accessible(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== "running" ||
          animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

test.describe("hosting a series", () => {
  test.beforeEach(({ page }) => seedDemoSession(page));

  test("a blocked draft warns, and editing a copy keeps both unfinished events through reload", async ({
    page,
  }) => {
    await page.goto("/events");
    // The demo writes examples one at a time. Check that the one we will copy
    // exists before interrupting the page with a reload.
    const games = page.getByRole("article", { name: "Board games night" });
    await expect(games).toBeVisible({ timeout: 60_000 });
    const form = page.getByRole("dialog", { name: "New event" });
    const name = form.getByLabel("Name", { exact: true });
    await button(page, "New event").click({ timeout: 60_000 });
    // Refuse the next attempt to keep this form, as when the tab runs out of storage.
    await page.evaluate(() => {
      const keep = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === sessionStorage && key.startsWith("events:form:")) {
          Storage.prototype.setItem = keep;
          throw new DOMException("Full", "QuotaExceededError");
        }
        keep.call(this, key, value);
      };
    });
    await name.fill("Choir");
    const warning = form.getByRole("alert").filter({ hasText: "Keep this form open" });
    await expect(warning).toBeVisible();
    await expect(name).toHaveValue("Choir");
    await name.fill("Choir practice");
    await expect(warning).toHaveCount(0);
    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await games.getByRole("link").click();
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
    const copy = page.getByRole("dialog", { name: "Duplicate event" });
    await copy.getByLabel("Name", { exact: true }).fill("Thursday games");
    await page.goto("/events");
    await button(page, "New event").click();
    await expect(name).toHaveValue("Thursday games");
    await button(form, "Cancel").click();
    await button(page.getByRole("alertdialog", { name: "Discard this event?" }), "Discard").click();
    await button(page, "New event").click();
    await expect(name).toHaveValue("Choir practice");
  });

  test("a long address from Mail fits in New event, with the description and actions intact", async ({
    page,
  }) => {
    const description = `From the email\nhttps://suite.example/mail/t/${"bWFpbGJveA".repeat(40)}`;
    const name = "Choir rehearsal";
    await page.goto(`/events?${new URLSearchParams({ new: "1", name, description })}`);
    const form = page.getByRole("dialog", { name: "New event" });
    await expect(form.getByLabel(/^Description/)).toHaveValue(description, { timeout: 60_000 });
    expect(
      await form.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
    ).toBeLessThanOrEqual(1);
    for (const field of [
      form.getByLabel("Start time", { exact: true }),
      form.getByLabel("End time", { exact: true }),
      button(form, "Cancel"),
      button(form, "Save draft"),
      button(form, "Publish"),
    ]) {
      await field.focus();
      await expect(field).toBeInViewport({ ratio: 1 });
      expect(await form.evaluate((dialog) => dialog.scrollLeft)).toBe(0);
    }
    await button(form, "Save draft").press("Enter");
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await saved(page);
    await page.reload();
    await expect(page.getByText(description, { exact: true })).toBeVisible();
  });

  test("Custom keeps its weekday and count, and the keyboard reaches dates beyond the first eight", async ({
    page,
  }) => {
    const name = "Studio mornings";
    await page.goto("/events");
    await button(page, "New event").click({ timeout: 60_000 });
    const form = page.getByRole("dialog", { name: "New event" });
    await form.getByLabel("Name", { exact: true }).fill(name);
    await form.getByLabel("Start date", { exact: true }).fill("2030-01-08");
    await form.getByLabel("Start time", { exact: true }).fill("10:30");
    await form.getByLabel("Repeats", { exact: true }).selectOption({ label: "Custom…" });
    await form.getByLabel("Every how many").fill("2");
    await form.getByLabel("Days, weeks or months").selectOption("month");
    await form.getByLabel("On", { exact: true }).selectOption({ label: "the second Tuesday" });
    await form.getByLabel("Ends repeating").selectOption("count");
    // Neither a valid rule nor its defaults can recover an unfinished schedule.
    await form.getByLabel(/^Number of dates/).fill("");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await button(page, "New event").click();
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(name);
    await expect(form.getByLabel("Every how many")).toHaveValue("2");
    await expect(form.getByLabel("Days, weeks or months")).toHaveValue("month");
    await expect(form.getByLabel("On", { exact: true })).toHaveValue("weekday");
    await expect(form.getByLabel("Ends repeating")).toHaveValue("count");
    await expect(form.getByLabel(/^Number of dates/)).toHaveValue("");
    await form.getByLabel(/^Number of dates/).fill("12");
    await form.getByLabel(/^Anyone with the link/).check();
    await accessible(page);
    await button(form, "Publish").click();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await saved(page);
    const summary = page.getByText("Every 2 months on the second Tuesday, 12 dates in all");
    await expect(summary).toBeVisible();
    await page.reload();
    await expect(summary).toBeVisible();
    await expect(dates(page).getByRole("radio")).toHaveCount(8);
    await day(page, 0).focus();
    for (let i = 1; i <= 7; i++) {
      await page.keyboard.press("ArrowRight");
      await expect(day(page, i)).toBeChecked();
      await visibleDay(page, i);
    }
    await page.keyboard.press("Tab");
    await expect(button(dates(page), "More dates")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dates(page).getByRole("radio")).toHaveCount(12);
    await visibleDay(page, 8);
    await page.keyboard.press("Space");
    await expect(day(page, 8)).toBeChecked();
    await expect(day(page, 8)).toHaveValue("2031-05-13");
    await expect(
      page.locator("time").filter({ hasText: "Tuesday 13 May 2031, 10:30" }),
    ).toBeVisible();
    await button(page, "Edit").click();
    const edit = page.getByRole("dialog", { name: "Edit event" });
    await expect(edit.getByLabel("Repeats", { exact: true })).toHaveValue("custom");
    await expect(edit.getByLabel(/^Number of dates/)).toHaveValue("12");
    await edit.getByLabel("Place", { exact: true }).fill("Studio 3");
    await button(edit, "Save changes").click();
    await expect(page.getByText("Studio 3", { exact: true })).toBeVisible();
    await saved(page);
    await expect(summary).toBeVisible();
    await accessible(page);
  });

  test("a host sees each date's replies and can call off just one date or bring it back", async ({
    page,
  }) => {
    const title = "Board games night";
    await page.goto("/events");
    await page.getByRole("article", { name: title }).getByRole("link").click({ timeout: 60_000 });
    const replies = page.getByRole("region", { name: /^Replies for / });
    await expect(replies).toContainText("At my sister's this time.");
    await day(page, 0).press("ArrowRight");
    await expect(day(page, 1)).toBeChecked();
    await expect(replies).not.toContainText("At my sister's this time.");
    await expect(replies).toContainText("I'll bring Harbour Lines.");
    await button(page, "Call off this date").click();
    const question = page.getByRole("alertdialog");
    await expect(question).toHaveAccessibleName(/^Call off Tuesday/);
    await button(question, "Call it off").click();
    const prompt = page.getByRole("region", { name: "Tell your guests?" });
    await expect(prompt).toContainText(/Tuesday .* is called off\./);
    await expect(prompt).not.toContainText("You changed the time");
    await expect(button(prompt, "Tell 3 guests")).toBeVisible();
    await button(prompt, "Not now").click();
    await page.reload();
    await expect(day(page, 1)).toHaveAccessibleName(/Called off/);
    await expect(day(page, 0)).toBeChecked();
    await day(page, 0).press("ArrowRight");
    await button(page, "Bring it back").click();
    await expect(prompt).toContainText(/Tuesday .* is on again\./);
    await button(prompt, "Not now").click();
    await page.reload();
    await expect(day(page, 1)).toHaveAccessibleName(/Tue .*19:00/);
    await expect(day(page, 1)).not.toHaveAccessibleName(/Called off/);
  });
});

test("Calendar opens the picked meeting, keeps the series and leaves out a called-off date", async ({
  page,
}) => {
  await seedDemoSession(page, { story: true });
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00Z"));
  const title = "Board games night";
  const games = page.getByRole("button", { name: /^Board games night,/ });
  const details = page.locator(".cal-details");
  await page.goto("/events");
  await expect(page.getByRole("article", { name: title })).toBeVisible({ timeout: 60_000 });
  // It started in September. The hosted layer shows the next meeting without a second copy.
  await page.goto("/calendar/week?d=2027-01-12");
  await expect(games).toHaveCount(1, { timeout: 30_000 });
  await games.click();
  await expect(details).toContainText("You're hosting");
  await details.getByRole("link", { name: "Open in Events", exact: true }).click();
  await expect(day(page, 0)).toHaveValue("2027-01-12");
  await day(page, 0).press("ArrowRight");
  await expect(day(page, 1)).toHaveValue("2027-02-09");
  await button(page, "Call off this date").click();
  await button(page.getByRole("alertdialog"), "Call it off").click();
  await button(page.getByRole("region", { name: "Tell your guests?" }), "Not now").click();
  await day(page, 1).press("ArrowRight");
  await expect(day(page, 2)).toBeChecked();
  await expect(day(page, 2)).toHaveValue("2027-03-09");
  await button(page, "Add to calendar").click();
  await button(page, "Add event").click();
  await expect(page.getByText(/^Added to /).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "Add to calendar").click();
  await button(page, "Add event").click();
  await expect(page.getByText(/^Already in /).first()).toBeVisible();
  await page.getByRole("link", { name: "Open in Calendar" }).click();
  await expect(page).toHaveURL(/\/calendar\/week\?d=2027-03-09&event=.+&at=/);
  await expect(details).toContainText("9 March 2027");
  await expect(details).toContainText("Monthly on the second Tue");
  await page.reload();
  await expect(details).toContainText("9 March 2027");
  // On phones Details is a modal. Its background is hidden from the accessibility tree.
  await button(details, "Close event details").click();
  await expect(details).toHaveCount(0);
  await expect(games).toHaveCount(1);
  await page.goto("/calendar/week?d=2027-02-09");
  await expect(page.getByText(/events loaded/)).toBeAttached({ timeout: 30_000 });
  await expect(games).toHaveCount(0);
  await page.goto("/calendar/week?d=2027-01-12");
  await expect(games).toHaveCount(1);
});

test("Home, search and Ask open the next meeting of a series that began months ago", async ({
  page,
}) => {
  await seedDemoSession(page, { story: true });
  await page.clock.setFixedTime(new Date("2027-01-12T18:50:00Z"));
  const title = "Board games night";
  await page.goto("/events");
  await expect(page.getByRole("article", { name: title })).toBeVisible({ timeout: 60_000 });
  const open = async (link: Locator) => {
    await expect(link).toHaveAttribute("href", /^\/events\?event=/);
    await link.press("Enter");
    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
    await expect(day(page, 0)).toHaveValue("2027-01-12");
    await expect(day(page, 0)).toBeChecked();
  };

  await page.goto("/home");
  const today = page.getByRole("region", { name: "Today", exact: true });
  const home = today.getByRole("link", { name: title });
  await expect(home).toBeVisible({ timeout: 45_000 });
  await expect(today.getByRole("listitem").filter({ has: page.getByText(title) })).toContainText(
    "19:00",
  );
  await open(home);

  await page.goto("/search?q=Board%20games%20January");
  const result = page.getByRole("link", { name: /Board games night/ });
  await expect(result).toBeVisible({ timeout: 45_000 });
  await expect(result).toContainText("12 January");
  await open(result);

  await page.goto("/ask");
  const question = page.getByRole("textbox", { name: "Your question", exact: true });
  await question.fill("When is my next board games night?");
  await question.press("Enter");
  const answer = page.getByRole("region", { name: "Answer", exact: true });
  await expect(answer).toContainText("19:00", { timeout: 45_000 });
  await expect(answer).toContainText("Tuesday 12 January");
  const source = page.getByRole("region", { name: "From this item" });
  await open(source.getByRole("link", { name: /Board games night/ }));
});

const pod = "https://garden.example/";
const url = `${pod}events/walk/index.ttl`;
const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-expose-headers": "*",
};

/** A host can change the schedule between visits or while a guest is answering.
 * Both tabs see the same invitation and the times on its pod's receipts. */
async function visit(
  page: Page,
  read: () => { body: string; etag: string; fail?: boolean },
  received?: (number: number) => Promise<Date>,
) {
  const replies: RsvpData[] = [];
  await page.context().route(`${pod}**`, async (route) => {
    const request = route.request();
    const { body, etag, fail } = read();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "POST") {
      if (fail) return route.fulfill({ status: 503, headers });
      const location = new URL(request.headers().slug as string, request.url()).href;
      const data = await parseRdf(request.postData() as string, "text/turtle", {
        baseIRI: location,
      });
      const reply = entities.Rsvp.parse(location, data);
      if (!reply) throw new Error("No reply in POST");
      replies.push(reply);
      const arrival = await received?.(replies.length);
      return route.fulfill({
        status: 201,
        headers: {
          ...headers,
          location,
          ...(arrival && { "last-modified": arrival.toUTCString() }),
        },
      });
    }
    if (request.url() !== url) return route.fulfill({ status: 404, headers });
    return route.fulfill({
      headers: { ...headers, "content-type": "text/turtle", etag },
      body,
    });
  });
  await page.goto(`/events/view?event=${encodeURIComponent(url)}`);
  return replies;
}

async function walk(
  page: Page,
  start: string,
  rule: string,
  zone = "Europe/London",
  received?: (number: number) => Promise<Date>,
) {
  let version = 0;
  let body = "";
  const revise = async (at: string, repeats: string) => {
    const startDate = new Date(at);
    body = await entities.Event.serialize(url, {
      name: "Garden walk",
      organizer: `${pod}profile/card#me`,
      startDate,
      endDate: new Date(+startDate + 3_600_000),
      timeZone: zone,
      repeats,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "link",
      publication: "published",
      guestListVisible: false,
      created: new Date("2026-12-20"),
      modified: new Date(Date.UTC(2026, 11, 20, 0, ++version)),
    });
  };
  await revise(start, rule);
  const replies = await visit(page, () => ({ body, etag: `"${version}"` }), received);
  await expect(page.getByRole("heading", { name: "Garden walk" })).toBeVisible({ timeout: 60_000 });
  return { revise, replies };
}

test("a guest reviews a changed schedule after this device forgets the earlier offer", async ({
  page,
}) => {
  await seedDemoSession(page, { story: true });
  await page.clock.setFixedTime(new Date("2026-12-24T12:00Z"));
  const host = await walk(page, "2027-01-08T09:00Z", "FREQ=WEEKLY;COUNT=4");
  const open = page
    .getByRole("dialog", { name: "Add to calendar" })
    .getByRole("link", { name: "Open in Calendar" });
  const add = async () => {
    await day(page, 0).press("ArrowRight");
    await expect(day(page, 1)).toBeChecked();
    await button(page, "Add to calendar").press("Enter");
    await button(page, "Add event").press("Enter");
  };
  await add();
  await expect(page.getByText(/^Added to /).first()).toBeVisible();
  await page.keyboard.press("Escape");
  // Sign-out clears the per-account comparisons, but leaves the event on the pod.
  const forgotten = await page.evaluate(() => {
    const keys = Object.keys(localStorage).filter((key) =>
      key.startsWith("suite:calendar:offered:v1:"),
    );
    for (const key of keys) localStorage.removeItem(key);
    return keys.length;
  });
  expect(forgotten).toBeGreaterThan(0);
  await host.revise("2027-01-08T11:00Z", "FREQ=WEEKLY;COUNT=8");
  await page.reload();
  await add();
  await expect(page.getByText(/has a different schedule/)).toBeVisible();
  await expect(page.getByText(/^Already in /)).toHaveCount(0);
  const review = page.locator(".cal-add-review");
  await expect(review).toContainText(/09:00/);
  await expect(review).toContainText("4 occurrences");
  await expect(review).toContainText(/11:00/);
  await expect(review).toContainText("8 occurrences");
  await expect(open).toHaveAttribute("href", /at=2027-01-15T09%3A00/);
  expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await accessible(page);
  await button(page, "Update schedule").press("Enter");
  await expect(page.getByText(/^Updated in /).first()).toBeVisible();
  await expect(open).toHaveAttribute("href", /at=2027-01-15T11%3A00/);
  await open.press("Enter");
  await expect(page.locator(".cal-details")).toContainText("15 January 2027");
  await expect(page.locator(".cal-details")).toContainText("11:00");
  await page.goto("/calendar/week?d=2027-02-26");
  await expect(page.getByRole("button", { name: /^Garden walk,/ })).toHaveCount(1);
});

test("a gap later in the series prevents a misleading Calendar file from the first day", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-24T12:00Z"));
  await walk(page, "2027-03-13T07:30Z", "FREQ=DAILY;COUNT=3", "America/New_York");
  await expect(day(page, 0)).toBeChecked();
  await expect(page.getByText(/A clock change would give Calendar different dates/)).toBeVisible();
  await expect(button(page, "Add to calendar")).toHaveCount(0);
  await day(page, 0).press("ArrowRight");
  await expect(day(page, 1)).toHaveValue("2027-03-14");
  await expect(day(page, 1)).toBeChecked();
  await expect(button(page, "Add to calendar")).toHaveCount(0);
  await accessible(page);
});

test("a removed 101st date leaves the guest's note unsent and available if restored", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-24T12:00Z"));
  const start = "2027-01-11T09:00Z";
  const rule = "FREQ=DAILY;COUNT=101";
  const host = await walk(page, start, rule);
  const pick = async () => {
    for (let i = 0; i < 12; ++i) await button(page, "More dates").click();
    await day(page, 100).press("Space");
    await expect(day(page, 100)).toBeChecked();
    await expect(day(page, 100)).toHaveValue("2027-04-21");
  };
  await pick();
  await page.getByLabel(/^Only Wednesday 21 April/).check();
  await page.getByLabel("Your name", { exact: true }).fill("Lou Lake");
  const note = page.getByLabel("Note for the host (optional)");
  await note.fill("Bringing a spare pair of boots");
  await host.revise(start, "FREQ=DAILY;COUNT=100");
  await button(page, "Send reply").click();
  await expect(page.getByText(/Your reply wasn't sent/).first()).toBeVisible();
  expect(host.replies).toHaveLength(0);
  await host.revise(start, rule);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await pick();
  await expect(note).toHaveValue("Bringing a spare pair of boots");
  await button(page, "Send reply").press("Enter");
  await expect(page.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
  expect(host.replies).toMatchObject([
    { onDate: new Date("2027-04-21"), comment: "Bringing a spare pair of boots" },
  ]);
});

test("anonymous drafts opened before the first reply update one guest", async ({
  page,
  context,
}) => {
  const host = await walk(page, "2030-01-08T09:00Z", "FREQ=WEEKLY;COUNT=4");
  const other = await context.newPage();
  await other.goto(page.url());
  for (const tab of [page, other])
    await tab.getByLabel("Your name", { exact: true }).fill("Lou Lake");
  const note = other.getByLabel("Note for the host (optional)");
  await note.fill("See you next week");
  await button(page, "Send reply").press("Enter");
  await expect(other.getByRole("heading", { name: "You replied: Going" })).toBeVisible();
  await expect(note).toHaveValue("See you next week");
  await button(other, "Can't go").press("Enter");
  await button(other, "Update reply").press("Enter");
  await expect(page.getByRole("heading", { name: "You replied: Can't go" })).toBeVisible();
  expect(host.replies[0]?.guestKey).toBeTruthy();
  expect(host.replies).toMatchObject([
    { response: RSVP_RESPONSE.yes },
    {
      response: RSVP_RESPONSE.no,
      guestKey: host.replies[0]?.guestKey,
      comment: "See you next week",
    },
  ]);
});

test("two tabs show the answer the host received last for each date", async ({ page, context }) => {
  const received = Date.now();
  const waiting = Promise.withResolvers<void>();
  const host = await walk(
    page,
    "2030-01-08T09:00Z",
    "FREQ=WEEKLY;COUNT=4",
    "Europe/London",
    async (number) => {
      if (number === 2) await waiting.promise;
      return new Date(received - (number === 2 ? 0 : 4 - number) * 1000);
    },
  );
  const answer = (tab: Page, text: string) =>
    tab.getByRole("heading", { name: `You replied: ${text}` });
  await page.getByLabel("Your name", { exact: true }).fill("Lou Lake");
  await button(page, "Maybe").click();
  await button(page, "Send reply").click();
  await expect(answer(page, "Maybe")).toBeVisible();
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(answer(other, "Maybe")).toBeVisible();
  await page.getByLabel(/^Only Tuesday 8 January/).check();
  await button(page, "Going").click();
  await button(page, "Update reply").click();
  try {
    await expect.poll(() => host.replies.length).toBe(2);
    await button(other, "Can't go").click();
    await button(other, "Update reply").click();
    await expect(answer(other, "Can't go")).toBeVisible();
  } finally {
    waiting.resolve();
  }
  for (const tab of [page, other]) {
    await expect(answer(tab, "Going")).toBeVisible();
    await day(tab, 0).press("ArrowRight");
    await expect(answer(tab, "Can't go")).toBeVisible();
  }
  expect(new Set(host.replies.map((reply) => reply.guestKey)).size).toBe(1);
  expect(host.replies[1]?.onDate).toEqual(new Date("2030-01-08"));
  expect(host.replies[2]?.onDate).toBeUndefined();
});

test("a guest downloads the series, replies to every date and changes just one", async ({
  page,
}) => {
  const invitation = (minute: string, timeZone = "Europe/London") =>
    entities.Event.serialize(url, {
      name: timeZone === "Europe/London" ? "Thursday walk" : "Tokyo walk",
      organizer: `${pod}profile/card#me`,
      startDate: new Date(`2030-03-21T18:${minute}:00Z`),
      endDate: new Date(`2030-03-21T19:${minute}:00Z`),
      timeZone,
      repeats: "FREQ=WEEKLY;COUNT=4",
      skippedDates: [new Date(timeZone === "Europe/London" ? "2030-04-04" : "2030-04-05")],
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "link",
      publication: "published",
      guestListVisible: false,
      created: new Date("2030-01-01"),
      modified: new Date(`2030-01-01T00:${minute}:00Z`),
    });
  let body = await invitation("00");
  let etag = '"one"';
  let fail = false;
  const replies = await visit(page, () => ({ body, etag, fail }));
  await expect(page.getByRole("heading", { name: "Thursday walk" })).toBeVisible({
    timeout: 60_000,
  });
  const file = page.waitForEvent("download");
  await button(page, "Add to calendar").click();
  const calendar = await readFile(await (await file).path(), "utf8");
  expect(calendar).toContain("RRULE:FREQ=WEEKLY;COUNT=4");
  expect(calendar).toContain('EXDATE;TZID="Europe/London":20300404T180000');
  await expect(page.getByLabel("Every date", { exact: true })).toBeChecked();
  const note = page.getByLabel("Note for the host (optional)");
  await page.getByLabel("Your name", { exact: true }).fill("Lou Lake");
  await note.fill("Bringing the map");
  await button(page, "Send reply").click();
  const answered = (answer: string) =>
    page.getByRole("heading", { name: `You replied: ${answer}` });
  await expect(answered("Going")).toBeVisible();
  expect(replies[0]?.onDate).toBeUndefined();
  await day(page, 0).press("ArrowRight");
  await page.getByLabel(/^Only Thursday 28 March/).check();
  await button(page, "Maybe").click();
  await note.fill("Waiting for a lift");
  await day(page, 1).press("ArrowRight");
  await expect(page.getByRole("heading", { name: /4 April .*called off/ })).toBeVisible();
  await expect(button(page, "Update reply")).toHaveCount(0);
  await day(page, 2).press("ArrowLeft");
  await expect(note).toHaveValue("Waiting for a lift");
  fail = true;
  await button(page, "Update reply").click();
  await expect(page.getByText(/Couldn't send your reply/).first()).toBeVisible();
  await expect(answered("Going")).toBeVisible();
  await expect(note).toHaveValue("Waiting for a lift");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(answered("Going")).toBeVisible();
  await day(page, 0).press("ArrowRight");
  await expect(note).toHaveValue("Waiting for a lift");
  await expect(page.getByLabel(/^Only Thursday 28 March/)).toBeChecked();
  await expect(button(page, "Maybe")).toHaveAttribute("aria-pressed", "true");
  expect(replies).toHaveLength(1);
  await button(page, "Update reply").click();
  await expect(page.getByText(/Couldn't send your reply/).first()).toBeVisible();
  fail = false;
  await button(page, "Update reply").click();
  await expect(answered("Maybe")).toBeVisible();
  await expect(page.getByText(/Couldn't send your reply/)).toHaveCount(0);
  expect(replies).toMatchObject([
    { response: RSVP_RESPONSE.yes, comment: "Bringing the map" },
    {
      response: RSVP_RESPONSE.maybe,
      onDate: new Date("2030-03-28"),
      comment: "Waiting for a lift",
    },
  ]);
  await page.reload();
  await expect(answered("Going")).toBeVisible();
  await day(page, 0).press("ArrowRight");
  await expect(answered("Maybe")).toBeVisible();
  await expect(note).toHaveValue("Waiting for a lift");
  await accessible(page);
  // The host moves the walk by half an hour. It is still the same Thursday.
  body = await invitation("30");
  etag = '"two"';
  await page.reload();
  await expect(answered("Going")).toBeVisible();
  await day(page, 0).press("ArrowRight");
  await expect(day(page, 1)).toHaveAccessibleName(/28 Mar.*18:30/);
  await expect(answered("Maybe")).toBeVisible();
  await expect(note).toHaveValue("Waiting for a lift");
  // An answer for every date now also replaces the exception.
  await page.getByLabel("Every date", { exact: true }).check();
  await button(page, "Can't go").click();
  await button(page, "Update reply").click();
  await expect(answered("Can't go")).toBeVisible();
  expect(replies[2]?.response).toBe(RSVP_RESPONSE.no);
  expect(replies[2]?.onDate).toBeUndefined();
  await page.reload();
  await expect(answered("Can't go")).toBeVisible();
  await day(page, 0).press("ArrowRight");
  await expect(answered("Can't go")).toBeVisible();
  await expect(page.getByLabel("Every date", { exact: true })).toBeChecked();
  // The host moves the schedule to Tokyo. The date on a reply is the day there,
  // even though this guest in London still picks Thursday.
  body = await invitation("30", "Asia/Tokyo");
  etag = '"three"';
  await page.reload();
  await expect(page.getByText(/The schedule follows Tokyo time/)).toBeVisible();
  await expect(page.getByText(/Every week on Friday/).first()).toBeVisible();
  await day(page, 0).press("ArrowRight");
  await page.getByLabel(/^Only Thursday 28 March/).check();
  await button(page, "Going").click();
  await button(page, "Update reply").click();
  await expect(answered("Going")).toBeVisible();
  expect(replies[3]?.onDate).toEqual(new Date("2030-03-29"));
  await page.reload();
  await expect(answered("Can't go")).toBeVisible();
  await day(page, 0).press("ArrowRight");
  await expect(answered("Going")).toBeVisible();
});
