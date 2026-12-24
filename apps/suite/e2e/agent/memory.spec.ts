// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { DEMO_ROOT } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";
import { editSavedPod, savedSnapshot } from "../demo-storage";
import { agentScreenshot, hideSidebar, showSidebar } from "./helpers";

// The demo with its agent at work: what it is told, what it asks to keep, uses and forgets.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});
const log = (page: Page) => page.getByRole("log");
const answer = (page: Page) =>
  log(page).locator("[data-role]").last().and(page.locator('[data-role="agent"]'));
const say = async (page: Page, text: string) => {
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await composer.fill(text);
  await composer.press("Enter");
  await expect(log(page).getByText(text, { exact: true }).last()).toBeVisible();
};
/** Move inside the app, so that the demo pod keeps what happened. */
const go = async (page: Page, name: "Chat" | "Approvals" | "Memory") => {
  await showSidebar(page);
  await page
    .getByRole("navigation", { name: "Agent", exact: true })
    .getByRole("link", { name: new RegExp(`^${name}`) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/agent/${name.toLowerCase()}`));
  await hideSidebar(page);
};
const setUp = (page: Page) =>
  page.getByRole("dialog").getByRole("button", { name: "Set up this device", exact: true }).click();

test("approve a memory in chat, use it, add another, and make the agent forget", async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  await page.goto("/agent/chat/c/preferences");
  const card = log(page).getByRole("article");
  await expect(card.getByRole("heading")).toHaveText("Remember that you prefer afternoon meetings");
  await expect(card).toContainText("I prefer afternoon meetings");
  await agentScreenshot(page, info, "memory-chat");
  await card.getByRole("button", { name: "Approve", exact: true }).click();
  await setUp(page);
  await expect(answer(page)).toContainText(
    "Remembered: “I prefer afternoon meetings”. I will use it from now on.",
    { timeout: 15_000 },
  );
  await expect(card.getByRole("status")).toHaveText("Remembered");
  await expect(card.getByRole("button")).toHaveCount(0);
  await agentScreenshot(page, info, "memory-chat-remembered");
  await say(page, "What do I prefer for meetings?");
  await expect(answer(page)).toContainText("“I prefer afternoon meetings”", { timeout: 15_000 });

  await go(page, "Memory");
  const list = page.getByRole("list", { name: "What your agent remembers" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  // Said as a fact only now that the owner has approved it.
  await expect(list).toContainText("You said this in a conversation on");
  await expect(page.getByRole("heading", { name: "Not approved" })).toHaveCount(0);
  await expect(list).toContainText("You added this here on");
  await page.getByLabel("Tell your agent something to remember").fill("I like tea with milk");
  await page.getByRole("button", { name: "Remember", exact: true }).click();
  await expect(page.getByText("Your agent will remember that.")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await agentScreenshot(page, info, "memory-list");

  await page.getByRole("button", { name: "Forget: I prefer afternoon meetings" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("this can't be undone");
  // It is only as tall as its few lines; it once stretched to the height of the window.
  expect((await confirm.boundingBox())?.height).toBeLessThan(400);
  await agentScreenshot(page, info, "memory-forget");
  await confirm.getByRole("button", { name: "Forget it", exact: true }).click();
  await expect(page.getByText("Forgotten.", { exact: true })).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(2);

  await go(page, "Chat");
  await page.goto("/agent/chat?new=1");
  await say(page, "What do you remember?");
  await expect(answer(page)).toContainText("I travel by train where I can", { timeout: 15_000 });
  await expect(answer(page)).toContainText("I like tea with milk");
  await expect(answer(page)).not.toContainText("afternoon");
});

test("a forgotten memory that is put back, and one nobody approved, are ignored", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const train = "I travel by train where I can";
  const folder = `${DEMO_ROOT}agent/memory/`;
  await page.goto("/agent/memory");
  const list = page.getByRole("list", { name: "What your agent remembers" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  const forget = page.getByRole("button", { name: `Forget: ${train}` });
  const confirm = page.getByRole("alertdialog");
  // This device has no key yet, so it says what deleting without one means.
  await forget.click();
  await expect(confirm).toContainText("your agent could use it again");
  await agentScreenshot(page, info, "memory-forget-without-key");
  await confirm.getByRole("button", { name: "Set up this device", exact: true }).click();
  await setUp(page);
  await expect(confirm).not.toContainText("could use it again");
  await expect.poll(async () => (await savedSnapshot(page)).resources.length).toBeGreaterThan(0);
  const copy = (await savedSnapshot(page)).resources.filter(([url]) => url.startsWith(folder));
  await confirm.getByRole("button", { name: "Forget it", exact: true }).click();
  await expect(page.getByText("Forgotten.", { exact: true })).toBeVisible();
  await expect(forget).toHaveCount(0);

  // Another app puts its copy back, and moves a request to where approved memories are kept.
  const pending = copy.filter(([url]) => url.startsWith(`${folder}pending/`));
  expect(pending).toHaveLength(1);
  await editSavedPod(page, (snapshot) => ({
    ...snapshot,
    resources: [
      ...new Map([
        ...snapshot.resources,
        ...copy,
        ...pending.map(([url, file]) => [url.replace("/pending/", "/"), file] as const),
      ]),
    ],
  }));
  await page.reload();
  const ignored = page.getByRole("region", { name: "Not approved" });
  await expect(ignored.getByRole("listitem")).toHaveCount(2);
  await expect(list).toHaveCount(0);
  const back = ignored.getByRole("listitem").filter({ hasText: train });
  await expect(back).toContainText("something has put it back");
  await expect(back.getByRole("button")).toHaveText(["Delete"]);
  await expect(ignored).not.toContainText("You said this");
  await agentScreenshot(page, info, "memory-not-approved");
  await ignored
    .getByRole("button", { name: "Approve: I prefer afternoon meetings", exact: true })
    .click();
  await expect(list).toContainText("I prefer afternoon meetings");
  await back.getByRole("button", { name: `Delete: ${train}` }).click();
  await confirm.getByRole("button", { name: "Delete it", exact: true }).click();
  await expect(ignored).toHaveCount(0);
});

test("a memory waits with the other approvals, and declining deletes it", async ({
  page,
}, info) => {
  await page.goto("/agent/approvals");
  const title = "Remember that you prefer afternoon meetings";
  const card = page
    .getByRole("list", { name: "Approval requests" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: title }) });
  await expect(card).toContainText("Your agent says you said this in a conversation on");
  await showSidebar(page);
  const badge = (count: number) => page.getByLabel(`${count} waiting for approval`);
  await expect(badge(2)).toBeVisible();
  await hideSidebar(page);
  await agentScreenshot(page, info, "memory-approvals");
  await card.getByRole("button", { name: `Decline: ${title}` }).click();
  await setUp(page);
  await expect(card).toContainText("Declined. Your agent won't remember this.");
  await showSidebar(page);
  await expect(badge(1)).toBeVisible();
  await hideSidebar(page);
  await go(page, "Memory");
  await expect(page.getByText("I travel by train where I can", { exact: true })).toBeVisible();
  await expect(page.getByText("I prefer afternoon meetings")).toHaveCount(0);
});
