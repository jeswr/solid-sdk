// AUTHORED-BY Claude Opus 5.6
// Ask and Agent on a real server: what they read was written by other apps, or by the owner in a
// conversation, and the demo pod answers all of it from memory.
import { markKnownGap } from "./known-gaps";
import { expect, PHONE, sendMessage, settled, test } from "./people";

/** One green dot. */
const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
test.beforeEach(() => markKnownGap(test.info()));

test("Ask answers from a task that was just added, and goes on from there", async ({ page }) => {
  await page.goto("/tasks/inbox");
  const input = page.getByPlaceholder(/^Add a task…/);
  await expect(page.getByRole("main").getByText(/Inbox/).first()).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("q");
  await input.fill("Prune the quince tomorrow");
  await input.press("Enter");
  await input.press("Escape");
  await expect(page.getByRole("main").getByText("Prune the quince").first()).toBeVisible();
  await settled(page);

  await page.goto("/ask");
  const box = page.getByRole("textbox", { name: "Your question", exact: true });
  const answer = page.getByRole("region", { name: "Answer", exact: true });
  await box.fill("Which tasks are due today?");
  await box.press("Enter");
  await expect(answer).toContainText("Understood as", { timeout: 45_000 });
  await expect(answer).not.toContainText("Prune the quince");
  await box.fill("And tomorrow?");
  await box.press("Enter");
  await expect(answer).toContainText("Which tasks are due tomorrow?");
  await expect(answer).toContainText("Prune the quince");
});

test("Agent keeps a conversation, its new name, and nothing of it once it is deleted", async ({
  page,
}) => {
  const box = page.getByRole("textbox", { name: "Message your agent" });
  const list = page.getByRole("complementary", { name: "Conversations" });
  // A phone shows either the list or the open conversation.
  const showList = async () => {
    if (PHONE) await page.getByRole("link", { name: "All conversations", exact: true }).click();
  };
  const start = async (words: string) => {
    await page.goto("/agent/chat?new=1");
    await box.fill(words, { timeout: 30_000 });
    await sendMessage(page, box);
    await expect(page).toHaveURL(/\/agent\/chat\/c\/[0-9a-f-]+$/, { timeout: 20_000 });
    await showList();
    const link = list.getByRole("link", { name: words });
    await expect(link).toBeVisible();
    if (PHONE) await link.click();
    await settled(page);
  };
  // No agent has ever run on this pod. A conversation can start before one does.
  await page.goto("/agent/chat");
  await expect(page.getByRole("heading", { name: "Meet your agent" })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Look around first" }).click();
  await start("Plan the orchard");
  await start("Order seed potatoes");
  // A picture and a list go with the next message, and are there again after a reload.
  await page.getByLabel("Choose pictures or files").setInputFiles([
    { name: "Bed.png", mimeType: "image/png", buffer: Buffer.from(DOT, "base64") },
    { name: "Seed list.txt", mimeType: "text/plain", buffer: Buffer.from("Charlotte, Pink Fir") },
  ]);
  await expect(page.getByRole("list", { name: "Files to send" }).getByRole("listitem")).toHaveCount(
    2,
  );
  await box.fill("Two kilos of Charlotte");
  await sendMessage(page, box);
  await expect(page.getByRole("log").getByText("Sending…")).toHaveCount(0);
  await settled(page);
  const conversation = page.url();

  await showList();
  await list.getByRole("button", { name: "Options for Order seed potatoes" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Spring planting");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await settled(page);
  await page.reload();
  if (PHONE) await list.getByRole("link", { name: /Spring planting/ }).click();
  await expect(page.getByRole("heading", { name: "Spring planting" })).toBeVisible();
  await expect(page.getByRole("log").getByText("Two kilos of Charlotte")).toBeVisible();
  await expect(
    page
      .getByRole("log")
      .getByRole("button", { name: /^Open Bed\./ })
      .locator("img"),
  ).toBeVisible();
  const saved = page.waitForEvent("download");
  await page.getByRole("log").getByRole("button", { name: "Save Seed list.txt" }).click();
  expect((await saved).suggestedFilename()).toBe("Seed list.txt");

  await showList();
  await list.getByRole("searchbox", { name: "Search conversations" }).fill("charlotte");
  await expect(list.getByRole("status")).toHaveText("1 conversation found");
  await expect(list.getByRole("link", { name: /Spring planting/ })).toBeVisible();
  await list.getByRole("button", { name: "Clear search" }).click();

  // The same conversation in another tab, with something half written.
  const other = await page.context().newPage();
  await other.goto(conversation);
  await other.getByRole("button", { name: "Look around first" }).click({ timeout: 30_000 });
  await expect(other.getByRole("log").getByText("Two kilos of Charlotte")).toBeVisible({
    timeout: 30_000,
  });
  const otherBox = other.getByRole("textbox", { name: "Message your agent" });
  await otherBox.fill("And a bag of grit");

  await list.getByRole("button", { name: "Options for Spring planting" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/agent\/chat$/);
  // It comes back whole, and then goes for good.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page).toHaveURL(conversation, { timeout: 30_000 });
  await expect(page.getByRole("log").getByText("Two kilos of Charlotte")).toBeVisible({
    timeout: 30_000,
  });
  if (!(await list.isVisible()))
    await page.getByRole("link", { name: "All conversations", exact: true }).click();
  // Its folder goes last. Loading the page again before that would stop the deletion halfway.
  const slug = new URL(conversation).pathname.split("/").at(-1);
  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      response.url().endsWith(`/${slug}/`) &&
      response.ok(),
    { timeout: 60_000 },
  );
  await list.getByRole("button", { name: "Options for Spring planting" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/agent\/chat$/);
  await deleted;
  // Sending from the other tab doesn't bring it back, and the words are not lost.
  const nothing = other.getByRole("heading", { name: "There is nothing here" });
  if (!(await nothing.isVisible())) await sendMessage(other, otherBox).catch(() => undefined);
  await expect(nothing).toBeVisible({ timeout: 20_000 });
  await other.getByRole("button", { name: "Start a new conversation" }).click();
  await expect(otherBox).toHaveValue("And a bag of grit");
  await other.close();

  await page.reload();
  await expect(list.getByRole("link", { name: /Plan the orchard/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /Spring planting|Order seed/ })).toHaveCount(0);
});
