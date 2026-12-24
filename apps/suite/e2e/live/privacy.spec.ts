// AUTHORED-BY Claude Opus 5.6
// Who can read what the apps save, asked of a real server by someone who isn't signed in. The pod
// here lets anyone read whatever is put in it unless a folder says otherwise.
import type { BrowserContext, Page } from "@playwright/test";
import { expect, openToEveryone, type SignedIn, settled, signedIn, test } from "./people";

test.describe.configure({ mode: "serial" });
// These open a folder with a WAC rule and expect a folder's own rule to close it. On ACP the rules
// of the folders above always add up, so an app cannot close it: pod-access refuses instead
// (packages/pod-access/src/owner-only.test.ts, "rules above a CSS-dialect ACP pod").
test.skip(/^acp/.test(process.env.SUITE_CSS_ACCESS ?? ""), "opens the pod with a WAC rule");

const mailbox = {
  name: "post.mbox",
  mimeType: "application/mbox",
  buffer: Buffer.from(
    "From a@example.org Tue Dec 01 09:00:00 2026\r\nFrom: a@example.org\r\nTo: robin@example.com\r\nSubject: Results\r\nMessage-ID: <results@example.org>\r\n\r\nBody\r\n",
  ),
};
const button = (page: Page, name: string) =>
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
    await button(page, "From Markdown").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").last().fill("# Pitch");
    await dialog.getByRole("button", { name: "Create presentation", exact: true }).click();
    await expect(page.getByLabel("Presentation name", { exact: true })).toBeVisible();
  },
  "whiteboards/": async (page) => {
    await page.goto("/whiteboard");
    await button(page, "New board").click();
    await page.getByLabel("Board name", { exact: true }).fill("Plans");
    await button(page, "Create board").click();
    await expect(page.locator(".wb-svg")).toBeVisible();
  },
  "contacts/": async (page) => {
    await page.goto("/contacts");
    await button(page, "Create address book").click();
    await expect(
      page.getByRole("link", { name: "New contact", exact: true }).first(),
    ).toBeVisible();
  },
  "mail/": async (page) => {
    await page.goto("/mail/import");
    await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(mailbox);
    await button(page, "Import mailbox").click();
    await expect(page.getByRole("link", { name: "Open Inbox", exact: true })).toBeVisible();
  },
};

let robin: SignedIn;
let stranger: BrowserContext;
test.beforeAll(async ({ browser }) => {
  robin = await signedIn(browser, "Privacy");
  await openToEveryone(browser, robin.person, robin.person.storage);
  stranger = await browser.newContext({ ignoreHTTPSErrors: true });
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
  for (const [folder, save] of Object.entries(SAVE)) {
    await test.step(folder, async () => {
      await save(page);
      await settled(page);
      expect(await strangerGets(robin.person.storage + folder)).toBe(401);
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
  const page = await robin.context.newPage();
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(mailbox);
  await button(page, "Import mailbox").click();
  await expect(
    page.getByRole("main").getByText(/your Mail folder, so nothing was saved/),
  ).toBeVisible();
  await button(page, "Make private").click();
  await expect(page.getByText("Your Mail folder is private now")).toBeVisible();
  expect(await strangerGets(folder)).toBe(401);
  await page.close();
});
