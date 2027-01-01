// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Who can read what the apps save, asked of a real server by someone who isn't signed in. The pod
// here lets anyone read whatever is put in it unless a folder says otherwise.
import type { BrowserContext, Page } from "@playwright/test";
import {
  describePage,
  expect,
  onWrite,
  openToEveryone,
  type SignedIn,
  settled,
  signedIn,
  test,
} from "./people";

test.describe.configure({ mode: "serial" });
// These open a folder with a WAC rule and expect a folder's own rule to close it. On ACP the rules
// of the folders above always add up, so an app cannot close it: pod-access refuses instead
// (packages/pod-access/src/owner-only.test.ts, "rules above a CSS-dialect ACP pod"), and
// playwright.live.config.ts leaves this file out there.

const mailbox = (id: string) => ({
  name: "post.mbox",
  mimeType: "application/mbox",
  buffer: Buffer.from(
    `From a@example.org Tue Dec 01 09:00:00 2026\r\nFrom: a@example.org\r\nTo: robin@example.com\r\nSubject: Results\r\nMessage-ID: <${id}@example.org>\r\n\r\nBody\r\n`,
  ),
});
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first();

/** Save one thing in each app that supports it here, the way a person would. */
const SAVE: Record<string, (page: Page) => Promise<void>> = {
  "notes/": async (page) => {
    await page.goto("/notes");
    await button(page, "Create a note").click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Test results");
    await button(page, "Close").click();
  },
  "docs/": async (page) => {
    await page.goto("/docs/new");
    await page.getByRole("textbox", { name: "Document body" }).fill("Dear landlord");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
  },
  "sheets/": async (page) => {
    await page.goto("/sheets/new");
    await page
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 32 } });
    await page.keyboard.type("Salary");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
  },
  "slides/": async (page) => {
    await page.goto("/slides");
    await button(page, "New presentation").first().click();
    await page.getByLabel("Presentation name", { exact: true }).fill("Pitch");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
  },
  "whiteboards/": async (page) => {
    await page.goto("/whiteboard");
    await button(page, "New board").click();
    await page.getByLabel("Board name", { exact: true }).fill("Plans");
    await button(page, "Create board").click();
    await expect(page.locator(".wb-svg")).toBeVisible();
  },
  "contacts/": async (page) => {
    await page.goto("/contacts/new");
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Dr Wren");
    await button(page, "Save contact").click();
    await expect(page.getByRole("heading", { name: "Dr Wren", exact: true })).toBeVisible();
  },
  "mail/": async (page) => {
    await page.goto("/mail/import");
    await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(mailbox("results"));
    await button(page, "Import mailbox").click();
    await expect(page.getByRole("link", { name: "Open Inbox", exact: true })).toBeVisible();
  },
  "health/": async (page) => {
    await page.goto("/health/m/weight");
    await button(page, "Add weight").click();
    const sheet = page.getByRole("dialog");
    await sheet.getByLabel("Value", { exact: true }).fill("71");
    await sheet.getByRole("button", { name: "Save measurement" }).click();
    await expect(sheet).toBeHidden();
    await expect(button(page, /^Actions for 71 (?:kg|lb)/)).toBeVisible();
  },
  "money/": async (page) => {
    await page.goto("/money/import");
    await button(page, "Create an account").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Account name", { exact: true }).fill("Savings");
    await dialog.getByLabel("Opening balance", { exact: true }).fill("120");
    await dialog.getByLabel("Opening date", { exact: true }).fill("2026-12-01");
    await dialog.getByRole("button", { name: "Add account", exact: true }).click();
    await expect(dialog).toBeHidden();
  },
  "wallet/": async (page) => {
    await page.goto("/wallet?view=new&type=loyalty");
    const add = page.getByRole("dialog");
    await add.getByLabel("Name for this card", { exact: true }).fill("Home cover");
    await add.getByLabel("Card number", { exact: true }).fill("HOME-2041");
    await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
    await expect(button(page, "Home cover")).toBeVisible();
  },
};

