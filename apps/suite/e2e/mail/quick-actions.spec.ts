// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { importSampleMailbox, openThread, resetMailDemo } from "./helpers";

// Filing one conversation from its row: buttons under a mouse, a swipe under a finger.
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
  await importSampleMailbox(page);
});
const SUBJECT = "Dinner on Friday?";
const rowOf = (page: Page) => page.locator("tr[data-thread]").filter({ hasText: SUBJECT });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("Drafts leaves the received message alone and opens the reply for editing", async ({
  page,
}) => {
  await openThread(page, SUBJECT);
  await page.getByRole("link", { name: "Reply", exact: true }).click();
  const words = "Friday would be lovely.";
  const message = page.getByLabel("Message", { exact: true });
  await message.fill(words);
  await button(page, "Save draft").click();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await page.goto("/mail/drafts");
  const row = rowOf(page);
  await expect(row).toBeVisible();
  await expect(row.locator(".mail-row-quick, input, button")).toHaveCount(0);
  await row.focus();
  await page.keyboard.press("Delete");
  await expect(row).toBeVisible();
  await expect(button(page, "Undo")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(message).toHaveValue(words);
  await expect(button(page, "Discard")).toBeVisible();
  await page.goto("/mail/inbox");
  await expect(row).toBeVisible();
});

test.describe("with a mouse", () => {
  test.use({ locale: "en" });
  test.beforeEach(({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) < 1024, "Wide screens only");
  });

  test("shows the row's own buttons in place of its date, without moving anything", async ({
    page,
  }) => {
    const row = rowOf(page);
    const quick = row.locator(".mail-row-quick");
    await expect(quick).toHaveCSS("opacity", "0");
    const before = await row.boundingBox();
    await row.hover();
    await expect(quick).toHaveCSS("opacity", "1");
    expect(await row.boundingBox()).toEqual(before);
    const [date, buttons] = [
      await row.locator(".mail-row-meta").boundingBox(),
      await quick.boundingBox(),
    ];
    expect(buttons?.x).toBeLessThanOrEqual(date?.x ?? 0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    for (const [action, unread] of [
      ["Mark read", "false"],
      ["Mark unread", "true"],
    ] as const) {
      await button(page, `${action}: ${SUBJECT}`).click();
      await expect(row).toHaveAttribute("data-unread", unread);
      await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText(
        "",
      );
      await expect(page).toHaveURL(/\/mail\/inbox$/);
    }
    await button(page, `Archive: ${SUBJECT}`).click();
    await expect(row).toHaveCount(0);
    await button(page, "Undo").click();
    await expect(row).toHaveCount(1);
    // Filing a conversation doesn't open it.
    await expect(page).toHaveURL(/\/mail\/inbox$/);
  });

  test("filing the open row moves its reader and Delete to the next row", async ({ page }) => {
    const row = rowOf(page);
    const next = row.locator("xpath=following-sibling::tr[1]");
    const title = await next.locator(".mail-row-subject").innerText();
    await openThread(page, SUBJECT);
    await row.hover();
    await button(page, `Archive: ${SUBJECT}`).click();
    await expect(row).toHaveCount(0);
    await expect(page.locator(".mail-thread h2")).toHaveText(title);
    const reading = page.locator('tr[aria-current="true"]');
    await expect(reading.locator(".mail-row-subject")).toHaveText(title);
    await page.keyboard.press("Delete");
    await expect(page.locator("tr[data-thread]").filter({ hasText: title })).toHaveCount(0);
    await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText(
      "",
    );
    await page.goto("/mail/trash");
    await expect(page.locator("tr[data-thread]").filter({ hasText: title })).toBeVisible();
    await expect(row).toHaveCount(0);
    await page.goto("/mail/archive");
    await expect(row).toBeVisible();
  });

  test("asks before deleting a row in Trash for good, and gives the focus back", async ({
    page,
  }) => {
    await rowOf(page).hover();
    await button(page, `Delete: ${SUBJECT}`).click();
    await expect(rowOf(page)).toHaveCount(0);
    await page.goto("/mail/trash");
    await rowOf(page).hover();
    const forGood = button(page, `Delete for good: ${SUBJECT}`);
    await forGood.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(forGood).toBeFocused();
    await button(page, `Move to Inbox: ${SUBJECT}`).click();
    await expect(rowOf(page)).toHaveCount(0);
  });
});

test.describe("with a finger", () => {
  test.use({ locale: "en", hasTouch: true, isMobile: true });
  test.beforeEach(({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) > 400, "Phone only");
  });

  /** Drags the row by a share of its width. */
  async function swipe(page: Page, share: number, down = 2) {
    const row = rowOf(page);
    await row.scrollIntoViewIfNeeded();
    const box = await row.boundingBox();
    if (!box) throw new Error("The row is missing");
    const cdp = await page.context().newCDPSession(page);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + (box.width * share * step) / 8, y: y + (down * step) / 8 }],
      });
    return () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  test("deletes to the left and archives to the right, each with Undo", async ({ page }) => {
    const row = rowOf(page);
    for (const [share, word] of [
      [-0.45, "Delete"],
      [0.45, "Archive"],
    ] as const) {
      const release = await swipe(page, share);
      await expect(row.locator(".mail-row-swipe")).toHaveText(word);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await release();
      await expect(row).toHaveCount(0);
      await expect(page).toHaveURL(/\/mail\/inbox$/);
      await button(page, "Undo").click();
      await expect(row).toHaveCount(1);
      await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText(
        "",
      );
    }
  });

  test("springs back after a short swipe, and still opens with a tap", async ({ page }) => {
    const row = rowOf(page);
    await (await swipe(page, 0.2))();
    await expect(row.locator(".mail-row-swipe")).toHaveCount(0);
    await expect(row).toHaveCSS("transform", "none");
    await expect(page).toHaveURL(/\/mail\/inbox$/);
    // The click of the swiping finger is ignored for a moment.
    await page.waitForTimeout(450);
    await row.getByRole("link").tap();
    await expect(page.getByRole("heading", { name: SUBJECT, exact: true })).toBeVisible();
  });

  test("scrolls when the finger goes up or down", async ({ page }) => {
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 390, height: 520 });
    const row = rowOf(page);
    const main = page.locator(".suite-main");
    const position = () => main.evaluate((element) => element.scrollTop);
    for (const down of [-180, 180]) {
      await row.evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      const start = await position();
      const release = await swipe(page, 0.4, down);
      try {
        // Measure during the drag. Neither centring the row nor momentum should count.
        await expect
          .poll(async () => (start - (await position())) * Math.sign(down))
          .toBeGreaterThan(30);
      } finally {
        await release();
      }
      await expect(row).toHaveCount(1);
      await expect(row.locator(".mail-row-swipe")).toHaveCount(0);
      await expect(row).toHaveCSS("transform", "none");
    }
  });
});
