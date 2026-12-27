// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { openArrayBuffer } from "mammoth/lib/zipfile.js";
import { seedDemoSession } from "./demo-session";

async function audit(page: Page) {
  // A new document gets its own address once it is saved, and its title a moment later.
  await expect(page).toHaveTitle(/\S/);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? "")),
  ).toEqual([]);
}
async function downloadMenu(page: Page) {
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  const trigger = page.getByRole("menuitem", { name: "Download", exact: true });
  // Keyboard opens the submenu reliably on touch and desktop project sizes.
  await trigger.focus();
  await trigger.press("ArrowRight");
}
async function upload(
  page: Page,
  file: string | { name: string; mimeType: string; buffer: Buffer },
) {
  await page.goto("/docs");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import document", exact: true });
  await expect(dialog).toBeVisible();
  await audit(page);
  await dialog.getByLabel("Document file", { exact: true }).setInputFiles(file);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
}
async function readDownload(page: Page, label: string) {
  await downloadMenu(page);
  const waiting = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: label, exact: true }).click();
  const download = await waiting;
  const stream = await download.createReadStream();
  if (!stream) throw new Error("Download stream unavailable");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return { name: download.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

// App routes sit behind the shell session guard; start signed in to the demo account.
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

test("DOCX import keeps headings, lists, tables, an image and its footnote", async ({ page }) => {
  await upload(page, fileURLToPath(new URL("./fixtures/docs-import.docx", import.meta.url)));
  const skipped = page.getByRole("dialog", { name: "Document imported", exact: true });
  await expect(skipped).toBeVisible();
  await expect(skipped).toContainText("Some formatting may differ from the original");
  await expect(skipped).not.toContainText("Footnotes");
  await audit(page);
  await skipped.getByRole("button", { name: "Open document", exact: true }).click();
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await expect(body.locator("h1")).toHaveText("Plan");
  await expect(body.locator("ul")).toContainText("Prepare launch");
  await expect(body.locator("table")).toContainText("Alice");
  await expect(body.getByRole("img", { name: "Fixture image", exact: true })).toBeVisible();
  await expect(body).toContainText("Source");
  const sign = body.locator('[role="doc-noteref"]');
  await expect(sign).toHaveAttribute("data-number", "1");
  await expect(sign).toHaveAccessibleName(/Footnote 1: This footnote must be reported/);
  const note = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  await expect(note).toHaveText("This footnote must be reported and omitted.");
  await sign.click();
  await expect(note).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(body).toBeFocused();
  await audit(page);
});

test("returns to the chosen reference of a shared Markdown note and keeps its link", async ({
  page,
  baseURL,
}) => {
  const link = new URL("/conditions", baseURL).href;
  await upload(page, {
    name: "Guide.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(`First[^a].\n\nSecond[^a].\n\n[^a]: See [terms][link].\n\n[link]: ${link}`),
  });
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  const note = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  const signs = body.locator('[role="doc-noteref"]');
  await expect(signs).toHaveCount(2);
  await expect(note).toHaveText("See terms.");
  await expect(note.locator("a")).toHaveAttribute("href", link);

  await body.press("Control+End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+Alt+Shift+f");
  await expect(note).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(body).toBeFocused();
  await page.keyboard.insertText(" again");
  await expect(body.locator("p").nth(1)).toHaveText("Second∗ again.");

  await body.press("Control+Home");
  await signs.last().click();
  await page.getByRole("button", { name: "Footnote 1: back to the text" }).click();
  await expect(body).toBeFocused();
  await page.keyboard.insertText(" here");
  await expect(body.locator("p").nth(1)).toHaveText("Second∗ here again.");
  await expect(body.locator("p").first()).toHaveText("First∗.");
  const { bytes } = await readDownload(page, "Markdown (.md)");
  expect(bytes.toString("utf8")).toContain(`[terms](${link})`);
});

test("keeps a footnote picture linked and its number shared through Word", async ({
  page,
  baseURL,
}, info) => {
  test.slow();
  const picture = new URL("/route-map.png", baseURL).href;
  let requests = 0;
  await page.route(picture, (route) => {
    requests++;
    return route.abort();
  });
  await upload(page, {
    name: "Journey.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      `First[^a]: here. Again[^a]: there. Later[^b].\n\n[^a]: ![Route map](${picture})\n\n[^b]: Timetable`,
    ),
  });
  const summary = page.getByRole("dialog", { name: "Document imported", exact: true });
  await expect(summary.getByRole("list", { name: "Imported in another form" })).toHaveText(
    "Footnote pictures kept as links (1)",
  );
  await audit(page);
  await page.screenshot({ path: `e2e/screenshots/docs-note-import-${info.project.name}.png` });

  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  const signs = body.locator('[role="doc-noteref"]');
  const first = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  async function openAndCheckNotes() {
    await expect(summary).toBeVisible();
    await summary.getByRole("button", { name: "Open document", exact: true }).click();
    await expect(body).toContainText(": here");
    await expect(body).toContainText(": there");
    await expect(signs).toHaveCount(3);
    for (const [i, number] of ["1", "1", "2"].entries())
      await expect(signs.nth(i)).toHaveAttribute("data-number", number);
    await expect(first).toHaveText("Route map");
    await expect(first.locator("a")).toHaveAttribute("href", picture);
    await expect(page.getByRole("textbox", { name: "Footnote 2", exact: true })).toHaveText(
      "Timetable",
    );
  }
  await openAndCheckNotes();
  const result = await readDownload(page, "Microsoft Word (.docx)");
  await upload(page, {
    name: result.name,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: result.bytes,
  });
  await openAndCheckNotes();
  await signs.nth(1).click();
  await expect(first).toBeFocused();
  await first.press("Control+End");
  await page.keyboard.insertText(" updated");
  for (const i of [0, 1])
    await expect(signs.nth(i)).toHaveAccessibleName("Footnote 1: Route map updated");
  expect(requests).toBe(0);
  await page.screenshot({ path: `e2e/screenshots/docs-note-edit-${info.project.name}.png` });
});

