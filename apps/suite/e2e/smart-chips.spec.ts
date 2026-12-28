// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));
test("demo Docs inserts a contact and a file chip, persists and opens the file", async ({
  page,
}) => {
  await page.goto("/docs/new");
  const title = page.getByRole("textbox", { name: "Document title", exact: true });
  await title.fill("Smart chip demo");
  await title.press("Enter");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.pressSequentially("@");
  const picker = page.getByRole("combobox", { name: "Mention a person or resource" });
  await expect(picker).toBeFocused();
  await picker.fill("Bob");
  await page.getByRole("option", { name: /Bob Meadow/ }).click();
  await expect(body.locator('a[data-chip-kind="person"]')).toHaveText("Bob Meadow");
  await body.press("End");
  await body.pressSequentially(" @");
  await picker.fill("Report");
  await expect(page.getByRole("option", { name: /Report\.pdf/ })).toBeVisible();
  await picker.press("Enter");
  const file = body.locator('a[data-chip-kind="file"]');
  await expect(file).toHaveText("Report.pdf");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await body.press("ControlOrMeta+s");
  await expect(
    page.getByRole("status").filter({ hasText: "Saved to your pod · just now" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(body.locator('a[data-chip-kind="person"]')).toHaveText("Bob Meadow");
  await expect(file).toHaveText("Report.pdf");
  await file.focus();
  const open = page.getByRole("link", { name: "Open Report.pdf", exact: true });
  await expect(open).toBeVisible();
  // A click while writing used to leave the document at once.
  await file.click();
  await expect(open).toBeVisible();
  await expect(page).toHaveURL(/\/docs\/d\//);
  // Formatting has nothing to do to an item, and its bar would cover the card.
  await page.waitForTimeout(400);
  await expect(page.getByRole("toolbar", { name: "Selection formatting" })).toBeHidden();
  // Escape closes the card and leaves the cursor in the text.
  await page.keyboard.press("Escape");
  await expect(open).toBeHidden();
  await expect(body).toBeFocused();
  await file.click();
  await open.click();
  await expect(page).toHaveURL(/\/drive\/p\//);
});

const documentBody = (page: Page) =>
  page.getByRole("textbox", { name: "Document body", exact: true });
const openReport = (page: Page) => page.getByRole("link", { name: "Open Report.pdf", exact: true });
async function linkReport(page: Page, text: ReturnType<typeof documentBody>) {
  await text.pressSequentially("@");
  await page.getByRole("combobox", { name: "Mention a person or resource" }).fill("Report");
  await page.getByRole("option", { name: /Report\.pdf/ }).click();
  const chip = text.locator('a[data-chip-kind="file"]');
  await expect(chip).toHaveText("Report.pdf");
  return chip;
}
async function newDocument(page: Page, name: string) {
  await page.goto("/docs/new");
  const title = page.getByRole("textbox", { name: "Document title", exact: true });
  await title.fill(name);
  await title.press("Enter");
  return documentBody(page);
}

test("a linked item in a document opens in a new tab with Ctrl or the middle button", async ({
  page,
  context,
}) => {
  const body = await newDocument(page, "New tabs");
  await body.pressSequentially("Read ");
  const chip = await linkReport(page, body);
  for (const click of [
    () => chip.click({ modifiers: ["ControlOrMeta"] }),
    () => chip.click({ button: "middle" }),
  ]) {
    const [tab] = await Promise.all([context.waitForEvent("page"), click()]);
    await expect(tab).toHaveURL(/\/drive\/p\//);
    await tab.close();
  }
  await expect(page).toHaveURL(/\/docs\//);
});

test("the keyboard moves past a linked item, opens its card and deletes it", async ({ page }) => {
  const body = await newDocument(page, "Keys only");
  await body.pressSequentially("Read ");
  const chip = await linkReport(page, body);
  await expect(body).toBeFocused();
  await body.pressSequentially("today");
  // Past the word, its space and the item, then on to the text before it.
  for (let step = 0; step < 6; step++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(body.locator(".suite-chip[data-selected]")).toHaveText("Report.pdf");
  await page.keyboard.press("Enter");
  await expect(openReport(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(openReport(page)).toBeHidden();
  await expect(body).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("the ");
  await expect(body).toHaveText("Read the Report.pdf today");
  await page.keyboard.press("ArrowRight");
  await expect(body.locator(".suite-chip[data-selected]")).toHaveText("Report.pdf");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("!");
  await expect(body).toHaveText("Read the Report.pdf! today");
  for (let step = 0; step < 2; step++) await page.keyboard.press("ArrowLeft");
  // Undo takes back whatever was typed within half a second together; make this its own step.
  await page.waitForTimeout(700);
  await page.keyboard.press("Backspace");
  await expect(chip).toHaveCount(0);
  await expect(body).toHaveText("Read the ! today");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(chip).toHaveCount(1);
  await chip.click();
  // Typing after a click used to replace the item.
  await page.keyboard.type("?");
  await expect(body).toHaveText("Read the Report.pdf?! today");
  await chip.click();
  await page.keyboard.press("Enter");
  await expect(openReport(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/drive\/p\//);
});

test("Find counts linked items and Replace leaves them alone", async ({ page }) => {
  const body = await newDocument(page, "Find links");
  await body.pressSequentially("The report is ");
  const chip = await linkReport(page, body);
  await body.pressSequentially("and one more report");
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("report");
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next match", exact: true }).click();
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await expect(body.locator(".docs-find-active")).toHaveText("Report.pdf");
  await expect(page.getByText("Linked items won't be replaced.")).toBeVisible();
  await page.getByRole("textbox", { name: "Replace", exact: true }).fill("summary");
  await page.getByRole("button", { name: "Replace all", exact: true }).click();
  await expect(page.getByText("Replaced 2", { exact: true })).toBeVisible();
  await expect(body).toHaveText("The summary is Report.pdf and one more summary");
  await expect(chip).toHaveCount(1);
});

test("a checkbox is named after the linked item beside it", async ({ page }) => {
  const body = await newDocument(page, "Named boxes");
  await body.pressSequentially("[] ");
  await linkReport(page, body);
  await expect(body.getByRole("checkbox", { name: "Report.pdf", exact: true })).toBeVisible();
});

test("@ finds a file while the pod is still being read", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  const body = page.getByRole("textbox", { name: "Note text", exact: true });
  await body.fill("Linked note");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Linked note", exact: true }).click();
  // On a slow pod, the first look finds nothing. It used to say "No matches" and leave it there.
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod as unknown as { fetch: typeof fetch };
    const real = pod.fetch;
    pod.fetch = async (...request) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return real(...request);
    };
  });
  await linkReport(page, page.getByRole("textbox", { name: "Note body", exact: true }));
});

test("a linked item in a note shows its card without leaving the note", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Linked note");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Linked note", exact: true }).click();
  const body = page.getByRole("textbox", { name: "Note body", exact: true });
  await body.press("ControlOrMeta+End");
  // The list opens beside the "@", and Escape closes the list but not the note.
  await body.pressSequentially(" @");
  const list = page.getByRole("dialog", { name: "Insert a mention" });
  const place = await list.boundingBox();
  const line = await body.locator("p").last().boundingBox();
  if (!place || !line) throw new Error("The list or its line is not shown.");
  const below = place.y - (line.y + line.height);
  const above = line.y - (place.y + place.height);
  expect(Math.max(below, above)).toBeGreaterThanOrEqual(-4);
  expect(Math.max(below, above)).toBeLessThan(24);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(body).toBeFocused();
  await body.pressSequentially(" ");
  const chip = await linkReport(page, body);
  await chip.click();
  await expect(openReport(page)).toBeVisible();
  // The note's window must not cut the card off.
  const window = await page.getByRole("dialog", { name: "Edit note", exact: true }).boundingBox();
  await expect
    .poll(async () => (await page.locator(".suite-chip-card").boundingBox())?.x ?? -1)
    .toBeGreaterThanOrEqual(window?.x ?? Number.POSITIVE_INFINITY);
  await page.keyboard.press("Enter");
  await expect(openReport(page)).toBeFocused();
  // Escape belongs to the card first: the note stays open.
  await page.keyboard.press("Escape");
  await expect(openReport(page)).toBeHidden();
  await expect(body).toBeFocused();
  await chip.click();
  await openReport(page).click();
  await expect(page).toHaveURL(/\/drive\/p\//);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });
  test("a tap on a linked item shows the card, whose link opens it", async ({ page }) => {
    const body = await newDocument(page, "Tapped");
    await body.pressSequentially("Read ");
    const chip = await linkReport(page, body);
    await chip.tap();
    await expect(openReport(page)).toBeVisible();
    // No pointer rests on the item, so the card has to stay by itself.
    await page.waitForTimeout(600);
    await expect(openReport(page)).toBeVisible();
    await expect(page).toHaveURL(/\/docs\//);
    await openReport(page).tap();
    await expect(page).toHaveURL(/\/drive\/p\//);
  });
});

test("demo Chat composer inserts and sends a resource chip", async ({ page }) => {
  await page.goto("/chat/new");
  await page.getByRole("button", { name: /^Make it a room/ }).click();
  await page.getByRole("textbox", { name: "Room name", exact: true }).fill("Chip chat");
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Look at @");
  const picker = page.getByRole("combobox", { name: "Mention a person or resource" });
  await picker.fill("Report");
  await page.getByRole("option", { name: /Report\.pdf/ }).click();
  // The field shows the name; the address goes with the message.
  await expect(message).toHaveValue(/^Look at @Report\.pdf/);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const sent = page.locator('.chat-message-text a[data-chip-kind="file"]').last();
  await expect(sent).toHaveText("Report.pdf");
  // A sent message is only read, so one click still opens the item.
  await sent.click();
  await expect(page).toHaveURL(/\/drive\/p\//);
});
