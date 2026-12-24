// AUTHORED-BY Claude Opus 5.6
// Presentations shared between two real accounts on the live server.

import { type Locator, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { markKnownGap } from "./known-gaps";
import { LIVE_BROWSER } from "./origins";
import { expect, onWrite, pageErrors, type SignedIn, settled, signedIn } from "./people";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAFCAIAAADzBuo/AAAAFklEQVR4nGNk+M+ABzDhkxxWuqzhPwAyBgIJ8o0QmgAAAABJRU5ErkJggg==",
  "base64",
);
/** No page in a journey may throw. Refusals are not failures here: a shared link starts with one. */
test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

let alice: SignedIn;
let bob: SignedIn;
test.beforeAll(async ({ browser }) => {
  [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
});
test.afterAll(async () => {
  await alice?.context.close();
  await bob?.context.close();
});

const slideTitle = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
const slideText = (page: Page) => page.getByRole("textbox", { name: "Slide text", exact: true });
/** A new presentation of Alice's with two slides, saved to her pod. */
async function presentation(page: Page, name: string) {
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await slideTitle(page).click();
  await page.keyboard.type(name);
  await page.getByRole("button", { name: "New slide", exact: true }).click();
  await page.keyboard.type("Where");
  await page.keyboard.press("Enter");
  await page.keyboard.type("By the gate");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/slides\?deck=/);
}
async function openShare(page: Page) {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  return page.getByRole("dialog");
}
async function shareWithBob(page: Page, dialog: Locator, role: "Viewer" | "Editor") {
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(bob.person.webId);
  await picker.press("Enter");
  await dialog.getByRole("combobox", { name: "New person's role", exact: true }).click();
  await page.getByRole("option", { name: role, exact: true }).click();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  const row = dialog.getByRole("listitem").filter({ hasText: bob.person.name });
  await expect(row.getByRole("combobox")).toContainText(role);
}
async function copiedLink(page: Page, dialog: Locator): Promise<string> {
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(dialog.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  return link;
}
/** Bob opens the link; his account goes to another person's pod only once he agrees. */
async function openShared(link: string): Promise<Page> {
  const theirs = await bob.context.newPage();
  await theirs.goto(link);
  await expect(theirs.getByText("This presentation is private")).toBeVisible();
  await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  return theirs;
}

test("a presentation shared to view opens and presents for that person", async () => {
  const page = await alice.context.newPage();
  await presentation(page, "Open day");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Picture", exact: true }).click();
  await page.getByRole("menuitem", { name: /Upload/ }).click();
  await (await chooser).setFiles({ name: "plot.png", mimeType: "image/png", buffer: PICTURE });
  await page.getByLabel("Picture description", { exact: true }).fill("The plot");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await settled(page);
  const dialog = await openShare(page);
  await expect(dialog.getByText(/uploaded to this presentation is shared with it/)).toBeVisible();
  await shareWithBob(page, dialog, "Viewer");
  const theirs = await openShared(await copiedLink(page, dialog));
  await expect(
    theirs.getByText(/shared this presentation\. You can view and present it\./),
  ).toBeVisible();
  await expect(slideTitle(theirs)).toHaveCount(0);
  // The picture is a file of its own, so it is asked for by name too.
  await theirs.getByRole("navigation", { name: "Slides" }).getByRole("button").nth(1).click();
  await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  await expect(theirs.getByRole("img", { name: "The plot" })).toBeVisible();
  await theirs.getByRole("navigation", { name: "Slides" }).getByRole("button").first().click();
  await theirs.getByRole("button", { name: "Present", exact: true }).click();
  const presenting = theirs.getByRole("dialog", { name: "Presentation", exact: true });
  await expect(presenting.getByRole("heading", { name: "Open day" })).toBeVisible();
  await theirs.keyboard.press("ArrowRight");
  await expect(presenting.getByRole("img", { name: "The plot" })).toBeVisible();
  // In full screen Safari itself takes Escape, which a test can't press for it.
  if (LIVE_BROWSER === "webkit") {
    await theirs.mouse.move(300, 300);
    await presenting.getByRole("button", { name: "End presentation (Esc)", exact: true }).click();
  } else await theirs.keyboard.press("Escape");
  await expect(presenting).toBeHidden();
  // It can be found again without the link.
  await theirs.getByRole("button", { name: "All presentations", exact: true }).click();
  await theirs.getByRole("tab", { name: "Shared with you", exact: true }).click();
  await theirs.getByRole("button", { name: "Open day", exact: true }).click();
  // A new page opens it, and its picture, without asking again.
  await theirs.reload();
  await expect(theirs.getByText(/You can view and present it\./)).toBeVisible();
  await theirs.getByRole("navigation", { name: "Slides" }).getByRole("button").nth(1).click();
  await expect(theirs.getByRole("img", { name: "The plot" })).toBeVisible();
  await expect(theirs.getByRole("button", { name: "Open with your account" })).toHaveCount(0);
  await theirs.close();
  await page.close();
});

test("a presentation shared to edit carries the other person's change back", async () => {
  const page = await alice.context.newPage();
  await presentation(page, "Seed swap");
  await settled(page);
  const dialog = await openShare(page);
  await shareWithBob(page, dialog, "Editor");
  const theirs = await openShared(await copiedLink(page, dialog));
  await expect(theirs.getByText(/Your changes are saved to their copy/)).toBeVisible();
  await theirs.getByRole("navigation", { name: "Slides" }).getByRole("button").nth(1).click();
  await slideText(theirs).click();
  await theirs.keyboard.press("ControlOrMeta+End");
  await theirs.keyboard.type(", from ten");
  await expect(theirs.getByText("Saved", { exact: true })).toBeVisible();
  await settled(theirs);
  await page.reload();
  await page.getByRole("navigation", { name: "Slides" }).getByRole("button").nth(1).click();
  await expect(slideText(page)).toHaveText("By the gate, from ten");
  await theirs.close();
  await page.close();
});

test("a presentation reached through Drive opens in Slides", async () => {
  const page = await alice.context.newPage();
  await presentation(page, "Harvest supper");
  await settled(page);
  const deck = new URL(page.url()).searchParams.get("deck") as string;
  const dialog = await openShare(page);
  await shareWithBob(page, dialog, "Viewer");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  // Drive hands it on, and Slides asks before Bob's account goes to Alice's pod.
  const theirs = await openShared(`/drive/p/${encodeRef(deck)}`);
  await expect(theirs).toHaveURL(/\/slides\?deck=/);
  await expect(
    theirs.getByText(/shared this presentation\. You can view and present it\./),
  ).toBeVisible();
  await expect(theirs.getByRole("heading", { name: "Harvest supper" }).first()).toBeVisible();
  await theirs.close();
  await page.close();
});

test("a private file in a slides folder that isn't a presentation still opens in Drive", async () => {
  const page = await alice.context.newPage();
  await presentation(page, "Rota");
  await settled(page);
  const deck = new URL(page.url()).searchParams.get("deck") as string;
  const dialog = await openShare(page);
  await shareWithBob(page, dialog, "Viewer");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  // Something else is written there with Alice's next save.
  const body = '<#it> a <https://schema.org/ItemList>; <https://schema.org/name> "Seeds to buy".';
  await onWrite(page, ({ method, url }) => (method === "PUT" && url === deck ? { body } : "send"));
  const written = page.waitForResponse(
    (response) => response.url() === deck && response.request().method() === "PUT" && response.ok(),
  );
  await slideText(page).click();
  await page.keyboard.type("!");
  await written;
  // Its address says presentation, and Drive can't look inside before Bob agrees.
  const theirs = await bob.context.newPage();
  await theirs.goto(`/drive/p/${encodeRef(deck)}`);
  await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  await expect(theirs.getByText("This isn't a presentation")).toBeVisible();
  // It is the same address, so Drive doesn't ask a second time.
  await theirs.getByRole("link", { name: "Open in Drive", exact: true }).click();
  await expect(theirs.getByText("Seeds to buy")).toBeVisible();
  await expect(theirs).toHaveURL(/\/drive\/p\//);
  await theirs.close();
  await page.close();
});
