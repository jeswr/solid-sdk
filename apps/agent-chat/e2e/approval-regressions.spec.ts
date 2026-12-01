// AUTHORED-BY Codex GPT-6.1 Sol
import { expect, type Locator, type Page, test } from "@playwright/test";
import { confirmDemo, holdUntil, send } from "./browser.ts";

async function openDemo(page: Page) {
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Confirm setup", exact: true }).click();
  await confirmDemo(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function isInert(locator: Locator) {
  return locator.evaluate((element) => !!element.closest("[inert]"));
}

test("approval and verification contain keyboard focus, restore it, and keep Stop reachable", async ({
  page,
}) => {
  await openDemo(page);
  const composer = page.locator("#composer");
  const stop = page.getByRole("button", { name: "Stop Errand", exact: true });
  await send(page, "buy socks");
  const sheet = page.locator(".sheet");
  const close = sheet.getByRole("button", { name: "Close approval" });
  const approve = sheet.getByRole("button", { name: "Approve once", exact: true });
  await expect(close).toBeFocused();
  expect(await isInert(composer)).toBe(true);
  expect(await isInert(page.locator(".topbar .menu"))).toBe(true);
  expect(await isInert(stop)).toBe(false);
  await page.keyboard.press("Shift+Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(sheet.getByRole("button", { name: "Not now", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  // Inert also prevents programmatic focus from reaching an unrelated background input.
  await composer.evaluate((element: HTMLElement) => element.focus());
  await expect(close).toBeFocused();
  await approve.click();
  const verification = page.getByRole("dialog", { name: "Confirm it is you" });
  const cancel = verification.getByRole("button", { name: "Cancel verification" });
  await expect(cancel).toBeFocused();
  expect(await isInert(close)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    verification.getByRole("button", { name: "Confirm simulated Face ID" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(verification).toHaveCount(0);
  await expect(approve).toBeFocused();
  await expect(page.locator(".receipt-head")).toHaveCount(0);
  await expect(sheet.getByRole("alert")).toContainText("Nothing was approved");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(composer).toBeFocused();
  await page.getByRole("button", { name: /^Waiting for you:/ }).click();
  await approve.click();
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".stopped-banner")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".receipt-head")).toHaveCount(0);
  await expect(page.locator(".progress .steps .stopped")).toHaveCount(1);
});

for (const activation of ["pointer", "keyboard"] as const) {
  test(`Needs you reopens the owning chat with ${activation}`, async ({ page }) => {
    await openDemo(page);
    await send(page, "buy socks");
    await page.getByRole("button", { name: "Close approval" }).click();
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    const needsYou = page.getByRole("button", { name: /^Needs you:/ });
    await expect(needsYou).toBeVisible();
    if (activation === "pointer") await needsYou.click();
    else {
      await needsYou.focus();
      await page.keyboard.press("Enter");
    }
    await expect(page.locator(".sheet")).toBeVisible();
    await expect(page.locator(".topbar .title")).toContainText("buy socks");
    await page.getByRole("button", { name: "Not now", exact: true }).click();
    await confirmDemo(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".progress .steps .asked")).toHaveCount(0);
    await expect(page.locator(".progress .steps .stopped")).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole("button", { name: "Stop Errand" })).toBeEnabled();
    await expect(page.locator(".progress .steps .stopped")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Needs you:/ })).toHaveCount(0);
  });
}

test("a completed purchase stays complete after reload", async ({ page }) => {
  await openDemo(page);
  await send(page, "buy socks");
  await page.getByRole("button", { name: "Approve once", exact: true }).click();
  await confirmDemo(page);
  await expect(page.locator(".receipt-head")).toHaveCount(1);
  const progress = page.locator(".progress").filter({ hasText: "Checking the purchase" });
  await expect(progress).toContainText("1 of 1 done");
  await expect(progress).not.toContainText("needs you");
  await page.reload();
  await expect(page.getByRole("button", { name: "Stop Errand" })).toBeEnabled();
  await expect(page.locator(".receipt-head")).toHaveCount(1);
  await expect(progress).toContainText("1 of 1 done");
  await expect(progress).not.toContainText("needs you");
});

test("disclosure facts fit the sheet and the mortgage finishes after a restored approval", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Get a mortgage decision in principle" }).first().click();
  await page.getByRole("button", { name: "Go with North Bank" }).click();
  await page.getByRole("button", { name: "Start face check" }).click();
  await confirmDemo(page);
  const share = page.getByRole("button", { name: /^Share 2/ });
  await expect(share).toBeVisible();
  await page.reload();
  await expect(share).toBeVisible();
  const facts = page.locator(".sheet .facts");
  await facts.scrollIntoViewIfNeeded();
  expect(await facts.locator("dd").count()).toBe(4);
  expect(
    await facts.evaluate((element) => {
      const sheet = element.closest(".sheet");
      if (!sheet) return false;
      const right = sheet.getBoundingClientRect().right;
      return (
        sheet.scrollWidth <= sheet.clientWidth &&
        [...element.querySelectorAll("dd")].every(
          (value) => value.getBoundingClientRect().right <= right,
        )
      );
    }),
  ).toBe(true);
  await holdUntil(page, /^Share 2/, page.getByRole("dialog", { name: "Confirm it is you" }));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Confirm it is you" })).toHaveCount(0);
  await expect(share).toBeFocused();
  await expect(page.locator(".offer-head")).toHaveCount(0);
  await holdUntil(page, /^Share 2/, page.getByRole("dialog", { name: "Confirm it is you" }));
  await confirmDemo(page);
  await expect(page.locator(".offer-head")).toHaveCount(1);
  const progress = page
    .locator(".progress")
    .filter({ hasText: "Applying for a decision in principle" });
  await expect(progress).toContainText("1 of 1 done");
  await expect(progress).not.toContainText("needs you");
  await page.reload();
  await expect(page.getByRole("button", { name: "Stop Errand" })).toBeEnabled();
  await expect(page.locator(".offer-head")).toHaveCount(1);
  await expect(progress).toContainText("1 of 1 done");
});
