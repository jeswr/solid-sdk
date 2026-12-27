// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { agentScreenshot } from "./helpers";

// The demo a visitor sees, with its story and the agent that works in it. The other agent specs
// play the agent themselves.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});
const log = (page: Page) => page.getByRole("log");
const say = async (page: Page, text: string) => {
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await composer.fill(text);
  await composer.press("Enter");
  await expect(log(page).getByText(text, { exact: true }).last()).toBeVisible();
};
/** The newest message, once it is the agent's. */
const answer = (page: Page) =>
  log(page).locator("[data-role]").last().and(page.locator('[data-role="agent"]'));

test("ask, draft, change, approve, remember, stop and resume", async ({ page }, info) => {
  test.setTimeout(150_000);
  await page.goto("/agent/chat?new=1");
  await page.getByRole("button", { name: "What's on this week?", exact: true }).click();
  await expect(answer(page)).toContainText("Here are the next seven days.", { timeout: 15_000 });
  await expect(answer(page).getByRole("link").first()).toBeVisible();
  await agentScreenshot(page, info, "demo-week");

  await say(page, "Reply to Dana");
  await expect(answer(page)).toContainText("Send an email to Dana Finch", { timeout: 10_000 });
  await answer(page).getByRole("button", { name: "Change", exact: true }).click();
  await page.keyboard.type("say I will bring the lanterns too");
  await page.keyboard.press("Enter");
  await expect(answer(page)).toContainText("This version replaces the earlier draft", {
    timeout: 10_000,
  });
  await expect(answer(page)).toContainText("I will bring the lanterns too.");
  await expect(log(page).getByText("Replaced by a newer version")).toBeVisible();
  // The header stays where it is, however long the conversation has become.
  await expect(page.getByRole("button", { name: "Agent options", exact: true })).toBeInViewport();
  await answer(page).getByRole("button", { name: "Approve", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Set up this device", exact: true })
    .click();
  await expect(answer(page)).toContainText(
    "Sent to Dana. This is a demo, so nothing left your browser.",
    { timeout: 15_000 },
  );
  await agentScreenshot(page, info, "demo-sent");

  await say(page, "/remember I like to bring cake to a meeting");
  await answer(page).getByRole("button", { name: "Approve", exact: true }).click();
  await expect(answer(page)).toContainText("Remembered: “I like to bring cake to a meeting”.", {
    timeout: 15_000,
  });
  await say(page, "Can you reply to Dana?");
  await expect(answer(page)).toContainText(
    "You also told me: “I like to bring cake to a meeting”.",
    { timeout: 10_000 },
  );

  // A reload finds everything answered, and answers nothing twice.
  const count = await log(page).locator("[data-role]").count();
  const conversation = page.url();
  await page.reload();
  await expect(log(page).locator("[data-role]")).toHaveCount(count);
  await page.waitForTimeout(4000);
  await expect(log(page).locator("[data-role]")).toHaveCount(count);

  await page.getByRole("button", { name: "Agent options", exact: true }).click();
  await page.getByRole("menuitem", { name: /stop/i }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Stop the agent", exact: true })
    .click();
  await expect(page.getByText("Your agent is stopped", { exact: true })).toBeVisible();
  await say(page, "What needs my attention?");
  await page.waitForTimeout(3000);
  await expect(log(page).locator("[data-role]").last()).toHaveAttribute("data-role", "owner");
  await agentScreenshot(page, info, "demo-stopped");
  await log(page).getByRole("button", { name: "Resume", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Resume", exact: true }).click();
  await expect(answer(page)).toContainText("This is what I would look at first", {
    timeout: 15_000,
  });

  await page.goto("/agent/activity");
  await expect(page.getByText("Sent your reply to Dana Finch, which you approved")).toBeVisible();
  await page.goto("/agent/approvals");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // The request that was sent is not waiting any more; the newest draft is.
  await expect(page.getByText("I will bring the lanterns too.")).toHaveCount(0);
  await page.goto(conversation);
  await expect(log(page).getByText("Sent to Dana.", { exact: false })).toHaveCount(1);
});

test("two tabs give one answer", async ({ page, context }) => {
  await page.goto("/agent/chat/c/welcome");
  await expect(log(page)).toBeVisible();
  const other = await context.newPage();
  await seedDemoSession(other, { story: true });
  await other.goto("/agent/chat/c/welcome");
  await expect(log(other)).toBeVisible();
  await other.waitForTimeout(2500);
  const before = await log(page).locator("[data-role]").count();
  await say(page, "Sum up my inbox");
  await expect(answer(page)).toContainText("I have read seven messages:", { timeout: 15_000 });
  await expect(answer(other)).toContainText("I have read seven messages:", { timeout: 15_000 });
  await page.waitForTimeout(3000);
  await expect(log(page).locator("[data-role]")).toHaveCount(before + 2);
  await expect(log(other).locator("[data-role]")).toHaveCount(before + 2);
});

test("messages sent quickly are all answered, and typing goes on where it was", async ({
  page,
}, info) => {
  await page.goto("/agent/chat?new=1");
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await composer.fill("Reply to Dana");
  await composer.press("Enter");
  await composer.pressSequentially("Change: thanks", { delay: 40 });
  // Sending the first message gave the conversation an address of its own meanwhile.
  await expect(page).toHaveURL(/\/agent\/chat\/c\//);
  await expect(composer).toHaveValue("Change: thanks");
  await expect(composer).toBeFocused();
  await composer.press("Enter");
  await composer.fill("Remind me to call Carol");
  await composer.press("Enter");
  await expect(answer(page)).toContainText("I can't set reminders in this demo", {
    timeout: 15_000,
  });
  // Only the version with the change in it waits for a decision.
  await expect(log(page).getByRole("button", { name: "Approve", exact: true })).toHaveCount(1);
  const drafts = log(page).getByRole("article").filter({ hasText: "Dana" });
  await expect(drafts.last()).toContainText("Thanks.");
  await agentScreenshot(page, info, "demo-quick");
});

test("a message waits while sending is switched off, and goes once it is on", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/agent/accounts/gmail");
  const send = page.getByRole("switch", { name: "Send messages for Personal Gmail", exact: true });
  await expect(send).toBeChecked();
  await send.click();
  const setup = page.getByRole("dialog").getByRole("button", { name: "Set up this device" });
  await setup.click();
  await expect(send).not.toBeChecked();
  // The switch turns at once; the choice holds once it is saved.
  await expect(page.getByText("Saving…")).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await historySettled(page);
  await page.goto("/agent/chat?new=1");
  await say(page, "Reply to Dana");
  await answer(page).getByRole("button", { name: "Approve", exact: true }).click();
  await expect(answer(page)).toContainText("sending is switched off for Personal Gmail", {
    timeout: 15_000,
  });
  const conversation = page.url();
  await page.goto("/agent/accounts/gmail");
  await send.click();
  await expect(send).toBeChecked();
  await expect(page.getByText("Saving…")).toHaveCount(0);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.goto(conversation);
  await expect(log(page).getByText("Sent to Dana.", { exact: false })).toBeVisible({
    timeout: 15_000,
  });
});

test("the shopping list and a lunch each get a card to add", async ({ page }) => {
  // The agent used to answer both of these with what it can't do.
  await page.goto("/agent/chat?new=1");
  await say(page, "Add milk to my shopping list");
  await expect(answer(page)).toContainText("I can't open your shopping list in this demo", {
    timeout: 15_000,
  });
  const task = answer(page).getByRole("article");
  await expect(task).toContainText("Buy milk");
  await expect(task.getByRole("button", { name: "Add to Tasks", exact: true })).toBeEnabled();
  await say(page, "Book lunch with Bob on Tuesday at 1pm");
  const event = answer(page).getByRole("article");
  await expect(event).toContainText("Lunch with Bob", { timeout: 15_000 });
  await expect(event.getByRole("button", { name: "Add to calendar", exact: true })).toBeEnabled();
});

test("a task and an event asked for are added by the owner, with a button", async ({
  page,
}, info) => {
  // Start midweek so Monday is neither today nor tomorrow in the Calendar answer.
  await page.clock.setFixedTime(new Date("2026-12-02T12:00:00Z"));
  // The agent used to search the pod for these words and answer that it found nothing.
  // On Sunday it correctly says "tomorrow, Monday". From Wednesday this
  // request always names a Monday several days away.
  await page.clock.install({ time: new Date("2026-12-23T12:00:00Z") });
  await page.goto("/agent/chat?new=1");
  await say(page, "Add a task to buy milk tomorrow");
  const task = answer(page).getByRole("article");
  await expect(task).toContainText("Buy milk", { timeout: 15_000 });
  await expect(task).toContainText("Task, due ");
  await agentScreenshot(page, info, "demo-task");
  await task.getByRole("button", { name: "Add to Tasks", exact: true }).click();
  await expect(task).toContainText("Added to Tasks", { timeout: 15_000 });

  await say(page, "Create an event for lunch with Bob on Monday at 1pm");
  const event = answer(page).getByRole("article");
  await expect(event).toContainText("Lunch with Bob", { timeout: 15_000 });
  await event.getByRole("button", { name: "Add to calendar", exact: true }).click();
  const adding = page.getByRole("dialog");
  const choice = adding.getByRole("button", { name: /^Add event$/ });
  const added = adding.getByText(/^Added to /);
  await expect(choice.or(added)).toBeVisible({ timeout: 15_000 });
  if (await choice.isVisible()) await choice.click();
  await expect(added).toBeVisible({ timeout: 15_000 });
  await agentScreenshot(page, info, "demo-event");
  await page.keyboard.press("Escape");

  // The agent finds what the owner added.
  await say(page, "When is my lunch with Bob?");
  await expect(answer(page)).toContainText("“Lunch with Bob” is on Monday", { timeout: 15_000 });
  await expect(answer(page)).toContainText("December 28, from 1:00 PM to 2:00 PM");
  // After a reload the cards know what was added, and don't offer to add it again.
  await page.reload();
  const again = page.getByRole("article").filter({ hasText: "Buy milk" });
  await expect(again).toContainText("Already in Tasks", { timeout: 15_000 });
  await expect(again.getByRole("button", { name: "Add to Tasks", exact: true })).toHaveCount(0);
  const lunch = page.getByRole("article").filter({ hasText: "Lunch with Bob" });
  await expect(lunch).toContainText("Already in ", { timeout: 15_000 });
  await expect(lunch.getByRole("button", { name: "Add to calendar", exact: true })).toHaveCount(0);
  await again.getByRole("link", { name: "Open Tasks", exact: true }).click();
  await expect(page.getByText("Buy milk", { exact: true })).toHaveCount(1, { timeout: 30_000 });
});
