// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { expect, test } from "@playwright/test";
import { signInDemo } from "./fixtures";

test("a text file can be edited, saved conditionally and reopened after reload", async ({
  page,
}) => {
  await signInDemo(page);
  const name = `editable-${crypto.randomUUID()}.txt`;
  const edited = "Saved from Drive's text editor.\nA second line.";
  await page.getByTestId("drive-upload-input").setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("Original text"),
  });
  const row = page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  await expect(row).toBeVisible();
  await row.focus();
  await page.keyboard.press("Enter");
  const preview = page.getByRole("dialog", { name, exact: true });
  await preview.getByRole("button", { name: "Edit", exact: true }).click();
  const textarea = preview.getByRole("textbox", { name: `Edit ${name}`, exact: true });
  await expect(textarea).toBeFocused();
  await textarea.fill(edited);
  await preview.getByRole("button", { name: "Save", exact: true }).click();
  await expect(preview.locator(".drv-preview-text")).toHaveText(edited);
  await expect(preview.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
  await page.reload();
  await expect(row).toBeVisible();
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(preview.locator(".drv-preview-text")).toHaveText(edited);
});

test("saving from the text editor keeps the replaced content in Version history (sst-0435)", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) < 1024, "Details is a side pane on desktop");
  await signInDemo(page);
  const name = `versioned-${crypto.randomUUID()}.txt`;
  await page.getByTestId("drive-upload-input").setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("First draft"),
  });
  const row = page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  await expect(row).toBeVisible();
  await row.focus();
  await page.keyboard.press("Enter");
  const preview = page.getByRole("dialog", { name, exact: true });
  await preview.getByRole("button", { name: "Edit", exact: true }).click();
  await preview.getByRole("textbox", { name: `Edit ${name}`, exact: true }).fill("Second draft");
  await preview.getByRole("button", { name: "Save", exact: true }).click();
  await expect(preview.locator(".drv-preview-text")).toHaveText("Second draft");
  // Start from a clean selection, as the upload-replace scenario does.
  await page.reload();
  await expect(row).toBeVisible();
  // The row's centre can be its star button with a long name: select by the Modified cell.
  await row.locator(".drv-col-modified").click();
  await page.getByRole("button", { name: "Show details", exact: true }).click();
  const details = page.locator(".drv-details");
  await details.getByRole("button", { name: "Version history", exact: true }).click();
  const versions = details.getByRole("list", { name: `Versions of ${name}`, exact: true });
  // "Current version" plus "First draft", which the save replaced.
  await expect(versions.getByRole("button")).toHaveCount(2);
});
