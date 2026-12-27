// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

for (const locale of ["en-GB", "ar"])
  test.describe(`Reading in ${locale}`, () => {
    test.use({ locale });
    const rtl = locale === "ar";

    for (const [path, selectors] of [
      ["/money/transactions", [".mon-tx-amount .mon-amount", ".mon-ledger-bar p"]],
      ["/health", [".hlt-big-number", ".hlt-today-tile .hlt-muted"]],
      ["/insights", [".ins-value"]],
      ["/photos", [".pho-memories strong"]],
      ["/tasks/today", [".tsk-label-filter .tsk-label-chip"]],
    ] as const)
      test(`${path} keeps signs, counts and units with their words`, async ({ page }) => {
        // Early in the day the story has no steps or sleep yet, so read it in the afternoon.
        const afternoon = new Date();
        afternoon.setUTCHours(15, 0, 0, 0);
        await page.clock.setFixedTime(afternoon);
        await seedDemoSession(page, { story: true });
        await page.goto(path);
        await expect(page.locator("html")).toHaveAttribute("dir", rtl ? "rtl" : "ltr");
        for (const selector of selectors) {
          const values = page.locator(selector);
          await expect(values.first()).toBeVisible();
          const reversed = await values.evaluateAll((nodes) =>
            nodes
              .filter((node) => getComputedStyle(node).direction !== "ltr")
              .map((node) => node.textContent),
          );
          expect(reversed).toEqual([]);
        }
      });

    test("the first half star and the keys agree with the order of the stars", async ({ page }) => {
      await seedDemoSession(page);
      await page.goto("/media");
      await page.getByRole("button", { name: "Finished Night Ferry" }).click();
      const rating = page.getByRole("slider", { name: "Rating", exact: true });
      const box = await rating.boundingBox();
      if (!box) throw new Error("Missing stars");
      await rating.click({ position: { x: box.width * (rtl ? 0.95 : 0.05), y: box.height / 2 } });
      await expect(rating).toHaveAttribute("aria-valuenow", "0.5");
      const first = rating.locator(":scope > svg").first();
      await expect(first.locator("svg")).toHaveAttribute("width", "12");
      const scale = await first.evaluate((node) => {
        const transform = getComputedStyle(node).transform;
        return transform === "none" ? 1 : new DOMMatrix(transform).a;
      });
      expect(scale).toBe(rtl ? -1 : 1);
      await rating.press(rtl ? "ArrowLeft" : "ArrowRight");
      await expect(rating).toHaveAttribute("aria-valuenow", "1");
      await rating.press(rtl ? "ArrowRight" : "ArrowLeft");
      await expect(rating).toHaveAttribute("aria-valuenow", "0.5");
    });

    test("the category tree opens towards the next item", async ({ page }) => {
      await seedDemoSession(page);
      await page.goto("/money/categories");
      const food = page.getByRole("treeitem", { name: /^Food,/ });
      const groceries = page.getByRole("treeitem", { name: /^Groceries,/ });
      await food.press(rtl ? "ArrowLeft" : "ArrowRight");
      await expect(groceries).toBeFocused();
      await groceries.press(rtl ? "ArrowRight" : "ArrowLeft");
      await expect(food).toBeFocused();
      await food.press(rtl ? "ArrowRight" : "ArrowLeft");
      await expect(food).toHaveAttribute("aria-expanded", "false");
      await food.press(rtl ? "ArrowLeft" : "ArrowRight");
      await expect(food).toHaveAttribute("aria-expanded", "true");
    });

    test("the month, its keys and the create button follow the page direction", async ({
      page,
    }) => {
      const width = page.viewportSize()?.width ?? 0;
      await seedDemoSession(page);
      await page.goto("/calendar/month?d=2026-11-10");
      await expect(page.locator("html")).toHaveAttribute("dir", rtl ? "rtl" : "ltr");
      const day = (date: number) => page.locator(`.cal-month [data-day="2026-11-${date}"]`);
      await expect(day(10)).toBeVisible();
      const here = await day(10).boundingBox();
      const next = await day(11).boundingBox();
      expect((next?.x ?? 0) - (here?.x ?? 0)).toBeCloseTo((rtl ? -1 : 1) * (here?.width ?? 0), 0);
      await day(10).press(rtl ? "ArrowLeft" : "ArrowRight");
      await expect(day(11)).toBeFocused();
      await day(11).press(rtl ? "ArrowRight" : "ArrowLeft");
      await expect(day(10)).toBeFocused();
      await expect(page.locator(".create-button-phone")).toBeVisible({ visible: width < 1024 });
      if (width < 1024) {
        const add = await page.locator(".create-button-phone").boundingBox();
        if (!add) throw new Error("Where is New event?");
        expect(rtl ? add.x : width - add.x - add.width).toBeCloseTo(16);
        expect(add.width).toBe(56);
        const tabs = await page.locator(".suite-tabbar-slot").first().boundingBox();
        expect(add.y + add.height).toBeLessThan(tabs?.y ?? page.viewportSize()?.height ?? 0);
      } else {
        await expect(page.locator(".create-button-sidebar")).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });

test("demo account changes shell language without reloading and supports Arabic RTL", async ({
  page,
}) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page.goto("/settings/appearance");
  let navigations = 0;
  // A document load is a reload; same-document history updates from the router are not.
  page.on("load", () => {
    navigations++;
  });
  await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("es");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByRole("heading", { name: "Apariencia", exact: true })).toBeVisible();
  await expect(page.getByText("Idioma y región", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Inicio", exact: true }).filter({ visible: true }),
  ).toBeVisible();
  expect(navigations).toBe(0);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Idioma", exact: true })).toHaveValue("es");
  await page.getByRole("combobox", { name: "Idioma", exact: true }).selectOption("ar");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByText("اللغة والمنطقة", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "الرئيسية", exact: true }).filter({ visible: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // The shell grid follows the reading direction: the rail (or the mobile tab bar's launcher)
  // sits on the right, and the sidebar's border is on its left edge.
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 768) {
    const rail = await page.locator(".suite-rail").first().boundingBox();
    expect(rail && rail.x + rail.width / 2).toBeGreaterThan(width / 2);
    const sidebar = page.locator(".suite-sidebar-slot").filter({ visible: true });
    if (await sidebar.count()) {
      const box = await sidebar.first().boundingBox();
      const rect = await page.locator(".suite-rail").first().boundingBox();
      expect(box && rect && box.x + box.width).toBeLessThanOrEqual((rect?.x ?? 0) + 1);
      expect(await sidebar.first().evaluate((node) => getComputedStyle(node).borderLeftWidth)).toBe(
        "1px",
      );
    }
  }
  const audit = await new AxeBuilder({ page }).analyze();
  expect(audit.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
});

test("signed-out language choice applies on the sign-in page and survives reload before restore", async ({
  page,
}) => {
  await page.goto("/signin");
  const picker = page.getByRole("combobox", { name: "Language", exact: true });
  await picker.selectOption("ar");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { level: 1, name: "تسجيل الدخول إلى Solid Suite" }),
  ).toBeAttached();
  // Record every <html dir> change with the parser state: the inline head script runs while the
  // document is still loading, before any deferred Next.js chunk can hydrate.
  await page.addInitScript(() => {
    const seen: { dir: string; state: DocumentReadyState }[] = [];
    (window as unknown as { suiteDirLog: typeof seen }).suiteDirLog = seen;
    // The init script can run before <html> exists, so observe the document's whole subtree.
    new MutationObserver((records) => {
      for (const record of records)
        if (record.target === document.documentElement)
          seen.push({ dir: document.documentElement.dir, state: document.readyState });
    }).observe(document, { attributes: true, attributeFilter: ["dir"], subtree: true });
  });
  await page.reload();
  const log = await page.evaluate(
    () => (window as unknown as { suiteDirLog: { dir: string; state: string }[] }).suiteDirLog,
  );
  expect(log[0]).toEqual({ dir: "rtl", state: "loading" });
  expect(log.map((entry) => entry.dir)).not.toContain("ltr");
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  await expect(page.getByRole("combobox", { name: "اللغة", exact: true })).toHaveValue("ar");
  await page.getByRole("combobox", { name: "اللغة", exact: true }).selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
});
