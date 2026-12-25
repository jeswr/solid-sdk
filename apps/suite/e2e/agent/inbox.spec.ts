// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { loadedRecords, readAccounts } from "../../src/apps/agent/lib/readers";
import { historySettled } from "../history";
import { daemonDouble } from "./daemon-double";
import { agentScreenshot, openAgent, setupAgentKey } from "./helpers";

/** Beside the list where there is room for it, otherwise a sheet over the list. */
const opened = (page: Page) =>
  (page.viewportSize()?.width ?? 1280) >= 1100
    ? page.getByRole("region", { name: "Message", exact: true })
    : page.getByRole("dialog");
const dana = (page: Page) =>
  page.getByRole("button", { name: /Helpers' meeting before the open day/ });

test("9: calendar cards carry deterministic provenance and HTML stays inert", async ({
  page,
}, info) => {
  await openAgent(page, "inbox/gmail");
  const tabs = page.getByRole("navigation", { name: "Show messages from" });
  await expect(tabs.getByRole("link")).toHaveText(["All", "Gmail", "Microsoft Mail"]);
  await expect(tabs.getByRole("link", { name: "Matrix", exact: true })).toHaveCount(0);
  const row = dana(page);
  await expect(row).toContainText("Dana Finch");
  await expect(row).toContainText("One last helpers' meeting before the open day");
  // Said once, on the message itself, and not on every row.
  await expect(page.locator(".agent-messages")).not.toContainText(/checked|unverified/i);
  // A message is somebody else's text, so markup in it is shown and never run.
  const daemon = daemonDouble(page);
  const message = await daemon.client.read(
    `${daemon.client.paths.inbox}gmail/gmail/message-1.ttl`,
    "inbound-message",
  );
  await daemon.write({ ...message.record, text: "<b>This is plain text.</b> <img src=x>" });
  await expect(row).toContainText("<b>This is plain text.</b>");
  await row.click();
  const sheet = opened(page);
  await expect(sheet.getByRole("heading", { name: "Helpers' meeting", exact: true })).toBeVisible();
  await expect(sheet).toContainText("Little Lantern garden");
  await expect(sheet).toContainText("Your agent read this from the message.");
  await expect(sheet).toContainText("Nobody has checked that this is really from them.");
  await expect(sheet).toContainText("<b>This is plain text.</b>");
  await expect(sheet.locator("b,img,iframe,script")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
  await agentScreenshot(page, info, "inbox-calendar");
  await sheet.getByRole("link", { name: "Ask the agent to reply", exact: true }).click();
  await expect(page).toHaveURL(/\/agent\/chat\?about=message-1$/);
  await expect(page.getByRole("textbox", { name: "Message your agent" })).toHaveValue(/./);
});
test("closing a message goes back to its row, and every account is shown together by default", async ({
  page,
}, info) => {
  await openAgent(page, "inbox");
  await expect(
    page.getByRole("navigation", { name: "Show messages from" }).getByRole("link", { name: "All" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".agent-messages > li").nth(5)).toBeVisible();
  await agentScreenshot(page, info, "inbox-list");
  await dana(page).focus();
  await page.keyboard.press("Enter");
  await expect(opened(page)).toContainText("Dana Finch");
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(dana(page)).toBeFocused({ timeout: 500 });
  }).toPass();
});
test("archive signs one Archive control outside control/ and holds after reload", async ({
  page,
}, info) => {
  await setupAgentKey(page);
  await openAgent(page, "inbox/gmail");
  const daemon = daemonDouble(page);
  const controlsBefore = await daemon.client.list(daemon.client.paths.control);
  await dana(page).click();
  await opened(page).getByRole("button", { name: "Archive", exact: true }).click();
  await expect(dana(page)).toHaveCount(0);
  // The row hides optimistically; wait for the signed write before reloading.
  await expect
    .poll(async () => (await daemon.client.list(daemon.client.paths.archive)).length)
    .toBe(1);
  await historySettled(page);
  await page.reload();
  await expect(page.getByRole("button", { name: /The flat in Lisbon/ })).toBeVisible();
  await expect(dana(page)).toHaveCount(0);
  // Authority controls are untouched; the archive is one signed record in its UTC month.
  expect(await daemon.client.list(daemon.client.paths.control)).toEqual(controlsBefore);
  const partitions = await daemon.client.list(daemon.client.paths.archive);
  expect(partitions).toHaveLength(1);
  const [partition] = partitions;
  expect(partition).toMatchObject({
    url: expect.stringMatching(/\/archive\/\d{4}-\d{2}\/$/),
    container: true,
  });
  if (!partition) throw new Error("Missing archive partition");
  const archives = await daemon.client.list(partition.url);
  expect(archives).toHaveLength(1);
  expect(archives[0]?.url).toMatch(/-Archive-[0-9a-f-]+\.trig$/);
  await agentScreenshot(page, info, "inbox-archived");
});
test("each readable provider gets its own tab, and turning Read off removes it", async ({
  page,
}, info) => {
  await openAgent(page, "inbox/gmail");
  const daemon = daemonDouble(page);
  const accounts = loadedRecords(await readAccounts(daemon.client));
  const matrix = accounts.find((row) => row.provider === "matrix");
  if (!matrix) throw new Error("Missing seeded Matrix account");
  const readable = { ...matrix.restrictions, read: true };
  await daemon.write({ ...matrix, restrictions: readable });
  await daemon.write({
    ...matrix,
    id: `${daemon.client.paths.accounts}telegram.ttl`,
    provider: "telegram",
    channel: "telegram",
    label: "Telegram",
    restrictions: readable,
  });
  await page.reload();
  const tabs = page.getByRole("navigation", { name: "Show messages from" }).getByRole("link");
  await expect(tabs).toHaveText(["All", "Gmail", "Microsoft Mail", "Matrix", "Telegram"]);
  await expect(tabs.filter({ hasText: /^Messages$/ })).toHaveCount(0);
  await agentScreenshot(page, info, "inbox-provider-tabs");
  await daemon.write({ ...matrix, restrictions: { ...matrix.restrictions, read: false } });
  await page.reload();
  await expect(tabs).toHaveText(["All", "Gmail", "Microsoft Mail", "Telegram"]);
  await expect(tabs.filter({ hasText: "Matrix" })).toHaveCount(0);
});