test("DOCX download contains the editor's heading, numbering, task, table and image relationship", async ({
  page,
}) => {
  await upload(page, fileURLToPath(new URL("./fixtures/docs-import.docx", import.meta.url)));
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Open document", exact: true })
    .click();
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.click();
  await body.press("Control+End");
  await body.press("Enter");
  const checklist = page
    .getByRole("toolbar", { name: "Formatting", exact: true })
    .getByRole("button", { name: "Checklist", exact: true });
  if (await checklist.isVisible()) await checklist.click();
  else {
    await page.getByRole("button", { name: "More formatting", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Checklist/ }).click();
  }
  await body.pressSequentially("Ready to export");
  await body.getByRole("checkbox", { name: "Ready to export", exact: true }).check();
  const result = await readDownload(page, "Microsoft Word (.docx)");
  expect(result.name).toBe("docs-import.docx");
  const zip = await openArrayBuffer(Uint8Array.from(result.bytes).buffer);
  const xml = await zip.read("word/document.xml", "utf-8");
  for (const value of ["<w:tbl>", 'w:val="Heading1"', "<w:numPr>", "☑", "r:embed="])
    expect(xml).toContain(value);
  expect(await zip.read("word/_rels/document.xml.rels", "utf-8")).toContain("relationships/image");
  await audit(page);
});

