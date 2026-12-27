// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { shiftDay } from "@jeswr/suite-insights";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { emptyHealth, ready, resetHealthDemo } from "./health/helpers";
import { historySettled } from "./history";
import { holdDemoRead } from "./hold-demo-read";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
const accessible = async (page: Page) =>
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);

/** Insights in the demo, once the samples it reads are in place. */
const open = async (page: Page, path = "") => {
  await page.clock.setFixedTime(new Date("2026-11-11T15:00:00Z"));
  await seedDemoSession(page);
  await page.goto(`/insights${path}`);
  await expect(
    page
      .getByRole("switch", { name: "Read Health" })
      .or(page.getByRole("link", { name: "Steps", exact: true }))
      .or(page.getByRole("region", { name: "Steps", exact: true }))
      .or(page.getByRole("combobox", { name: "With", exact: true }))
      .first(),
  ).toBeVisible({ timeout: 30_000 });
};
/** Every app but these is turned off, as someone who uses only these would have it. */
const readOnly = async (page: Page, ...kept: string[]) => {
  for (const name of ["Health", "Money", "Journal", "Music", "Tasks", "Calendar"])
    if (!kept.includes(name)) {
      const source = page.getByRole("switch", { name: `Read ${name}`, exact: true });
      await source.click();
      await expect(source).not.toBeChecked();
    }
};
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

/** A phone menu owns a temporary history entry. The new query can appear on that entry
 * before the menu closes and carries the choice back to the page being reloaded. */
const chooseComparison = async (page: Page, label: string, option: string) => {
  const entry = () => page.evaluate(() => window.navigation.currentEntry?.key);
  const before = await entry();
  const field = page.getByRole("combobox", { name: label, exact: true });
  await field.click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(field).toHaveText(option);
  await expect.poll(entry).toBe(before);
};

/** A saved Health dialog can still be closing its phone history entry. */
const healthSaved = async (page: Page) => {
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await historySettled(page);
};

test("a source turned off is not read, stays off after a reload, and comes back", async ({
  page,
}) => {
  await open(page, "/sources");
  await readOnly(page, "Health", "Money");
  await accessible(page);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Read Music" })).not.toBeChecked({
    timeout: 30_000,
  });
  await page.goto("/insights");
  const week = page.getByRole("region", { name: "Last seven days" });
  await expect(week.getByRole("link", { name: "Steps", exact: true })).toBeVisible();
  await expect(week.getByRole("link", { name: "Music listens", exact: true })).toHaveCount(0);
  await page.goto("/insights/sources");
  await page.getByRole("switch", { name: "Read Music" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Music listens" })).toBeVisible({
    timeout: 30_000,
  });
});

test("a source turned off in one tab is left alone in another, which can't turn it back on", async ({
  page,
  context,
}) => {
  await open(page, "/sources");
  const other = await context.newPage();
  await open(other, "/sources");
  await page.getByRole("switch", { name: "Read Money" }).click();
  await expect(other.getByRole("switch", { name: "Read Money" })).not.toBeChecked();
  await other.getByRole("switch", { name: "Read Music" }).click();
  await expect(page.getByRole("switch", { name: "Read Music" })).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Read Music" })).not.toBeChecked({
    timeout: 30_000,
  });
  await expect(page.getByRole("switch", { name: "Read Money" })).not.toBeChecked();
});

test("with one app in use, or none, it says what to do next", async ({ page }) => {
  await open(page, "/sources");
  await readOnly(page, "Money");
  await page.goto("/insights");
  const together = page.getByRole("region", { name: "What goes together" });
  await expect(together.getByText(/so far there is only spending/)).toBeVisible();
  await together.getByRole("link", { name: "Turn on another source" }).click();
  await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
  await page.getByRole("switch", { name: "Read Money" }).click();
  await page.goto("/insights");
  await expect(page.getByText("Every source is off")).toBeVisible();
  await accessible(page);
  await noOverflow(page);
});

