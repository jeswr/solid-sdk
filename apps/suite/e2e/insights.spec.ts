// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
const accessible = async (page: Page) =>
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);

test("the week, what stands out, a comparison, trends, sources and offline browsing", async ({
  page,
  context,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-11T15:00:00Z"));
  await page.goto("/welcome?next=%2Finsights");
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/insights\/?$/);
  // The first visit fills Health, Money and Music with their samples, which can take a while.
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const week = page.getByRole("region", { name: "Last seven days" });
  await expect(week.getByRole("listitem").filter({ hasText: "Steps" })).toContainText("a day");
  await expect(
    page.getByRole("region", { name: "What stands out" }).getByRole("listitem").first(),
  ).toBeVisible();
  const linked = page.getByRole("region", { name: "What goes together" });
  await expect(linked.getByRole("article").first()).toBeVisible();
  await accessible(page);

  // A finding opens as the same comparison, with every day drawn.
  const title = await linked.getByRole("article").first().getByRole("heading").innerText();
  await linked
    .getByRole("link", { name: /^See every day/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Compare", level: 1 })).toBeVisible();
  await expect(page.getByRole("status").getByRole("heading", { name: title })).toBeVisible();

  const pick = async (label: string, option: string) => {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await pick("Compare", "Steps");
  await pick("With", "Sleep");
  await pick("When", "The next day");
  await expect(page.getByText("with sleep from the next day", { exact: false })).toBeVisible();
  await page.getByText("The statistics", { exact: true }).click();
  await expect(page.getByText("Pearson correlation", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show table for Steps and Sleep", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await accessible(page);

  /** The sidebar is a drawer below 1024 px. */
  const goTo = async (name: string) => {
    const narrow = (page.viewportSize()?.width ?? 0) < 1024;
    if (narrow) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    const navigation = page.getByRole(narrow ? "dialog" : "navigation", { name: "Insights" });
    await navigation.getByRole("link", { name, exact: true }).click();
    if (narrow) await expect(navigation).toBeHidden();
  };
  await goTo("Trends");
  const steps = page.getByRole("region", { name: "Steps", exact: true });
  await expect(steps.getByText(/^Usually .* steps a day/)).toBeVisible();
  await page.getByRole("radio", { name: "30 days" }).check();
  await expect(steps.getByText(/from (2[0-9]|30) days$/)).toBeVisible();
  await steps.getByRole("button", { name: "Show table for Steps, 7-day average" }).click();
  await expect(steps.getByRole("table")).toBeVisible();
  await accessible(page);

  await goTo("Sources");
  for (const name of ["Health", "Money", "Journal", "Music"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await accessible(page);
  await context.setOffline(true);
  await expect(page.getByText("You're offline. You can explore", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "Health", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await context.setOffline(false);
});
