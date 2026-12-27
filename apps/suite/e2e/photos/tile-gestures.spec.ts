// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

const tiles = (page: Page) => page.locator(".pho-page .pho-grid .pho-tile");

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/photos/albums");
  await page.getByRole("link", { name: /^Ghent trip/ }).click({ timeout: 30_000 });
  await expect(tiles(page)).toHaveCount(8);
});

test.describe("touch selection", () => {
  test.use({ hasTouch: true });

  test("a long press selects once, and a second sweep keeps the earlier choice", async ({
    page,
  }) => {
    const client = await page.context().newCDPSession(page);
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd", index?: number) => {
      const touchPoints = [];
      if (index !== undefined) {
        const tile = tiles(page).nth(index);
        await expect(tile).toBeInViewport();
        const box = await tile.boundingBox();
        if (!box) throw new Error("Photo missing");
        touchPoints.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      }
      await client.send("Input.dispatchTouchEvent", { type, touchPoints });
    };
    const chosen = async (...indices: number[]) => {
      await expect(page.getByText(`${indices.length} selected`, { exact: true })).toBeVisible();
      await expect(tiles(page).locator("input:checked")).toHaveCount(indices.length);
      for (const index of indices)
        await expect(tiles(page).nth(index).getByRole("checkbox")).toBeChecked();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };
    await touch("touchStart", 0);
    await chosen(0);
    await touch("touchEnd");
    await chosen(0);

    await touch("touchStart", 1);
    await chosen(0, 1);
    await touch("touchMove", 3);
    await chosen(0, 1, 2, 3);
    await touch("touchMove", 2);
    await touch("touchEnd");
    await chosen(0, 1, 2);

    // A sweep starting on a tick removes just the photos swept over.
    await touch("touchStart", 2);
    await chosen(0, 1);
    await touch("touchMove", 1);
    await touch("touchEnd");
    await chosen(0);
    await page.keyboard.press("Escape");
    await tiles(page).first().getByRole("link").tap();
    await expect(page.getByRole("dialog", { name: "Belfry in Ghent" })).toBeVisible();
  });
});

test("reordering an album by drag or the phone menu survives a reload", async ({ page }) => {
  const album = tiles(page);
  const order = () =>
    album
      .locator("a[data-photo-ref]")
      .evaluateAll((links) => links.map((link) => link.getAttribute("data-photo-ref")));
  const before = await order();
  const after = [before[1], before[0], ...before.slice(2)];
  const second = album.nth(1);
  const phone = (page.viewportSize()?.width ?? 0) < 620;
  if (phone) {
    await expect(second).toHaveAttribute("draggable", "false");
    await second.getByRole("button", { name: "Actions for Coffee with Carol" }).click();
    await page.getByRole("menuitem", { name: "Move earlier" }).click();
    await expect(page.locator(".pho-save-status")).toHaveText("Photo moved earlier");
  } else {
    await expect(second).toHaveAttribute("draggable", "true");
    await album.first().dragTo(second);
    await expect(page.locator(".pho-save-status")).toHaveText("Photo order updated");
  }
  await expect.poll(order).toEqual(after);
  await page.reload();
  await expect.poll(order).toEqual(after);
  // The same tile now has a different neighbour.
  await album.first().getByRole("link").press("Alt+ArrowDown");
  await expect(page.locator(".pho-save-status")).toHaveText("Photo moved later");
  await expect.poll(order).toEqual(before);
  if (!phone) {
    await second.dragTo(album.first());
    await expect(page.locator(".pho-save-status")).toHaveText("Photo order updated");
    await expect.poll(order).toEqual(after);
  }
});