test("a day is read off a trend by touch, mouse and keyboard, and opens in its app", async ({
  page,
}) => {
  await open(page, "/trends");
  const steps = page.getByRole("region", { name: "Steps", exact: true });
  await expect(steps.getByText(/^\s*The scale starts at [\d,]+, not at zero\.$/)).toBeVisible();
  await page.getByRole("radio", { name: "5 months" }).check();
  await expect(page).toHaveURL(/period=150/);
  await page.reload();
  await expect(page.getByRole("radio", { name: "5 months" })).toBeChecked({ timeout: 30_000 });

  const spending = page.getByRole("region", { name: /^Spending/ });
  const plot = spending.getByRole("group", { name: /7-day average plot$/ });
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  if (!box) throw new Error("The chart has no size");
  await page.mouse.move(box.x + box.width / 2, box.y + 90);
  // What is lit is what is told, however close together the days are.
  await expect(plot.locator(".sc-active")).toHaveCount(1);
  const told = await spending.getByRole("tooltip").innerText();
  await expect(plot.locator(".sc-active")).toHaveAttribute("aria-label", told);
  await page.mouse.click(box.x + box.width / 2, box.y + 90);
  await expect(plot.locator(":focus")).toHaveAttribute("aria-label", told);
  await page.keyboard.press("ArrowRight");
  await expect(plot.locator(":focus")).not.toHaveAttribute("aria-label", told);
  const day = spending.getByRole("link", { name: /^See .* in Money$/ });
  await expect(day).toHaveAttribute("href", /period=custom&from=2026-\d\d-\d\d&to=2026/);
  await expect(spending.getByText(/^On average .* a day over \d+ days/)).toBeVisible();
  await noOverflow(page);
  // Leaving by the link and coming Back returns to the day as well as the period.
  // The day before it, which the click chose, may still be in the address for a moment.
  const at = new URL((await day.getAttribute("href")) as string, page.url()).searchParams;
  await expect(page).toHaveURL(new RegExp(`period=150&money\\.spending\\.GBP=${at.get("to")}$`));
  const link = await day.innerText();
  await day.click();
  await expect(page.getByRole("heading", { name: "Transactions", level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("radio", { name: "5 months" })).toBeChecked({ timeout: 30_000 });
  await expect(day).toHaveText(link);
  // Its dot is lit again too.
  await expect(plot.locator(".sc-chosen")).toHaveCount(1);
});

test("a comparison survives a reload, trades sides, and leads to the days behind it", async ({
  page,
}) => {
  await open(page, "/explore");
  await chooseComparison(page, "Compare", "Sleep");
  await expect(page.getByRole("combobox", { name: "With", exact: true })).toHaveText("Steps");
  await chooseComparison(page, "When", "On the same day");
  await expect(page).toHaveURL(/\?x=health\.sleep&y=health\.steps&lag=0$/);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "When", exact: true })).toHaveText(
    "On the same day",
    { timeout: 30_000 },
  );
  await expect(page.getByRole("figure", { name: "Sleep and Steps" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/r = /)).toHaveCount(0);
  const plot = page.getByRole("group", { name: "Sleep and Steps plot" });
  await plot.getByRole("button").first().focus();
  await page.keyboard.press("End");
  await expect(page.getByText(/Sleep: \d+ h.*Steps: [\d,]+ steps\./)).toBeVisible();
  // The name of the axis is under the values, not over them.
  const name = await plot.getByText("Sleep", { exact: true }).boundingBox();
  for (const value of await plot.getByText(/^[\d.]+ h$/).all()) {
    const at = await value.boundingBox();
    if (!name || !at) throw new Error("The axis has no size");
    expect(
      at.y + at.height <= name.y ||
        name.x + name.width <= at.x ||
        at.x + at.width <= name.x ||
        name.y + name.height <= at.y,
    ).toBe(true);
  }
  await noOverflow(page);
  await expect(page).toHaveURL(/&lag=0&day=2026-\d\d-\d\d$/);
  const told = await page.getByText(/Sleep: \d+ h.*Steps: [\d,]+ steps\./).innerText();
  await page.getByRole("link", { name: "Open sleep in Health" }).click();
  await expect(page).toHaveURL(/\/health\/m\/sleep/);
  await page.goBack();
  await expect(page.getByText(told, { exact: true })).toBeVisible({ timeout: 30_000 });
});

