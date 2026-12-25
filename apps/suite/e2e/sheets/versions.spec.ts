// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";
import { accessible, chooseFrom, test, waitForEngine } from "./fixtures";

/** Other cells on the open sheet. Phones have no name box to choose a cell with. */
const fill = (page: Page, csv: string) =>
  page.evaluate(
    (csv) => window.__sheetsEngine?.importCsv(csv, { mode: "replace-active" }).status,
    csv,
  );

test("shows which cells changed after a version, and goes from one to the next", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  expect(await fill(page, "Rent,900\r\nFood,300\r\n")).toBe("imported");
  await chooseFrom(page, "File", "Name current version");
  const history = page.getByRole("dialog", { name: "Version history" });
  await history.getByLabel("Version name", { exact: true }).fill("Agreed");
  await history.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(history).toBeHidden();
  expect(await fill(page, "Rent,950\r\nFood,300\r\nPower,80\r\n")).toBe("imported");
  await chooseFrom(page, "File", "Version history");
  await history.getByRole("button", { name: /^Agreed/ }).click();
  await expect(history.getByText(/^3 cells are different now/)).toBeVisible();
  const changes = history.getByRole("region", { name: "Changed cells" });
  // The cells themselves are outlined, in the right places.
  await expect(history.locator('.sht-changed[data-cell="B1"]')).toBeVisible();
  await expect(history.locator('.sht-changed[data-cell="B2"]')).toHaveCount(0);
  const next = changes.getByRole("button", { name: "Next change", exact: true });
  await next.press("Enter");
  await expect(changes.getByRole("status")).toContainText("B1, 900, now 950.");
  await expect(history.locator(".sht-changed[data-current]")).toHaveText("Now 950");
  // The grid must not take the keyboard from the buttons.
  await expect(next).toBeFocused();
  await next.press("Enter");
  await expect(changes.getByRole("status")).toContainText("A3, empty, now Power.");
  await expect(next).toBeFocused();
  await changes.getByRole("button", { name: "Previous change", exact: true }).click();
  await expect(changes.getByRole("status")).toContainText("1 of 3");
  await changes.getByRole("button", { name: "List changes", exact: true }).click();
  await changes.getByRole("button", { name: /B3/ }).click();
  await expect(changes.getByRole("status")).toContainText("B3, empty, now 80.");
  // Nothing sticks out sideways on a phone.
  expect(await history.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
  await accessible(page, info, "version-changes");
});

test("shows the selected cell in a named version and the current workbook", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  expect(await fill(page, "Rent,900\r\nFood,300\r\n")).toBe("imported");
  await chooseFrom(page, "File", "Name current version");
  const versions = page.getByRole("dialog", { name: "Version history" });
  await versions.getByLabel("Version name", { exact: true }).fill("First estimate");
  await versions.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(versions).toBeHidden();
  expect(await fill(page, "Rent,950\r\nFood,300\r\n")).toBe("imported");
  await page.evaluate(() =>
    window.__sheetsEngine?.selectCell?.({
      sheetId: window.__sheetsEngine.activeSheet().id,
      cell: "B1",
      deleted: false,
    }),
  );
  await chooseFrom(page, "View", "Show edit history");
  const history = page.getByRole("dialog", { name: /Edit history of .* B1/ });
  await expect(history.getByRole("listitem").filter({ hasText: "Now" })).toContainText("950");
  await expect(history.getByRole("listitem").filter({ hasText: "First estimate" })).toContainText(
    "900",
  );
  await accessible(page, info, "cell-history");
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
});
