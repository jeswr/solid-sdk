// AUTHORED-BY Claude Opus 5.6
import { writeFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { openArrayBuffer } from "mammoth/lib/zipfile.js";
import { seriousViolations } from "../axe-results";
import { seedDemoSession } from "../demo-session";
import { choose } from "./controls";
import { pdfPages } from "./pdf-text";

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page);
});
const bodyOf = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const file = async (page: Page, item: string) => {
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
const setup = (page: Page) => page.getByRole("dialog", { name: "Page setup", exact: true });

test("prints page numbers, a header and a footer, and takes them to Word and back", async ({
  page,
}, info) => {
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await body.click();
  await page.keyboard.type("First page");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.type("Second page");
  await expect(page).toHaveURL(/\/docs\/d\//);
  // Nothing is added to the paper of a document nobody has set up.
  expect(pdfPages(await page.pdf({ preferCSSPageSize: true }))).toEqual([
    "First page",
    "Second page",
  ]);
  await file(page, "Page setup…");
  const dialog = setup(page);
  await dialog.getByLabel("Header", { exact: true }).fill('Walks & "talks"');
  await dialog.getByLabel("Footer", { exact: true }).fill("Harbour club");
  await choose(
    page,
    dialog.getByRole("combobox", { name: "Page numbers", exact: true }),
    "Bottom right",
  );
  await dialog.getByRole("checkbox", { name: "Show how many pages there are" }).check();
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  await page.screenshot({ path: `e2e/screenshots/docs-page-setup-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "File", exact: true })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible({
    timeout: 15_000,
  });
  // Another visit to the same document prints the same, whatever the browser adds of its own.
  await page.reload();
  await expect(body).toContainText("Second page");
  for (const displayHeaderFooter of [false, true]) {
    const pdf = await page.pdf({ preferCSSPageSize: true, displayHeaderFooter });
    if (!displayHeaderFooter)
      await writeFile(`e2e/screenshots/docs-page-setup-${info.project.name}.pdf`, pdf);
    const pages = pdfPages(pdf);
    expect(pages).toHaveLength(2);
    for (const [index, words] of pages.entries())
      for (const part of ['Walks & "talks"', "Harbour club", `${index + 1} of 2`])
        expect(words).toContain(part);
  }
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  const download = page.getByRole("menuitem", { name: "Download", exact: true });
  await download.focus();
  await download.press("ArrowRight");
  const waiting = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Microsoft Word (.docx)", exact: true }).click();
  const stream = await (await waiting).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const word = Buffer.concat(chunks);
  const zip = await openArrayBuffer(Uint8Array.from(word).buffer);
  expect(await zip.read("word/footer1.xml", "utf-8")).toContain("NUMPAGES");
  await page.goto("/docs");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const importing = page.getByRole("dialog", { name: "Import document", exact: true });
  await importing.getByLabel("Document file", { exact: true }).setInputFiles({
    name: "walks.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: word,
  });
  await importing.getByRole("button", { name: "Import", exact: true }).click();
  const imported = page.getByRole("dialog", { name: "Document imported", exact: true });
  await expect(imported.or(body)).toBeVisible();
  if (await imported.isVisible()) {
    await expect(imported).not.toContainText("Headers and footers");
    await imported.getByRole("button", { name: "Open document", exact: true }).click();
  }
  await expect(body).toContainText("Second page");
  await file(page, "Page setup…");
  await expect(dialog.getByLabel("Header", { exact: true })).toHaveValue('Walks & "talks"');
  await expect(dialog.getByLabel("Footer", { exact: true })).toHaveValue("Harbour club");
  await expect(dialog.getByRole("combobox", { name: "Page numbers", exact: true })).toHaveText(
    "Bottom right",
  );
  await expect(
    dialog.getByRole("checkbox", { name: "Show how many pages there are" }),
  ).toBeChecked();
  // Leaving without saving changes nothing.
  await dialog.getByLabel("Footer", { exact: true }).fill("Something else");
  await page.keyboard.press("Escape");
  await file(page, "Page setup…");
  await expect(dialog.getByLabel("Footer", { exact: true })).toHaveValue("Harbour club");
});
