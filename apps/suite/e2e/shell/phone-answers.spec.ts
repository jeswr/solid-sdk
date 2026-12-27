// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";

test.use({
  hasTouch: true,
  isMobile: true,
  locale: "en-GB",
  timezoneId: "Europe/London",
  actionTimeout: 20_000,
});
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("Ask keeps the previous answer on Back and never sends the question to a service", async ({
  page,
}) => {
  await seedDemoSession(page, { story: true });
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/ask" || /lisbon|astrophysics/i.test(url.search))
      requests.push(url.pathname);
  });
  await page.goto("/ask");
  const input = page.getByRole("textbox", { name: "Your question", exact: true });
  const answer = page.getByRole("region", { name: "Answer", exact: true });
  const first = "Where are we staying in Lisbon?";
  await input.fill(first);
  await input.press("Enter");
  await expect(answer).toContainText("Casa da Aurora", { timeout: 45_000 });
  await expect(input).toBeInViewport();
  await action(page, "Clear the question").tap();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("Unicorn astrophysics");
  await input.press("Enter");
  await expect(answer).toContainText("Nothing in your pod");
  await page.goBack();
  await expect(input).toHaveValue(first);
  await expect(answer).toContainText("Casa da Aurora");
  await noSidewaysScroll(page, "Previous answer");
  expect(requests).toEqual([]);
});

test("Insights leaves a source off and opens the selected day of a trend", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-11T15:00:00Z"));
  await seedDemoSession(page);
  await page.goto("/insights/sources");
  const music = page.getByRole("switch", { name: "Read Music" });
  await expect(music).toBeChecked();
  await music.tap();
  await expect(music).not.toBeChecked();
  await page.reload();
  await expect(music).toBeVisible();
  await expect(music).not.toBeChecked();
  await page.goto("/insights/trends");
  const spending = page.getByRole("region", { name: /^Spending/ });
  const plot = spending.getByRole("group", { name: /7-day average plot$/ });
  await expect(plot).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Music listens", exact: true })).toHaveCount(0);
  await plot.tap();
  const chosen = plot.locator(".sc-active");
  await expect(chosen).toHaveCount(1);
  await expect(chosen).toHaveAttribute(
    "aria-label",
    await spending.getByRole("tooltip").innerText(),
  );
  const day = spending.getByRole("link", { name: /^See .* in Money$/ });
  await expect(day).toHaveAttribute("href", /period=custom&from=2026-\d\d-\d\d&to=2026/);
  const href = await day.getAttribute("href");
  if (!href) throw new Error("No date selected");
  await noSidewaysScroll(page, "Insights day");
  await day.tap();
  await expect(page).toHaveURL(new URL(href, page.url()).href);
  await page.goBack();
  await expect(day).toHaveAttribute("href", href);
});

test("Agent leaves a changed draft unsent, then finds, renames and deletes the demo conversation", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedDemoSession(page, { story: true });
  await page.goto("/agent/chat?new=1");
  const input = page.getByRole("textbox", { name: "Message your agent" });
  const log = page.getByRole("log");
  await input.fill("Reply to Dana");
  await action(page, "Send message").tap();
  const change = log.getByRole("button", { name: "Change", exact: true });
  await change.tap();
  await expect(input).toBeFocused();
  await page.keyboard.type("say I will bring the lanterns too");
  await action(page, "Send message").tap();
  await expect(log).toContainText("I will bring the lanterns too.");
  await expect(log).toContainText("Replaced by a newer version");
  await log.getByRole("button", { name: "Decline", exact: true }).tap();
  const device = page.getByRole("dialog", { name: "Set up approvals on this device" });
  await device.getByRole("button", { name: "Set up this device", exact: true }).tap();
  await expect(device).toBeHidden();
  await expect(log).toContainText("Okay, I won't send it.");
  await expect(log).not.toContainText("Sent to Dana");
  await noSidewaysScroll(page, "Agent's response");
  const back = page.getByRole("link", { name: "All conversations", exact: true });
  if (await back.isVisible()) await back.tap();
  const list = page.getByRole("complementary", { name: "Conversations" });
  const search = list.getByRole("searchbox", { name: "Search conversations" });
  await search.fill("lanterns");
  await expect(list.getByRole("status")).toHaveText("1 conversation found");
  const row = list.getByRole("listitem").filter({ hasText: /lanterns/i });
  const more = row.getByRole("button", { name: /^Options for/ });
  await more.tap();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).tap();
  const rename = page.getByRole("dialog", { name: "Rename conversation" });
  const name = "Autumn picnic";
  await rename.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await rename.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(row).toContainText(name);
  const ask = async () => {
    await more.tap();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  };
  await ask();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("can't be brought back");
  await question.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(more).toBeFocused();
  await ask();
  await question.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(page.getByText("Conversation deleted", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(list.getByRole("status")).toHaveText("No conversation has “lanterns”");
});
