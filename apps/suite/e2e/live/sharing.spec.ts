// AUTHORED-BY Claude Opus 5.6
// How something shared reaches the other person: told in their own pod, found without a link.
import { type Page, test } from "@playwright/test";
import { expect, fileMenu, settled, sheetCsv } from "./people";
import { copiedLink, twoPeople } from "./two-people";

const people = twoPeople();
const body = (page: Page) => page.getByRole("textbox", { name: "Document body" });

async function writeDocument(page: Page, title: string, text: string) {
  await page.goto("/docs/new");
  const name = page.getByRole("textbox", { name: "Document title", exact: true });
  await name.fill(title);
  await body(page).fill(text);
  // Once in WebKit the title was gone, and the document was called after its first line.
  await expect(name).toHaveValue(title);
  await expect(page.getByText(/^Saved/).first()).toBeVisible();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  return page.getByRole("dialog");
}

/** Bob takes notices: on from an earlier journey, unless this one is run by itself. */
async function takesNotices(theirs: Page) {
  await theirs.goto("/shared");
  const turnOn = theirs.getByRole("button", { name: "Turn on notices", exact: true });
  const list = theirs.getByRole("list", { name: "Shared items", exact: true });
  await turnOn.or(list).first().waitFor();
  if (await turnOn.isVisible()) {
    await turnOn.click();
    await expect(turnOn).toHaveCount(0);
  }
}