test("Markdown round trips structure and front matter and exports unsynced local edits offline", async ({
  page,
  context,
}) => {
  await upload(page, {
    name: "plan.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      '---\ntitle: "Launch plan"\n---\n# Plan\n\n- [x] Ready\n\n| Owner | Task |\n| --- | --- |\n| Alice | Review |\n\n**Bold** and ==highlighted==\n',
    ),
  });
  await expect(page.getByRole("textbox", { name: "Document title", exact: true })).toHaveValue(
    "Launch plan",
  );
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await expect(body.locator("h1")).toHaveText("Plan");
  await body.click();
  await body.press("Control+End");
  await body.press("Enter");
  await context.setOffline(true);
  await body.pressSequentially("Local unsynced words");
  const snapshot = await body.innerHTML();
  const result = await readDownload(page, "Markdown (.md)");
  const md = result.bytes.toString("utf-8");
  expect(md).toContain("# Plan");
  expect(md).toContain("- [x] Ready");
  expect(md).toContain("Local unsynced words");
  await context.setOffline(false);
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import to replace…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import to replace document", exact: true });
  await audit(page);
  await dialog
    .getByLabel("Document file", { exact: true })
    .setInputFiles({ name: result.name, mimeType: "text/markdown", buffer: result.bytes });
  await dialog.getByRole("button", { name: "Replace contents", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(body).toHaveJSProperty("innerHTML", snapshot);
  await audit(page);
});

test("PDF document (.pdf) offers help and the print stylesheet hides the shell", async ({
  page,
}) => {
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Print this document");
  await downloadMenu(page);
  await expect(
    page.getByRole("menuitem", { name: "PDF document (.pdf)", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Opens the print window. Choose Save as PDF there.", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ media: "print" });
  for (const selector of [
    ".suite-rail",
    ".suite-sidebar-slot",
    ".suite-topbar",
    ".suite-tabbar-slot",
    ".docs-toolbar",
  ])
    await expect(page.locator(selector).first()).toBeHidden();
  const article = page.getByRole("article", { name: "Document page", exact: true });
  await expect(article).toHaveCSS("max-width", "none");
  const widths = await article.evaluate((element) => ({
    page: element.getBoundingClientRect().width,
    parent: element.parentElement?.getBoundingClientRect().width,
  }));
  expect(widths.page).toBeCloseTo(widths.parent ?? 0, 0);
  await page.emulateMedia({ media: "screen" });
  await expect(page).toHaveURL(/\/docs\/d\//);
  await audit(page);
});

test("Georgia 14pt red text persists across reload and downloads as native Word formatting", async ({
  page,
}, info) => {
  await page.goto("/docs/new");
  const title = page.getByRole("textbox", { name: "Document title", exact: true });
  await title.fill("Styled document");
  await title.press("Enter");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Portable styled words");
  await body.press("Control+a");
  const font = page.getByRole("combobox", { name: "Font family", exact: true });
  if (await font.isVisible()) {
    await font.click();
    await page.getByRole("option", { name: "Georgia", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "More formatting", exact: true }).click();
    const family = page.getByRole("menuitem", { name: "Font family", exact: true });
    await family.focus();
    await family.press("ArrowRight");
    await page.getByRole("menuitem", { name: "Georgia", exact: true }).click();
  }
  const size = page.getByRole("spinbutton", { name: "Font size in points", exact: true });
  if (await size.isVisible()) {
    await size.fill("14");
    await size.press("Enter");
  } else {
    await page.getByRole("button", { name: "More formatting", exact: true }).click();
    const sizes = page.getByRole("menuitem", { name: "Font size", exact: true });
    await sizes.focus();
    await sizes.press("ArrowRight");
    await page.getByRole("menuitem", { name: "14 pt", exact: true }).click();
  }
  const colour = page.getByRole("button", { name: "Text colour", exact: true });
  if (await colour.isVisible()) await colour.click();
  else {
    await page.getByRole("button", { name: "More formatting", exact: true }).click();
    await page.getByRole("menuitem", { name: "Text colour", exact: true }).click();
  }
  await page.getByRole("gridcell", { name: "Red", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved to your pod" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.reload();
  const run = body.locator("span").filter({ hasText: "Portable styled words" }).first();
  await expect(run).toHaveCSS("font-family", "Georgia, serif");
  await expect(run).toHaveCSS("font-size", "18.6667px");
  // On a dark page the same red is shown lighter; the file below must still hold the one chosen.
  if (info.project.use.colorScheme !== "dark")
    await expect(run).toHaveCSS("color", `rgb${"("}192, 0, 0)`);
  const result = await readDownload(page, "Microsoft Word (.docx)");
  const zip = await openArrayBuffer(Uint8Array.from(result.bytes).buffer);
  const xml = await zip.read("word/document.xml", "utf-8");
  for (const property of ['w:ascii="Georgia"', 'w:sz w:val="28"', 'w:color w:val="C00000"'])
    expect(xml).toContain(property);
  const html = await readDownload(page, "Web page (.html)");
  expect(html.bytes.toString("utf-8")).toContain("font-family: Georgia, serif");
  await audit(page);
});