test("refreshing says when it was read, and a new day starts a new week", async ({ page }) => {
  await open(page);
  await expect(page.getByText(/^Read at /)).toBeVisible();
  const week = page.getByRole("region", { name: "Last seven days" });
  await expect(week.getByText(/10 Nov 2026/)).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled({
    timeout: 30_000,
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(week.getByText(/11 Nov 2026/)).toBeVisible({ timeout: 30_000 });
});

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
  // The heading is there from the start, the numbers once the samples are read.
  const week = page.getByRole("region", { name: "Last seven days" });
  await expect(week).toBeVisible({ timeout: 30_000 });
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

  await chooseComparison(page, "Compare", "Steps");
  await chooseComparison(page, "With", "Sleep");
  await chooseComparison(page, "When", "The next day");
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

test("goes back week by week, keeps the week after a reload, and returns to this one", async ({
  page,
}) => {
  await open(page);
  const now = page.getByRole("region", { name: "Last seven days" });
  const before = page.getByRole("region", { name: "Seven earlier days" });
  const thisWeek = await now.getByRole("listitem").filter({ hasText: "Steps" }).innerText();
  await now.getByRole("button", { name: "Earlier" }).click();
  await expect(before.getByText(/^28 Oct.*3 Nov 2026$/)).toBeVisible();
  await before.getByRole("button", { name: "Earlier" }).click();
  await expect(before.getByRole("heading", { name: "2 weeks before" })).toBeVisible();
  await expect(page).toHaveURL(/\?week=2$/);
  await accessible(page);
  await noOverflow(page);
  await page.reload();
  await expect(before.getByText(/^21.*27 Oct 2026$/)).toBeVisible({ timeout: 30_000 });
  const steps = before.getByRole("listitem").filter({ hasText: "Steps" });
  expect(await steps.innerText()).not.toBe(thisWeek);
  await before.getByRole("button", { name: "Last 7 days" }).click();
  await expect(now).toBeVisible();
  await expect(page).toHaveURL(/\/insights\/?$/);
});
test("shows everything that goes with one thing, from its trend to each chart", async ({
  page,
}) => {
  // The usual demo's one-beat difference is deliberately too small to list. Give sleep
  // two clear links here, with yesterday's steps and today's pulse, and none with weight.
  await seedDemoSession(page);
  await resetHealthDemo(page);
  await emptyHealth(page);
  await ready(page, "/health/import", "Import");
  const level = (day: number) => (day * 11) % 23;
  const rows = Array.from({ length: 60 }, (_, day) =>
    [
      shiftDay("2026-09-01", day),
      4000 + 300 * level(day + 1),
      360 + 6 * level(day),
      80 - level(day),
      70,
    ].join(","),
  );
  await page.getByLabel("Choose or drop a CSV file").setInputFiles({
    name: "two-links.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(["Date,Steps,Sleep (min),Pulse (bpm),Weight (kg)", ...rows].join("\n")),
  });
  await page.getByRole("button", { name: "Import 240 readings", exact: true }).click();
  await expect(page.getByText("240 new readings saved.", { exact: true })).toBeVisible();
  await page.goto("/insights/trends");
  await page
    .getByRole("navigation", { name: "Jump to" })
    .getByRole("link", { name: "Sleep", exact: true })
    .click();
  const sleep = page.getByRole("region", { name: "Sleep", exact: true });
  await expect(sleep).toBeInViewport();
  await accessible(page);
  await noOverflow(page);
  await sleep.getByRole("link", { name: "What goes with sleep" }).click();
  await expect(page.getByRole("heading", { name: "Compare", level: 1 })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Compare", exact: true })).toHaveText("Sleep");
  const around = page.getByRole("region", { name: "What goes with sleep" });
  const links = around.getByRole("button");
  await expect(links.nth(1)).toBeVisible();
  await expect(around).toContainText("You sleep longer the day after you walk more");
  await expect(around).toContainText("Your heart rate is lower on days you sleep longer");
  await expect(links.first()).toHaveAttribute("aria-current", "true");
  await accessible(page);
  await noOverflow(page);
  const title = await links.nth(1).evaluate((element) => element.firstChild?.textContent ?? "");
  await links.nth(1).click();
  await expect(page.getByRole("status").getByRole("heading", { name: title })).toBeInViewport();
  await expect(around.getByText(/^No clear link with /)).toBeVisible();
});
test("shows what it read last at once when someone comes back from another app", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByText(/^Read at /)).toBeVisible();
  await page.getByRole("link", { name: "Steps", exact: true }).click();
  await page.getByRole("link", { name: "Open steps in Health" }).click();
  await expect(page).toHaveURL(/\/health\/m\/steps/);
  await page.evaluate(() => {
    const seen = window as unknown as { skeleton?: boolean };
    seen.skeleton = false;
    new MutationObserver(() => {
      if (document.querySelector('[aria-label="Reading your records"]')) seen.skeleton = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.goBack();
  await expect(page.getByRole("region", { name: "Steps", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { skeleton?: boolean }).skeleton)).toBe(
    false,
  );
});

for (const [choice, pattern] of [
  ["Pounds (lb)", /1\d\d(?:\.\d)? lb/],
  ["Stones and pounds (st)", /\d+ st \d+(?:\.\d)? lb/],
] as const)
  test(`weight follows Health's ${choice} in Overview, Trends and Compare`, async ({ page }) => {
    await open(page);
    await page.goto("/health/m/weight");
    await page.getByRole("button", { name: "Units", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Units" });
    await dialog.getByLabel("Weight", { exact: true }).selectOption({ label: choice });
    await dialog.getByRole("button", { name: "Save units", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".hlt-latest")).toContainText(pattern);
    await healthSaved(page);
    await page.goto("/insights");
    const tile = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name: "Weight", exact: true }) });
    await expect(tile).toContainText(pattern, { timeout: 30_000 });
    await expect(tile).not.toContainText(" kg");
    await tile.getByRole("link", { name: "Weight", exact: true }).press("Enter");
    const trend = page.getByRole("region", { name: "Weight", exact: true });
    await expect(trend).toContainText(pattern);
    await expect(trend).not.toContainText(" kg");
    await noOverflow(page);
    await page.goto("/insights/explore");
    await chooseComparison(page, "With", "Weight");
    const plot = page.getByRole("group", { name: /and Weight plot/ });
    await plot.getByRole("button").first().focus();
    await page.keyboard.press("End");
    await expect(page.getByText(/Weight.*: .*lb\./).first()).toBeVisible();
    await noOverflow(page);
  });

test("the oldest week shows how many days each total covers", async ({ page }) => {
  await open(page);
  await page.goto("/insights?week=21");
  const week = page.getByRole("region", { name: "Seven earlier days" });
  await expect(week.getByRole("button", { name: "Earlier" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const tiles = week.getByRole("listitem");
  await expect(tiles.first()).toBeVisible();
  for (const tile of await tiles.all()) await expect(tile).toContainText(/from [12] days?/i);
  await noOverflow(page);
  await accessible(page);
});

test("weekday bars say how many days they average and fit the labelled scale", async ({ page }) => {
  await open(page, "/trends?period=30");
  const figure = page.getByRole("figure", { name: "Steps by weekday" });
  await expect(figure).toContainText(/4 Wednesdays/);
  await expect(figure).toContainText(/5 Tuesdays/);
  const labels = await figure.locator(".sc-axis g text").allTextContents();
  const numbers = labels.map((label) => Number(label.replaceAll(",", "")));
  expect(numbers.length).toBeGreaterThanOrEqual(4);
  await figure.getByRole("button", { name: "Show table for Steps by weekday" }).click();
  const averages = await figure
    .getByRole("table")
    .locator("tbody tr td:last-child")
    .allTextContents();
  const high = Math.max(...averages.map((s) => Number(s.replace(/\D/g, ""))));
  expect(high).toBeGreaterThan(7000);
  expect(Math.max(...numbers)).toBeGreaterThanOrEqual(high);
  await noOverflow(page);
  await accessible(page);
});

test("a one-beat difference stays out of findings but can still be examined in Compare", async ({
  page,
}) => {
  await open(page);
  const together = page.getByRole("region", { name: "What goes together" });
  await expect(together).toContainText("You sleep longer the day after you walk more");
  await expect(together).not.toContainText("Your heart rate is lower on days you sleep longer");
  await page.goto("/insights/explore?x=health.sleep&y=health.heartRate&lag=0");
  await expect(page.getByRole("heading", { name: "Little difference." })).toBeVisible();
  await expect(page.getByRole("figure", { name: "Sleep and Heart rate" })).toBeVisible();
  await noOverflow(page);
});

test("an earlier Health read cannot restore the offline copy after another tab is refused", async ({
  page,
  context,
}) => {
  await open(page, "/sources");
  await readOnly(page, "Health");
  await page.goto("/insights");
  const steps = page.getByRole("link", { name: "Steps", exact: true });
  await expect(steps).toBeVisible();
  const other = await context.newPage();
  await open(other);
  await other.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Open the demo before refusing a read");
    const send = pod.fetch;
    const refuse: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (method === "GET" && /\/health\/observations\/.*\.ttl$/.test(url))
        return new Response(null, { status: 403 });
      return send(input, init);
    };
    Object.assign(pod, { fetch: refuse });
  });
  const held = await holdDemoRead(page, /\/health\/observations\/.*\.ttl$/);
  await page.getByRole("button", { name: "Refresh", exact: true }).press("Enter");
  await held.waiting();
  await other.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(other.getByText("Check that this account has access, then refresh.")).toBeVisible();
  await held.release();
  await expect(page.getByText(/^Read at /)).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  const notice = page.locator(".ins-page .ins-notice");
  await expect(notice).toContainText(/offline.*once you're connected/i);
  await expect(steps).toHaveCount(0);
  await page.reload();
  await expect(notice).toContainText(/offline.*once you're connected/i);
  await expect(steps).toHaveCount(0);
  await context.setOffline(false);
});

test("Insights opens its last daily values offline and honours turning copies off elsewhere", async ({
  page,
  context,
}) => {
  await open(page);
  const week = page.getByRole("region", { name: "Last seven days" });
  const steps = week.getByRole("listitem").filter({ hasText: "Steps" });
  await expect(steps).toContainText("steps a day");
  const text = await steps.innerText();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(steps).toHaveText(text, { timeout: 15_000, useInnerText: true });
  await expect(page.locator(".ins-page .ins-notice")).toHaveCount(1);
  await expect(page.locator(".ins-page .ins-notice")).toContainText(/offline.*read at/i);
  await expect(
    page.getByText(/couldn't read any of your apps|can't reach your storage/i),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Earlier" }).press("Enter");
  await expect(page.getByRole("region", { name: "Seven earlier days" })).toBeVisible();
  await accessible(page);
  await context.setOffline(false);
  await page.goto("/settings/offline");
  await page.getByRole("checkbox", { name: "Keep my recent items available offline" }).uncheck();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).filter((key) => key.startsWith("suite.insights.cache.")),
      ),
    )
    .toEqual([]);
  await context.setOffline(true);
  await page.goto("/insights");
  await expect(page.locator(".ins-page .ins-notice")).toContainText(
    /offline.*once you're connected/i,
  );
  await expect(week).toHaveCount(0);
  await expect(
    page.getByText(/couldn't read any of your apps|can't reach your storage/i),
  ).toHaveCount(0);
  await context.setOffline(false);
});

test("Overview and Trends count recorded days against the goals saved in Health", async ({
  page,
  context,
}) => {
  await open(page);
  await page.goto("/health");
  await page.getByRole("button", { name: /^(Set goals|Goals)$/ }).click();
  const sheet = page.getByRole("dialog", { name: "Goals", exact: true });
  await sheet.getByLabel("Steps a day", { exact: true }).fill("30,007");
  await sheet.getByLabel("Hours of sleep").fill("7");
  await sheet.getByLabel("Minutes of sleep").fill("15");
  await sheet.getByRole("button", { name: "Save goals", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/to go to 30,007/)).toBeVisible();
  await healthSaved(page);
  await page.goto("/insights");
  const week = page.getByRole("region", { name: "Last seven days" });
  await expect(week).toContainText("Current goal of 30,007 steps");
  await expect(week).toContainText(/Met on 0 of [1-7] recorded days/);
  await expect(week).toContainText("Current goal of 7 h 15 min");
  await expect(week).toContainText(/Met on [0-7] of [1-7] recorded nights/);
  await noOverflow(page);
  await week.getByRole("link", { name: "Steps", exact: true }).press("Enter");
  const steps = page.getByRole("region", { name: "Steps", exact: true });
  await expect(steps).toContainText("Current goal of 30,007 steps");
  await page.getByRole("radio", { name: "30 days" }).check();
  await expect(steps).toContainText(/Met on 0 of (?:[12]\d|30) recorded days/);
  await accessible(page);
  await noOverflow(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(steps).toContainText("Current goal of 30,007 steps");
  await expect(steps).toContainText(/Met on 0 of (?:[12]\d|30) recorded days/);
});

test("hide weight alone across views and reloads and bring it back from Sources", async ({
  page,
  context,
}) => {
  await open(page, "/sources");
  const details = page.getByText("Choose Health measures", { exact: true });
  const weight = page.getByRole("switch", { name: "Show Weight" });
  await details.press("Enter");
  await expect(weight).toBeChecked();
  await weight.press("Space");
  await expect(weight).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Show Steps" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "Read Health" })).toBeChecked();
  await accessible(page);
  await noOverflow(page);
  await page.goto("/insights");
  const week = page.getByRole("region", { name: "Last seven days" });
  await expect(week.getByRole("link", { name: "Sleep", exact: true })).toBeVisible();
  await expect(week.getByRole("link", { name: "Weight", exact: true })).toHaveCount(0);
  await week.getByRole("link", { name: "Steps", exact: true }).press("Enter");
  await expect(page.getByRole("region", { name: "Steps", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Weight", exact: true })).toHaveCount(0);
  await page.goto("/insights/explore");
  const withMeasure = page.getByRole("combobox", { name: "With", exact: true });
  await withMeasure.click();
  await expect(page.getByRole("option", { name: "Sleep", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Weight", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(withMeasure).toBeFocused();
  await historySettled(page);
  await page.goto("/insights/sources");
  await details.press("Enter");
  await expect(weight).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await details.press("Enter");
  await expect(weight).not.toBeChecked();
  await weight.press("Space");
  await expect(page.getByText(/Refresh when you're online to show Weight/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(/Refresh when you're online to show Weight/)).toHaveCount(0);
  await page.goto("/insights");
  await expect(week.getByRole("link", { name: "Weight", exact: true })).toBeVisible();
});

test("a tile from an earlier week opens its own seven days and its last reading in Trends", async ({
  page,
}) => {
  await open(page, "?week=3");
  const earlier = page.getByRole("region", { name: "Seven earlier days" });
  await expect(earlier.getByText(/14.*20 Oct 2026/)).toBeVisible();
  await earlier.getByRole("link", { name: "Steps", exact: true }).press("Enter");
  const step = page.getByRole("region", { name: "Steps", exact: true });
  const week = step.getByRole("region", { name: "Week from Overview" });
  await expect(week).toContainText(/14.*20 Oct 2026/);
  await expect(week.locator("time")).toHaveCount(7);
  await expect(week.locator("time[aria-current=date]")).toHaveAttribute(
    "datetime",
    /2026-10-(1[4-9]|20)/,
  );
  await expect(step.locator(".sc-chosen")).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "30 days" })).toBeChecked();
  await noOverflow(page);
  await accessible(page);
  await page.reload();
  await expect(week).toContainText(/14.*20 Oct 2026/);
  await page.goBack();
  await expect(earlier.getByText(/14.*20 Oct 2026/)).toBeVisible();
});

test("reads older Health days on request and opens the same year offline", async ({
  page,
  context,
}) => {
  await open(page);
  await page.goto("/health");
  for (const [day, reading] of [
    ["2026-02-01", "74.1"],
    ["2026-02-02", "74.2"],
  ] as const) {
    await page.getByRole("button", { name: "Add measurement", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add measurement", exact: true });
    await dialog.getByLabel("Metric", { exact: true }).selectOption("weight");
    await dialog.getByLabel("Date and time", { exact: true }).fill(`${day}T12:00`);
    await dialog.getByLabel("Value", { exact: true }).fill(reading);
    await dialog.getByRole("button", { name: "Save measurement", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Measurement saved", { exact: true }).last()).toBeVisible();
    await healthSaved(page);
  }
  await page.goto("/insights/trends?period=150&health.weight=2026-02-02");
  const chart = page.getByRole("region", { name: "Weight", exact: true });
  await expect(chart).toBeVisible({ timeout: 30_000 });
  await expect(chart.locator(".ins-day")).not.toContainText("2 Feb 2026");

  // An earlier read of the shorter period must not overwrite the year when it finishes last.
  const other = await context.newPage();
  await open(other);
  const held = await holdDemoRead(other, /\/health\/observations\/.*\.ttl$/);
  await other.getByRole("button", { name: "Refresh", exact: true }).click();
  await held.waiting();
  const year = page.getByRole("radio", { name: "1 year", exact: true });
  await year.press("Space");
  await expect(page).toHaveURL(/period=365&health.weight=2026-02-02/);
  await expect(page.getByText(/Last 365 days, 11 Nov 2025.*10 Nov 2026/)).toBeVisible({
    timeout: 30_000,
  });
  await expect(chart.locator(".ins-day")).toContainText(/2 Feb 2026.*74\.2 kg/);
  await held.release();
  await expect(other.getByText(/^Read at /)).toBeVisible();
  await expect(other.getByRole("link", { name: "Weight", exact: true })).toBeVisible();
  await noOverflow(page);
  await accessible(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(year).toBeChecked();
  await expect(chart.locator(".ins-day")).toContainText(/2 Feb 2026.*74\.2 kg/);
  await page.getByRole("radio", { name: "3 months" }).press("Space");
  await expect(chart.locator(".ins-day")).not.toContainText("2 Feb 2026");
  await context.setOffline(false);
});

test("double text size keeps source and measure switches inside their tracks", async ({ page }) => {
  await open(page, "/sources");
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  await page.getByText("Choose Health measures", { exact: true }).click();
  for (const name of ["Read Health", "Show Steps"]) {
    const control = page.getByRole("switch", { name, exact: true });
    await expect(control).toBeChecked();
    const fits = await control.evaluate((element) => {
      const thumb = element.querySelector('[data-slot="switch-thumb"]')?.getBoundingClientRect();
      const track = element.getBoundingClientRect();
      return (
        thumb &&
        thumb.left >= track.left &&
        thumb.right <= track.right &&
        thumb.top >= track.top &&
        thumb.bottom <= track.bottom
      );
    });
    expect.soft(fits, name).toBe(true);
  }
});