let robin: SignedIn;
let stranger: BrowserContext;
test.beforeAll(async ({ browser }) => {
  robin = await signedIn(browser, "Privacy");
  await openToEveryone(browser, robin.person, robin.person.storage);
  stranger = await browser.newContext({ ignoreHTTPSErrors: true });
});
// biome-ignore lint/correctness/noEmptyPattern: Playwright takes only this way to ask for the info.
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus)
    for (const page of robin.context.pages()) await describePage(page);
});
test.afterAll(async () => {
  await robin?.context.close();
  await stranger?.close();
});
/** What the server answers someone who isn't signed in. */
async function strangerGets(url: string): Promise<number> {
  const page = await stranger.newPage();
  try {
    return (await page.goto(url))?.status() ?? 0;
  } finally {
    await page.close();
  }
}

test("each app's folder, and the list of what you keep, is yours alone from the start", async () => {
  test.setTimeout(300_000);
  // The pod really is open: only what the apps do keeps their folders closed.
  expect(await strangerGets(robin.person.storage)).toBe(200);
  const page = await robin.context.newPage();
  const written = new Set<string>();
  await onWrite(page, ({ method, url }) => {
    if (method === "PUT") written.add(url);
    return "send";
  });
  for (const [folder, save] of Object.entries(SAVE)) {
    await test.step(folder, async () => {
      written.clear();
      await save(page);
      await settled(page);
      const saved = new Set(
        [...written].filter((url) => url.startsWith(robin.person.storage + folder)),
      );
      expect(await strangerGets(robin.person.storage + folder)).toBe(401);
      // The documents too, by address: a folder can be closed while one inside it is open.
      expect(saved.size).toBeGreaterThan(0);
      for (const url of saved) expect(await strangerGets(url), url).toBe(401);
      await expect(page.getByText(/can read your|couldn't check who can read/i)).toHaveCount(0);
    });
  }
  for (const document of ["settings/", "settings/privateTypeIndex.ttl"])
    expect(await strangerGets(robin.person.storage + document)).toBe(401);
  await page.close();
});

test("Notes says when anyone can read its folder, and makes it private", async ({ browser }) => {
  const folder = `${robin.person.storage}notes/`;
  await openToEveryone(browser, robin.person, folder);
  expect(await strangerGets(folder)).toBe(200);
  const page = await robin.context.newPage();
  await page.goto("/notes");
  await expect(page.getByText("Anyone on the web can read your Notes folder")).toBeVisible();
  await button(page, "Make private").click();
  await expect(page.getByText("Your Notes folder is private now")).toBeVisible();
  expect(await strangerGets(folder)).toBe(401);
  await page.reload();
  await expect(page.getByRole("main").getByText("Test results").first()).toBeVisible();
  await settled(page);
  await expect(page.getByText("can read your Notes folder")).toHaveCount(0);
  await page.close();
});

test("Mail saves nothing while anyone can read its folder", async ({ browser }) => {
  const folder = `${robin.person.storage}mail/`;
  await openToEveryone(browser, robin.person, folder);
  expect(await strangerGets(folder)).toBe(200);
  const page = await robin.context.newPage();
  const writes: string[] = [];
  await onWrite(page, ({ method, url }) => {
    if (url.startsWith(folder)) writes.push(`${method} ${url}`);
    return "send";
  });
  await page.goto("/mail/import");
  // The first test already imported "results". A duplicate needs no save.
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(mailbox("followup"));
  await button(page, "Import mailbox").click();
  await expect(
    page.getByRole("main").getByText(/your Mail folder, so nothing was saved/),
  ).toBeVisible();
  await settled(page);
  expect(writes).toEqual([]);
  await button(page, "Make private").click();
  await expect(page.getByText("Your Mail folder is private now")).toBeVisible();
  expect(await strangerGets(folder)).toBe(401);
  await page.close();
});
