// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// A list opens where it was left. Only a real browser lays the page out and scrolls it.
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// The story fills the lists, so that they are long enough to scroll.
test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

/** Short enough for every list to scroll. */
const PHONE = { width: 375, height: 600 };
const main = (page: Page) => page.locator("main.suite-main");
const top = (page: Page) => main(page).evaluate((element) => Math.round(element.scrollTop));
/** Scrolls down to one of the `links` once the page has stopped growing. Says how far, and which. */
async function scrollTo(page: Page, links: string) {
  let height = -1;
  await expect
    .poll(
      async () => {
        const before = height;
        height = await main(page).evaluate((element) => element.scrollHeight);
        return (await page.locator(links).count()) > 0 && height === before;
      },
      { intervals: [1_000], timeout: 40_000 },
    )
    .toBe(true);
  const link = page.locator(links).filter({ visible: true }).last();
  // In the middle, so that the browser has no reason to scroll when it is pressed.
  await link.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const left = await top(page);
  expect(left).toBeGreaterThan(50);
  return { left, link };
}
const phone = (name: string) => {
  test.skip(name !== "375-light", "One phone width is enough");
};

for (const [path, links] of [
  ["/money", 'main a[href^="/money/transactions"]'],
  ["/health", 'main a[href^="/health/m/"]'],
  ["/home", 'main a[href^="/home/"]'],
  ["/mail/inbox", 'main a[href^="/mail/t/"]'],
] as const)
  test(`${path} returns to its place on Back`, async ({ page }, info) => {
    phone(info.project.name);
    await page.setViewportSize(PHONE);
    await page.goto(path);
    const { left, link } = await scrollTo(page, links);
    await link.click();
    await expect(page).not.toHaveURL(new RegExp(`${path}$`));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect.poll(() => top(page)).toBe(left);
    // It also stays there while the rest of the page arrives.
    await page.waitForTimeout(1_500);
    expect(Math.abs((await top(page)) - left)).toBeLessThanOrEqual(1);
  });

test("a message's own way back returns to the place in the list too", async ({ page }, info) => {
  phone(info.project.name);
  await page.setViewportSize(PHONE);
  await page.goto("/mail/inbox");
  const { left, link } = await scrollTo(page, 'main a[href^="/mail/t/"]');
  await link.click();
  await expect(page).toHaveURL(/\/mail\/t\//);
  await page
    .locator('main a[href^="/mail/inbox"]:visible, header a[href^="/mail/inbox"]:visible')
    .first()
    .click();
  await expect(page).toHaveURL(/\/mail\/inbox$/);
  await expect.poll(() => top(page)).toBe(left);
});

test.describe("Notes with touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test("Back from a partly visible note keeps the exact scroll position", async ({ page }) => {
    await page.goto("/notes");
    const selector = "button.notes-card-body";
    await scrollTo(page, selector);
    for (const position of [600, 900]) {
      await main(page).evaluate((scroller, y) => {
        scroller.scrollTop = y;
      }, position);
      await expect.poll(() => top(page)).toBe(position);
      // Tap the portion actually in view. Locator.tap() would scroll first.
      const point = await main(page).evaluate((scroller, selector) => {
        const { top, bottom } = scroller.getBoundingClientRect();
        for (const [index, card] of [...scroller.querySelectorAll(selector)].entries()) {
          const box = card.getBoundingClientRect();
          const y = Math.max(box.top, top) + 12;
          const x = box.left + box.width / 2;
          if (y < Math.min(box.bottom, bottom) && card.contains(document.elementFromPoint(x, y)))
            return { x, y, index };
        }
        throw new Error("No visible note");
      }, selector);
      await page.touchscreen.tap(point.x, point.y);
      await expect(page.getByRole("dialog", { name: "Edit note" })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/notes$/);
      await expect(page.getByRole("dialog", { name: "Edit note" })).toHaveCount(0);
      await expect.poll(() => top(page)).toBe(position);
      await page.waitForTimeout(1500);
      expect(await top(page)).toBe(position);
      await expect(main(page).locator(selector).nth(point.index)).toBeFocused();
    }
  });
});

test("the bell and the account stay in reach on a phone held sideways", async ({ page }, info) => {
  test.skip(info.project.name !== "768-light", "It sets its own size");
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/home");
  const rail = page.locator(".suite-rail");
  for (const item of [
    rail.getByRole("button", { name: /^Notifications/ }),
    rail.getByRole("button", { name: /account/i }),
  ]) {
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    expect((box?.y ?? 999) + (box?.height ?? 0)).toBeLessThanOrEqual(390);
    await item.click({ trial: true });
  }
});
