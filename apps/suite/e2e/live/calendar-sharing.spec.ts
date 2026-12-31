// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Calendars shared between two real accounts on the live server.
import { type Locator, type Page, type Response, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import {
  expect,
  hideCalendars,
  PHONE,
  pageErrors,
  type SignedIn,
  settled,
  showCalendars,
  signedIn,
} from "./people";

/** No page in a journey may throw. Refusals are not failures here: a shared link starts with one. */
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

const WEEK = "/calendar/week?d=2027-01-06";
const event = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name},`) }).first();
const loaded = (page: Page) => expect(page.getByText(/events loaded/)).toBeAttached();
async function createCalendar(page: Page, name: string) {
  await showCalendars(page);
  await page.getByRole("button", { name: "Create calendar", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Create calendar", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: `Show ${name} calendar` })).toBeVisible();
}
/** A page of its own on a phone. */
const eventEditor = (page: Page, name: string) =>
  page.getByRole(PHONE ? "region" : "dialog", { name, exact: true });
/** A new event on 6 January 2027, in the calendar with this name. */
async function createEvent(page: Page, title: string, calendar: string | RegExp) {
  await page.goto("/calendar/day?d=2027-01-06");
  await loaded(page);
  await page.getByRole("button", { name: "New event", exact: true }).first().click();
  const editor = eventEditor(page, "New event");
  await editor.getByLabel("Title", { exact: true }).fill(title);
  const field = editor.getByLabel("Calendar", { exact: true });
  const option = field.locator("option", { hasText: calendar });
  // Someone else's calendar is offered once their pod has answered.
  await expect(option).toBeAttached();
  await field.selectOption((await option.getAttribute("value")) as string);
  return editor;
}
async function save(page: Page, editor: ReturnType<Page["getByRole"]>) {
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await settled(page);
}
async function share(page: Page, calendar: string) {
  await showCalendars(page);
  await page.getByRole("button", { name: `${calendar} calendar menu`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
  return page.getByRole("dialog");
}
/** Bob's row among the people with access; the message that says he lost it names him too. */
const withAccess = (dialog: Locator) =>
  dialog
    .getByRole("region", { name: "People with access" })
    .getByRole("listitem")
    .filter({ hasText: bob.person.name });
/** Shares the calendar with Bob in this role, and returns the link to send him. */
async function shareWithBob(page: Page, calendar: string, role: "Viewer" | "Editor") {
  const dialog = await share(page, calendar);
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(bob.person.webId);
  await picker.press("Enter");
  await dialog.getByRole("radio", { name: role, exact: true }).check();
  await dialog.getByRole("button", { name: "Share", exact: true }).click();
  const row = withAccess(dialog);
  await expect(row.getByRole("combobox")).toContainText(role);
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await hideCalendars(page);
  return link;
}
/** Bob opens the link, agrees to use his account there, and keeps the calendar. */
async function added(link: string): Promise<Page> {
  const theirs = await bob.context.newPage();
  await theirs.goto(link);
  await expect(theirs.getByText("This calendar is private")).toBeVisible();
  await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  await theirs.getByRole("button", { name: "Add to my calendars", exact: true }).click();
  await expect(theirs.getByText(/It is in your calendars/)).toBeVisible();
  await settled(theirs);
  return theirs;
}

test("a calendar shared to view shows its events beside that person's own, until it is taken back", async () => {
  // Two people and two rounds of sharing, which takes most of the usual limit with ACP.
  test.slow();
  const page = await alice.context.newPage();
  await page.goto(WEEK);
  await createCalendar(page, "Allotment");
  await save(page, await createEvent(page, "Plot meeting", "Allotment"));
  await page.goto(WEEK);
  await loaded(page);
  const theirs = await added(await shareWithBob(page, "Allotment", "Viewer"));
  await showCalendars(page);
  await expect(page.getByText("Shared with 1 person").first()).toBeAttached();
  await expect(theirs.getByText(/You can view it\./)).toBeVisible();
  // An agreement that covers a folder of events is never kept, so each new page asks for it once.
  await theirs.goto(WEEK);
  await loaded(theirs);
  const ask = theirs.getByRole("region", { name: "Shared calendars", exact: true });
  await ask.getByRole("button", { name: "Open with your account", exact: true }).click();
  await event(theirs, "Plot meeting").click();
  await expect(theirs.getByText(/Shared by .*You can view it, not change it/)).toBeVisible();
  await expect(theirs.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(theirs.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  // An event added after the calendar was shared is covered too.
  await save(page, await createEvent(page, "Seed order", "Allotment"));
  // The event covers the page on a phone.
  if (PHONE) await theirs.keyboard.press("Escape");
  await showCalendars(theirs);
  await theirs.getByRole("button", { name: "Allotment calendar menu", exact: true }).click();
  await theirs.getByRole("menuitem", { name: "About this calendar", exact: true }).click();
  await expect(theirs).toHaveURL(/\/calendar\/shared/);
  await theirs.goBack();
  await expect(theirs).toHaveURL(/\/calendar\/week\?d=2027-01-06(&|$)/);
  await theirs.reload();
  await ask.getByRole("button", { name: "Open with your account", exact: true }).click();
  await expect(event(theirs, "Seed order")).toBeVisible();
  // Taken back, every event is closed, and Bob's own calendar still opens.
  await page.goto(WEEK);
  await loaded(page);
  const dialog = await share(page, "Allotment");
  const row = withAccess(dialog);
  await row.getByRole("combobox").click();
  // Limit this to the calendar document. Its folder also answers checks for individual events.
  const checks = new Map<string, number>();
  const saved = new Set<string>();
  let requests = 0;
  const observe = (response: Response) => {
    if (
      response.url().startsWith(alice.person.storage) &&
      response.request().method() !== "OPTIONS"
    )
      requests++;
    const path = new URL(response.url()).pathname;
    if (!response.ok() || !/\/calendar\/[^/]+\.ttl\.ac[lr]$/.test(path)) return;
    const method = response.request().method();
    if (method === "GET") checks.set(path, (checks.get(path) ?? 0) + 1);
    if (method === "PUT") saved.add(path);
  };
  page.on("response", observe);
  await page.getByRole("option", { name: "Remove access", exact: true }).click();
  // The calendar and its folder are closed and read again, one request after the other.
  await expect(row).toHaveCount(0, { timeout: 60_000 });
  page.off("response", observe);
  test
    .info()
    .annotations.push({ type: "calendar removal", description: `${requests} storage requests` });
  expect(saved.size).toBe(1);
  for (const path of saved) {
    expect(checks.get(path)).toBeGreaterThanOrEqual(2);
    expect(checks.get(path)).toBeLessThanOrEqual(4);
  }
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await theirs.reload();
  await loaded(theirs);
  await ask.getByRole("button", { name: "Open with your account", exact: true }).click();
  await showCalendars(theirs);
  await expect(theirs.getByText(/No longer shared with you/)).toBeVisible();
  await hideCalendars(theirs);
  await expect(event(theirs, "Plot meeting")).toHaveCount(0);
  await theirs.close();
  await page.close();
});

test("an editor adds, changes and deletes events in the other person's calendar", async () => {
  const page = await alice.context.newPage();
  await page.goto(WEEK);
  await createCalendar(page, "Choir");
  await save(page, await createEvent(page, "Rehearsal", "Choir"));
  await page.goto(WEEK);
  await loaded(page);
  const theirs = await added(await shareWithBob(page, "Choir", "Editor"));
  await expect(theirs.getByText(/You can view and change it\./)).toBeVisible();
  // Within the page the agreement stands, so nothing is asked again.
  await showCalendars(theirs);
  await theirs.getByRole("link", { name: "Calendar settings", exact: true }).click();
  await expect(
    theirs.getByRole("region", { name: "Calendar settings", exact: true }),
  ).toBeVisible();
  await showCalendars(theirs);
  await expect(theirs.getByRole("checkbox", { name: "Show Choir calendar" })).toBeChecked();
  await theirs.goto("/calendar/day?d=2027-01-06");
  await theirs
    .getByRole("region", { name: "Shared calendars", exact: true })
    .getByRole("button", { name: "Open with your account", exact: true })
    .click();
  await event(theirs, "Rehearsal").click();
  await theirs.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = eventEditor(theirs, "Edit event");
  await editor.getByLabel("Title", { exact: true }).fill("Dress rehearsal");
  await save(theirs, editor);
  await theirs.getByRole("button", { name: "New event", exact: true }).first().click();
  const fresh = eventEditor(theirs, "New event");
  await fresh.getByLabel("Title", { exact: true }).fill("Tea");
  const field = fresh.getByLabel("Calendar", { exact: true });
  const option = field.locator("option", { hasText: /^Choir/ });
  await field.selectOption((await option.getAttribute("value")) as string);
  await expect(fresh.getByText(/Everyone who can open it sees the event\./)).toBeVisible();
  await save(theirs, fresh);
  await page.goto("/calendar/day?d=2027-01-06");
  await expect(event(page, "Dress rehearsal")).toBeVisible();
  await expect(event(page, "Tea")).toBeVisible();
  // Bob is asked before he deletes, because it can't be undone.
  await event(theirs, "Tea").click();
  await theirs.getByRole("button", { name: "Delete", exact: true }).click();
  const ask = theirs.getByRole("alertdialog");
  await expect(ask.getByText("Delete 'Tea' from Choir?", { exact: true })).toBeVisible();
  await ask.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(event(theirs, "Tea")).toHaveCount(0);
  await settled(theirs);
  await page.reload();
  await expect(event(page, "Dress rehearsal")).toBeVisible();
  await expect(event(page, "Tea")).toHaveCount(0);
  await theirs.close();
  await page.close();
});

// AUTHORED-BY GPT-6.3 Astra
test("an offline shared edit syncs on reconnect and a refused edit stays available to copy", async () => {
  test.slow();
  const page = await alice.context.newPage();
  await page.goto(WEEK);
  await createCalendar(page, "Workshop");
  await save(page, await createEvent(page, "Sketching", "Workshop"));
  await page.goto(WEEK);
  await loaded(page);
  const theirs = await added(await shareWithBob(page, "Workshop", "Editor"));
  await theirs.goto("/calendar/day?d=2027-01-06");
  await theirs
    .getByRole("region", { name: "Shared calendars", exact: true })
    .getByRole("button", { name: "Open with your account", exact: true })
    .click();
  const change = async (from: string, to: string) => {
    await event(theirs, from).click();
    await theirs.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = eventEditor(theirs, "Edit event");
    await editor.getByLabel("Title", { exact: true }).fill(to);
    await bob.context.setOffline(true);
    await expect(editor.getByText(/Changes stay on this device/)).toBeVisible();
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      theirs.getByText("Saved on this device, will sync", { exact: true }),
    ).toBeVisible();
    await expect(event(theirs, to)).toBeVisible();
  };
  try {
    await change("Sketching", "Life drawing");
    await page.reload();
    await expect(event(page, "Sketching")).toBeVisible();
    await bob.context.setOffline(false);
    await expect(theirs.locator(".cal-sync-status")).toHaveText("Saved");
    await settled(theirs);
    await page.reload();
    await expect(event(page, "Life drawing")).toBeVisible();

    await change("Life drawing", "Private notes");
    const dialog = await share(page, "Workshop");
    const role = withAccess(dialog).getByRole("combobox");
    await role.click();
    await page.getByRole("option", { name: "Viewer", exact: true }).click();
    await expect(role).toContainText("Viewer");
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await settled(page);
    await bob.context.setOffline(false);
    const notice = theirs.getByRole("region", { name: "Unsent calendar change" });
    await expect(notice).toContainText("You don't have access to change Workshop any more.");
    await expect(event(theirs, "Life drawing")).toBeVisible();
    await notice.getByRole("button", { name: "Save a copy…" }).click();
    const copy = eventEditor(theirs, "New event");
    await expect(copy.getByLabel("Title", { exact: true })).toHaveValue("Private notes");
    await save(theirs, copy);
    await expect(event(theirs, "Private notes")).toBeVisible();
    // A copy is independent. Only discard the waiting edit once its replacement is saved.
    await notice.getByRole("button", { name: "Discard change…", exact: true }).click();
    const confirm = theirs.getByRole("alertdialog");
    await expect(confirm).toContainText("can't be undone");
    await confirm.getByRole("button", { name: "Discard change", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await theirs.reload();
    await expect(event(theirs, "Private notes")).toBeVisible();
    await page.reload();
    await expect(event(page, "Life drawing")).toBeVisible();
    await expect(event(page, "Private notes")).toHaveCount(0);
  } finally {
    await bob.context.setOffline(false);
    await theirs.close();
    await page.close();
  }
});
