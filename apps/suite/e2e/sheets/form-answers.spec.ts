// AUTHORED-BY GPT-6.3 Astra

import { expect, type Page } from "@playwright/test";
import type { IWorkbookData } from "@univerjs/core";
import { accessible, chooseFrom, test, waitForEngine } from "./fixtures";

const file = "open-day-helpers.ttl";
const saved = (page: Page) => expect(page.locator(".sht-save")).toHaveText("Saved to your pod");
const book = (page: Page) =>
  page.evaluate(() => {
    const engine = window.__sheetsEngine;
    const data = engine?.snapshot() as unknown as IWorkbookData;
    return data.sheetOrder.map((id) => ({
      id,
      name: data.sheets[id]?.name,
      link: data.sheets[id]?.custom?.formAnswers,
      csv: engine?.exportCsv(id),
      cells: data.sheets[id]?.cellData,
    }));
  });

test("refresh keeps earlier cells and brings new answers in as literal text", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  await page.goto(`/forms?form=${file}&view=answers`);
  await page.getByRole("button", { name: "Open in Sheets", exact: true }).click();
  await expect(page).toHaveURL(/\/sheets\/s\//, { timeout: 60000 });
  await waitForEngine(page);
  const address = page.url();
  const [original] = await book(page);
  expect(original?.link).toEqual({ version: 1, file });
  expect(original?.csv).toContain("Your name");
  await accessible(page, info, "answers-workbook");
  await page.evaluate(() => {
    const engine = window.__sheetsEngine;
    if (!engine) throw new Error("Expected a spreadsheet");
    engine.selectCell?.({ sheetId: engine.activeSheet().id, cell: "C2", deleted: false });
    engine.focus?.();
  });
  await page.keyboard.type("Checked");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await book(page))[0]?.cells?.[1]?.[2]?.v).toBe("Checked");
  await saved(page);
  await page.goto(
    `/forms/f?form=${encodeURIComponent(`https://alice.demo.pod/forms/${file}#form`)}`,
  );
  await page.getByRole("textbox", { name: /^Your name/ }).fill("=7+2");
  await page.getByRole("checkbox", { name: "Morning, 10 to 1", exact: true }).check();
  await page.getByRole("button", { name: "Send answers", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your answers were sent" })).toBeVisible();
  await page.goto(address);
  await waitForEngine(page);
  await chooseFrom(page, "Data", "Refresh form answers…");
  const preview = page.getByRole("dialog", { name: "Refresh form answers" });
  await expect(preview).toContainText("4 answers");
  await expect(preview).toContainText("Anyone who can open");
  expect(await book(page)).toHaveLength(1);
  await accessible(page, info, "answers-refresh");
  await preview.getByRole("button", { name: "Add sheet" }).click();
  await expect(preview).toHaveCount(0);
  await expect.poll(async () => (await book(page)).length).toBe(2);
  await saved(page);
  await page.reload();
  await waitForEngine(page);
  const [previous, current] = await book(page);
  expect(previous?.cells?.[1]?.[2]?.v).toBe("Checked");
  expect(previous?.id).toBe(original?.id);
  expect(current?.link).toEqual({ version: 1, file });
  const cells = current?.cells;
  if (!cells) throw new Error("Missing answer cells");
  expect(Object.keys(cells).map((row) => cells[Number(row)]?.[2])).toContainEqual(
    expect.objectContaining({ v: "=7+2", t: 1 }),
  );
  expect(current?.csv).not.toContain("Checked");
  await chooseFrom(page, "Data", "Refresh form answers…");
  await expect(preview).toContainText("up to date");
  await accessible(page, info, "answers-current");
  await preview.getByRole("button", { name: "Show sheet" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__sheetsEngine?.activeSheet().id))
    .toBe(current?.id);
  expect(await book(page)).toHaveLength(2);
});

test("an existing workbook can choose a form and cancel before adding answers", async ({
  page,
}, info) => {
  await page.goto("/sheets/new");
  await waitForEngine(page);
  await chooseFrom(page, "Data", "Form answers…");
  const dialog = page.getByRole("dialog", { name: "Form answers" });
  const picker = dialog.getByRole("combobox", { name: "Choose a form" });
  await expect(picker).toBeVisible();
  await expect(picker).toBeFocused();
  await accessible(page, info, "answers-picker");
  await picker.selectOption(file);
  await expect(dialog).toContainText("3 answers");
  await expect(dialog.locator(".sht-form-summary")).toBeFocused();
  const [review] = await Promise.all([
    page.context().waitForEvent("page"),
    dialog.getByRole("link", { name: /Review answers in Forms/ }).click(),
  ]);
  await expect(review).toHaveURL(`/forms?form=${file}&view=answers`);
  await expect(review.getByRole("button", { name: "Open in Sheets" })).toBeVisible();
  await review.close();
  await page.bringToFront();
  await expect(dialog).toContainText("3 answers");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await book(page)).toHaveLength(1);
  await chooseFrom(page, "Data", "Form answers…");
  await picker.selectOption(file);
  await dialog.getByRole("button", { name: "Add sheet" }).click();
  await expect(dialog).toHaveCount(0);
  await saved(page);
  await page.reload();
  await waitForEngine(page);
  const sheets = await book(page);
  expect(sheets).toHaveLength(2);
  expect(sheets[1]?.link).toEqual({ version: 1, file });
});