test("someone hears that a document was shared with them, and opens it without a link", async () => {
  test.slow();
  const page = await people.alice.context.newPage();
  await test.step("someone who takes no notices can't be told, and the sharer hears so", async () => {
    const dialog = await writeDocument(page, "Seed order", "Beans and peas.");
    await people.shareWithBob(page, dialog, "Viewer");
    await expect(dialog.getByText(/couldn't be told\. Copy the link/)).toBeVisible();
    expect(await copiedLink(page, dialog)).toContain("/docs/d/");
  });
  const theirs = await people.bob.context.newPage();
  await test.step("Bob lets people tell him", async () => {
    await theirs.goto("/shared");
    await theirs.getByRole("button", { name: "Turn on notices", exact: true }).click();
    await expect(
      theirs.getByText("People can now tell you when they share something"),
    ).toBeVisible();
    await expect(theirs.getByRole("button", { name: "Turn on notices" })).toHaveCount(0);
  });
  await test.step("Alice shares with him by name, from her contacts", async () => {
    await page.goto("/contacts");
    await page.getByRole("link", { name: "New contact", exact: true }).first().click();
    await page.getByRole("textbox", { name: "Full name", exact: true }).fill("Robert Fenn");
    await page.getByLabel("Solid account", { exact: false }).fill(people.bob.person.webId);
    await page.getByRole("button", { name: "Save contact", exact: true }).click();
    await expect(page.getByText("Robert Fenn").first()).toBeVisible();
    await settled(page);
    const dialog = await writeDocument(page, "Show programme", "Judging at noon.");
    await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill("Robert");
    await page.getByRole("option", { name: /Robert Fenn/ }).click();
    await dialog.getByRole("textbox", { name: "Message", exact: true }).fill("Is noon right?");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await expect(people.bobIn(dialog).getByRole("combobox")).toContainText("Viewer");
    await settled(page);
    await expect(dialog.getByText(/couldn't be told/)).toHaveCount(0);
  });
  await test.step("Bob is told, with her message", async () => {
    await theirs.goto("/notifications");
    const notice = theirs.getByRole("listitem").filter({ hasText: "Show programme" });
    await expect(notice).toContainText("“Show programme” was shared with you");
    await expect(notice).toContainText("Is noon right?");
  });
  await test.step("and opens it from Shared with me", async () => {
    await theirs.goto("/shared");
    await theirs.getByRole("link", { name: "Show programme", exact: true }).click();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(theirs).toHaveURL(/\/docs\/d\//);
    await expect(body(theirs)).toContainText("Judging at noon.");
  });
});

test("a document shared with a group reaches the people in it", async () => {
  test.slow();
  const page = await people.alice.context.newPage();
  await page.goto("/settings/groups");
  // Access rules on these servers can't name a group: said once, in Settings, in plain words.
  if (process.env.SUITE_CSS_ACCESS?.startsWith("acp")) {
    await expect(page.getByText(/^This pod can't share with a group\./)).toBeVisible();
    const dialog = await writeDocument(page, "Rota", "Bob waters on Monday.");
    await expect(dialog.getByRole("region", { name: "People with access" })).toBeVisible();
    await expect(dialog.getByRole("region", { name: "Group sharing" })).toHaveCount(0);
    return;
  }
  const theirs = await people.bob.context.newPage();
  await takesNotices(theirs);
  await test.step("Alice makes a group with Bob in it", async () => {
    const create = page.getByRole("region", { name: "Create group", exact: true });
    await create.getByLabel("Group name", { exact: true }).fill("Allotment");
    await create.getByRole("combobox", { name: "Add people" }).fill(people.bob.person.webId);
    await create.getByRole("button", { name: "Add person", exact: true }).click();
    await create.getByRole("button", { name: "Create group", exact: true }).click();
    await expect(page.getByRole("region", { name: "Allotment", exact: true })).toBeVisible();
  });
  await test.step("and shares a document with it, with a message", async () => {
    const dialog = await writeDocument(page, "Watering rota", "Bob waters on Monday.");
    await dialog.getByRole("combobox", { name: "Add people", exact: true }).fill("Allotment");
    await dialog.getByRole("option", { name: /Allotment/ }).click();
    await dialog.getByRole("textbox", { name: "Message", exact: true }).fill("Swap if you like.");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    const groups = dialog.getByRole("region", { name: "Group sharing", exact: true });
    await expect(groups.getByRole("listitem", { name: "Allotment", exact: true })).toContainText(
      /view/i,
    );
    await settled(page);
    await expect(groups.getByText(/couldn't be told/)).toHaveCount(0);
  });
  await test.step("Bob is told, and opens it as a member", async () => {
    await theirs.goto("/notifications");
    const notice = theirs.getByRole("listitem").filter({ hasText: "Watering rota" });
    await expect(notice).toContainText("Swap if you like.");
    await theirs.goto("/shared");
    await theirs.getByRole("link", { name: "Watering rota", exact: true }).click();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(body(theirs)).toContainText("Bob waters on Monday.");
  });
});

test("what is shared from each app opens in that app from Shared with me", async () => {
  test.slow();
  const theirs = await people.bob.context.newPage();
  await takesNotices(theirs);
  const page = await people.alice.context.newPage();
  const share = async (press: string) => {
    await page.getByRole("button", { name: press, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Share/ });
    await people.shareWithBob(page, dialog, "Viewer");
    await settled(page);
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
  };
  const open = async (name: string) => {
    await theirs.goto("/shared");
    await theirs.getByRole("link", { name, exact: true }).click();
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  };
  await test.step("a note", async () => {
    await page.goto("/notes");
    await page.getByRole("button", { name: "Create a note", exact: true }).click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Rain gauge");
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Empty it on Sunday");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await settled(page);
    await page.getByRole("main").getByText("Rain gauge").first().click();
    await share("Share note");
    await open("Rain gauge");
    await expect(theirs).toHaveURL(/\/notes\/n\//);
    await expect(theirs.getByText("Empty it on Sunday").first()).toBeVisible();
  });
  await test.step("a presentation", async () => {
    await page.goto("/slides");
    await page.getByRole("button", { name: "Blank", exact: true }).click();
    await page.getByRole("textbox", { name: "Slide title", exact: true }).click();
    await page.keyboard.type("Winter talk");
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/slides\?deck=/);
    await share("Share");
    await open("Winter talk");
    await expect(theirs).toHaveURL(/\/slides\?deck=/);
    await expect(theirs.getByRole("heading", { name: "Winter talk" }).first()).toBeVisible();
  });
  await test.step("a spreadsheet", async () => {
    await page.goto("/sheets/new");
    const grid = (on: Page) => on.getByRole("region", { name: "Spreadsheet grid", exact: true });
    await expect(grid(page)).toHaveAttribute("data-editable", "true");
    await page
      .locator('canvas[id^="univer-sheet-main-canvas"]')
      .click({ position: { x: 80, y: 32 } });
    await page.keyboard.type("Seeds");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/^Saved/).first()).toBeVisible();
    await share("Share");
    await open("Untitled spreadsheet");
    await expect(theirs).toHaveURL(/\/sheets\/s\//);
    await expect(grid(theirs)).toBeVisible();
    expect(await sheetCsv(theirs)).toBe("Seeds");
  });
  await test.step("a file", async () => {
    await page.goto("/drive");
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "gate-rota.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Tuesday: Bob"),
      });
    const row = page.getByRole("row", { name: /gate-rota\.txt/ });
    await row.waitFor();
    await settled(page);
    await fileMenu(row);
    await page.getByRole("menuitem", { name: /^Share/ }).click();
    const dialog = page.getByRole("dialog", { name: /^Share/ });
    await people.shareWithBob(page, dialog, "Viewer");
    await settled(page);
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await open("gate-rota.txt");
    await expect(theirs.getByText("Tuesday: Bob")).toBeVisible();
  });
  await test.step("an album", async () => {
    await page.goto("/photos/albums");
    await page.getByRole("button", { name: "New album", exact: true }).first().click();
    const create = page.getByRole("dialog", { name: "New album", exact: true });
    await create.getByLabel("Album name", { exact: true }).fill("Prize marrows");
    await create.getByRole("button", { name: "Create album", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Prize marrows" })).toBeVisible();
    await settled(page);
    await share("Share album");
    await open("Prize marrows");
    await expect(theirs).toHaveURL(/\/photos\/a\//);
    await expect(theirs.getByRole("heading", { level: 1, name: "Prize marrows" })).toBeVisible();
  });
  await test.step("and nothing more is sent once notices are turned off", async () => {
    await theirs.goto("/settings/notifications");
    await theirs.getByRole("button", { name: "Turn off notices", exact: true }).click();
    await expect(theirs.getByRole("button", { name: "Turn on notices" })).toBeVisible();
    const dialog = await writeDocument(page, "Too late", "Nobody hears of this.");
    await people.shareWithBob(page, dialog, "Viewer");
    await expect(dialog.getByText(/couldn't be told\. Copy the link/)).toBeVisible();
  });
});
