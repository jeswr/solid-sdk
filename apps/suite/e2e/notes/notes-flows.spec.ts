// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import { mkdir } from "node:fs/promises";
import { audit, capture, card, expect, navigate, searchBox, test } from "../fixtures/notes";
import { historySettled } from "../history";

test("keyboard folder navigation saves an unfinished capture", async ({ page }) => {
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Note text", exact: true })
    .fill("Keyboard capture\nKeep every word");
  const archive = page
    .getByRole("navigation", { name: "Notes folders", exact: true })
    .getByRole("link", { name: "Archive", exact: true })
    .filter({ visible: true });
  if (!(await archive.count()))
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).press("Enter");
  await archive.press("Enter");
  await expect(page).toHaveURL(/\/notes\/archive$/);
  await navigate(page, "Notes");
  await expect(card(page, "Keyboard capture")).toHaveAttribute("aria-busy", "false");
  await expect(card(page, "Keyboard capture")).toContainText("Keep every word");
  await page.reload();
  await expect(card(page, "Keyboard capture")).toBeVisible();
});

test("Notes capture, checklist, labels, archive, trash, search and persistence are accessible", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const artifactDir = "../../artifacts/playwright/notes";
  await mkdir(artifactDir, { recursive: true });
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "Notes you add appear here" })).toBeVisible();
  await capture(
    page,
    "Garden ideas",
    "Plant sunflowers beside the gate. A unique bodyword: heliotrope.",
  );
  await capture(page, "Trip plan", "Visit the coast and bring a book.");
  await page.getByRole("button", { name: "New list", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Weekend errands");
  await page.getByRole("textbox", { name: "List item 1", exact: true }).fill("Milk");
  await page.getByRole("textbox", { name: "List item 1", exact: true }).press("Enter");
  await page.getByRole("textbox", { name: "List item 2", exact: true }).fill("Bread");
  await page.getByRole("textbox", { name: "List item 2", exact: true }).press("Enter");
  await page.getByRole("textbox", { name: "List item 3", exact: true }).fill("Flowers");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Weekend errands")).toHaveAttribute("aria-busy", "false");
  await card(page, "Weekend errands").getByRole("checkbox", { name: "Bread", exact: true }).check();
  await expect(card(page, "Weekend errands")).toHaveAttribute("aria-busy", "false");
  await expect(
    card(page, "Weekend errands").getByRole("checkbox", { name: "Bread", exact: true }),
  ).toBeChecked();
  await card(page, "Garden ideas").hover();
  await card(page, "Garden ideas").getByRole("button", { name: "Pin note", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pinned", exact: true })).toBeVisible();
  await card(page, "Garden ideas").hover();
  await card(page, "Garden ideas")
    .getByRole("button", { name: "Note colour", exact: true })
    .click();
  await page.getByRole("radio", { name: "Yellow", exact: true }).check();
  await page.keyboard.press("Escape");
  await audit(page, "populated-list");
  await page.screenshot({
    path: `${artifactDir}/${testInfo.project.name}-grid.png`,
    fullPage: true,
  });
  await card(page, "Garden ideas").getByRole("button", { name: "Garden ideas" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit note", exact: true });
  await expect(dialog.getByRole("textbox", { name: "Note body", exact: true })).toContainText(
    "heliotrope",
  );
  await dialog.getByRole("button", { name: "Edit note labels", exact: true }).click();
  await page.getByRole("textbox", { name: "New label", exact: true }).fill("Ideas & plans");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Note title", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Saved");
  await audit(page, "editor");
  await page.screenshot({
    path: `${artifactDir}/${testInfo.project.name}-dialog.png`,
    fullPage: true,
  });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await navigate(page, "Ideas & plans");
  await expect(page).toHaveURL(/\/notes\/label\//);
  await expect(card(page, "Garden ideas")).toBeVisible();
  await expect(card(page, "Trip plan")).toHaveCount(0);
  // Closing from a label returns to that label, including after changing its note.
  await card(page, "Garden ideas").getByRole("button", { name: "Garden ideas" }).click();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/notes\/label\//);
  await card(page, "Garden ideas").hover();
  await card(page, "Garden ideas")
    .getByRole("button", { name: "Archive note", exact: true })
    .click();
  await expect(card(page, "Garden ideas")).toHaveCount(0);
  await navigate(page, "Archive");
  await expect(card(page, "Garden ideas")).toBeVisible();
  await audit(page, "archive");
  await card(page, "Garden ideas").hover();
  await card(page, "Garden ideas")
    .getByRole("button", { name: "Unarchive note", exact: true })
    .click();
  await expect(card(page, "Garden ideas")).toHaveCount(0);
  await navigate(page, "Notes");
  await card(page, "Trip plan").hover();
  await card(page, "Trip plan")
    .getByRole("button", { name: "More note actions", exact: true })
    .click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted 'Trip plan'", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await navigate(page, "Trash");
  await expect(card(page, "Trip plan")).toBeVisible();
  await audit(page, "trash");
  await page.screenshot({
    path: `${artifactDir}/${testInfo.project.name}-trash.png`,
    fullPage: true,
  });
  await card(page, "Trip plan").hover();
  await card(page, "Trip plan").getByRole("button", { name: "Restore note", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No notes in Trash" })).toBeVisible();
  const search = await searchBox(page);
  await search.fill("heliotrope");
  await search.press("Enter");
  await expect(card(page, "Garden ideas")).toBeVisible();
  await expect(card(page, "Trip plan")).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Garden ideas")).toBeVisible();
  await navigate(page, "Notes");
  await expect(card(page, "Trip plan")).toBeVisible();
  await expect(
    card(page, "Weekend errands").getByRole("checkbox", { name: "Bread", exact: true }),
  ).toBeChecked();
  await expect(card(page, "Garden ideas")).toHaveAttribute("data-note-colour", "yellow");
  await expect(
    card(page, "Garden ideas").getByRole("link", { name: "Ideas & plans", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("a note without a title says its first line once, and New note works from the archive", async ({
  page,
}) => {
  await page.goto("/notes/archive");
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 768) {
    // On a tablet the sidebar is a drawer behind the header's button.
    if (width < 1024)
      await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page
      .locator(".notes-sidebar")
      .getByRole("button", { name: "New note", exact: true })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(/\/notes$/);
  } else {
    await page.goto("/notes");
    await page.getByRole("button", { name: "New note", exact: true }).click();
  }
  await page
    .getByRole("textbox", { name: "Note text", exact: true })
    .fill("Call the plumber\nBefore Monday");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Call the plumber")).toHaveAttribute("aria-busy", "false");
  await expect(card(page, "Call the plumber").getByText("Call the plumber")).toHaveCount(1);
  await card(page, "Call the plumber").getByRole("button", { name: "Call the plumber" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit note", exact: true });
  await expect(dialog.getByRole("textbox", { name: "Note title", exact: true })).toHaveValue(
    "Call the plumber",
  );
  await expect(dialog.getByRole("textbox", { name: "Note body", exact: true })).toHaveText(
    "Before Monday",
  );
});

test("cards pack without gaps, are reordered by menu and key, and moves can be undone", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Short", "One line");
  await capture(page, "Long", "One\nTwo\nThree\nFour\nFive\nSix");
  await capture(page, "Newest", "Two\nlines");
  const titles = page.locator(".notes-card h3");
  await expect(titles).toHaveText(["Newest", "Long", "Short"]);
  await page.locator(".notes-card-body").first().focus();
  await page.keyboard.press("Shift+J");
  await expect(titles).toHaveText(["Long", "Newest", "Short"]);
  await expect(card(page, "Newest").getByRole("button", { name: "Newest" })).toBeFocused();
  await card(page, "Short").hover();
  await card(page, "Short").getByRole("button", { name: "More note actions", exact: true }).click();
  await page.getByRole("button", { name: "Move earlier", exact: true }).click();
  await expect(titles).toHaveText(["Long", "Short", "Newest"]);
  await page.keyboard.press("Escape");
  await historySettled(page);
  await page.reload();
  await expect(titles).toHaveText(["Long", "Short", "Newest"]);
  // No card overlaps another, and none starts above the one before it.
  const boxes = await page.locator(".notes-card").evaluateAll((cards) =>
    cards.map((element) => {
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    }),
  );
  for (const [index, a] of boxes.entries())
    for (const b of boxes.slice(index + 1)) {
      expect(b.top).toBeGreaterThanOrEqual(a.top);
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(
        true,
      );
    }
  // The actions float over the lower edge: a card is as tall as its text, hovered or not.
  const long = card(page, "Long");
  const spare = () =>
    long.evaluate((element) => {
      const text = element.querySelector(".notes-excerpt") as Element;
      return element.getBoundingClientRect().bottom - text.getBoundingClientRect().bottom;
    });
  expect(await spare()).toBeLessThan(20);
  await long.hover();
  await expect(long.locator(".notes-card-actions")).toHaveCSS("opacity", "1");
  expect(await spare()).toBeLessThan(20);
  await card(page, "Long").getByRole("button", { name: "Archive note", exact: true }).click();
  await expect(card(page, "Long")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(titles).toHaveText(["Long", "Short", "Newest"]);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  test("press and hold selects, a tap opens, and quick add is in reach", async ({ page }) => {
    await page.goto("/notes");
    await page.getByRole("button", { name: "New note", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Hold me");
    await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Then let go");
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(card(page, "Hold me")).toHaveAttribute("aria-busy", "false");
    // The tick stays out of the way of the title until notes are being selected.
    const tick = page.locator(".notes-card-select").first();
    await expect(tick).toHaveCSS("opacity", "0");
    const body = card(page, "Hold me").getByRole("button", { name: "Hold me" });
    const box = await body.boundingBox();
    if (!box) throw new Error("The card has no box");
    const cdp = await page.context().newCDPSession(page);
    const point = { x: box.x + 20, y: box.y + 20 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await expect(page.getByRole("heading", { name: "1 selected", exact: true })).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByRole("dialog", { name: "Edit note", exact: true })).toHaveCount(0);
    await expect(tick).toHaveCSS("opacity", "1");
    await body.tap();
    await expect(page.getByRole("heading", { name: "Notes", exact: true, level: 1 })).toBeVisible();
    await body.tap();
    await expect(page.getByRole("dialog", { name: "Edit note", exact: true })).toBeVisible();
    await audit(page, "touch-editor");
  });
});
