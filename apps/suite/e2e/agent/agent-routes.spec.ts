// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const routes = [
  ["", "Chat", "Plan my week"],
  ["chat", "Chat", "Plan my week"],
  ["chat/c/welcome", "Chat", "Nothing is sent until you approve it."],
  ["approvals", "Approvals", "Send an email to Dana Finch"],
  ["approvals/send-reply", "Approval request", "I will bring the posters with me."],
  ["approvals/remember-preference", "Approval request", "Remember: I prefer afternoon meetings."],
  ["approvals/prohibited-send", "Approval request", "Your permissions never allow this"],
  ["permissions", "Permissions", "What it may do now"],
  ["permissions/history", "Earlier permissions", "In use now"],
  ["accounts", "Accounts", "Personal Gmail"],
  ["accounts/gmail", "Personal Gmail", "What your agent may do here"],
  ["inbox", "Inbox", "Helpers' meeting before the open day"],
  ["inbox/gmail", "Inbox", "Dana Finch"],
  ["inbox/graph-mail", "Inbox", "Rehearsal is in the big room"],
  ["activity", "Activity", "which you approved"],
  ["activity/11", "Sent an email to Bob Meadow, which you approved", "How this came about"],
  ["settings", "Settings", "Your agent is running."],
] as const;

for (const [route, heading, item] of routes) {
  test(`${route || "root"} reads seeded records and is accessible`, async ({ page }, info) => {
    await seedDemoSession(page);
    await page.goto(`/agent/${route}`);
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
    await expect(page.getByText(item).filter({ visible: true }).first()).toBeVisible();
    await expect(page).toHaveTitle(/Agent/);
    if (route === "approvals/send-reply") {
      const prepared = page.getByRole("region", { name: "What your agent prepared" });
      await expect(prepared).toContainText("Dana Finch <");
      await expect(prepared).toContainText(/Hi Dana,\s+.*works for me\./);
      await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
      await expect(page.getByRole("button", { name: "Decline", exact: true })).toBeEnabled();
      await expect(
        page.getByRole("button", { name: "Approve and allow similar for 7 days", exact: true }),
      ).toBeEnabled();
    }
    if (route === "chat/c/welcome") {
      await expect(page.getByRole("textbox", { name: "Message your agent" })).toBeEnabled();
      await expect(page.getByRole("link", { name: /^Details/ })).toBeVisible();
    }
    if (route === "inbox/gmail") {
      await page.getByRole("button", { name: /Helpers' meeting before the open day/ }).click();
      await expect(
        page.getByRole("heading", { name: "Helpers' meeting", exact: true }),
      ).toBeVisible();
      await expect(page.getByText("Your agent read this from the message.")).toBeVisible();
    }
    const result = await new AxeBuilder({ page }).analyze();
    expect(
      result.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
    ).toEqual([]);
    await page.evaluate(() => document.fonts.ready);
    const directory = fileURLToPath(
      new URL("../../../../artifacts/playwright/agent/", import.meta.url),
    );
    await mkdir(directory, { recursive: true });
    await page.screenshot({
      path: `${directory}/${route.replaceAll("/", "-") || "root"}-${info.project.name}.png`,
      fullPage: true,
    });
  });
}
