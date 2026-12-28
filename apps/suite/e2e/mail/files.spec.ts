// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { importSampleMailbox, openThread, resetMailDemo } from "./helpers";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const base64 = (text: string) => Buffer.from(text).toString("base64");
const part = (name: string, type: string, body: string) => [
  "--files",
  `Content-Type: ${type}; name="${name}"`,
  `Content-Disposition: attachment; filename="${name}"`,
  "Content-Transfer-Encoding: base64",
  "",
  body,
];
/** One message with a picture and two text files, open. */
async function openMessageWithFiles(page: Page) {
  const original = Buffer.from(
    [
      "Message-ID: <files@example.org>",
      "From: Noel Hart <noel@example.org>",
      "To: Mira Vale <mira@example.org>",
      "Date: Tue, 10 Mar 2026 09:00:00 +0000",
      "Subject: Three files",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="files"',
      "",
      "--files",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "All three are attached.",
      ...part("river.png", "image/png", PNG),
      ...part("notes.txt", "text/plain", base64("Notes")),
      ...part("plan.txt", "text/plain", base64("Plan")),
      "--files--",
      "",
    ].join("\r\n"),
  );
  const separator = Buffer.from("From x@example.org Tue Mar 10 09:00:00 2026\r\n");
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "mail.mbox",
    mimeType: "application/mbox",
    buffer: Buffer.concat([separator, original]),
  });
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await openThread(page, "Three files");
  return original;
}

test("a reply keeps its words and quote when files are dropped and pasted", async ({ page }) => {
  await importSampleMailbox(page);
  await openThread(page, "Dinner on Friday?");
  await page.getByRole("link", { name: "Reply", exact: true }).click();
  const message = page.getByLabel("Message", { exact: true });
  const files = page.getByRole("region", { name: "Attachments", exact: true });
  const words = "Here are the plans and a picture.";
  await message.fill(words);
  const drop = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["Meet at seven"], "plans.txt", { type: "text/plain" }));
    return transfer;
  });
  await message.dispatchEvent("dragover", { dataTransfer: drop });
  await expect(files.getByText("Drop files to attach them")).toBeVisible();
  await message.dispatchEvent("drop", { dataTransfer: drop });
  await drop.dispose();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await expect(files.getByRole("button", { name: "Remove plans.txt" })).toBeVisible();
  await expect(message).toBeEditable();
  await message.evaluate((box, data) => {
    const clipboardData = new DataTransfer();
    const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    clipboardData.items.add(new File([bytes], "river.png", { type: "image/png" }));
    box.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  }, PNG);
  await expect(files.getByRole("button", { name: "Remove river.png" })).toBeVisible();
  await expect(message).toBeEditable();
  await page.reload();
  await expect(message).toHaveValue(words);
  await expect(files.getByRole("listitem")).toHaveCount(2);
  for (const name of ["plans.txt", "river.png"])
    await expect(files.getByRole("button", { name: `Remove ${name}` })).toBeVisible();
  await page.getByRole("button", { name: "Show quoted text" }).click();
  await expect(message).toHaveValue(
    /^Here are the plans and a picture\.\n\nOn [^\n]+ wrote:\n> I am making mushroom pie/,
  );
});

test("a message's files are saved or downloaded together, and its picture shows itself", async ({
  page,
}) => {
  await openMessageWithFiles(page);
  const files = page.getByRole("region", { name: "Attachments", exact: true });
  const picture = files.getByRole("button", { name: /river\.png/ }).locator("img");
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);

  const download = page.waitForEvent("download");
  await files.getByRole("button", { name: "Download all", exact: true }).click();
  const archive = await download;
  expect(archive.suggestedFilename()).toBe("Three files.zip");
  const held = unzipSync(new Uint8Array(await readFile(await archive.path())));
  expect(Object.keys(held)).toEqual(["river.png", "notes.txt", "plan.txt"]);
  expect(Buffer.from(held["notes.txt"] as Uint8Array).toString()).toBe("Notes");

  await files.getByRole("button", { name: "Save all to Drive", exact: true }).click();
  await expect(page.getByText("3 files saved", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open in Drive", exact: true }).click();
  await expect(page).toHaveURL(/\/drive\/f\//);
  for (const name of ["river.png", "notes.txt", "plan.txt"])
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
});

test("a message downloads as it arrived", async ({ page }) => {
  const original = await openMessageWithFiles(page);
  await page.getByRole("button", { name: "More about this message", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download message", exact: true }).click();
  const message = await download;
  expect(message.suggestedFilename()).toMatch(/\.eml$/);
  expect(await readFile(await message.path())).toEqual(original);
});

test("printing leaves a private reply and its Bcc off the page", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "");
  });
  await importSampleMailbox(page);
  await openThread(page, "Dinner on Friday?");
  const conversation = page.url();
  await page.getByRole("link", { name: "Reply", exact: true }).click();
  await page.getByRole("button", { name: "Add Bcc", exact: true }).click();
  await page.getByLabel("Bcc", { exact: true }).fill("private@example.org");
  await page.getByLabel("Message", { exact: true }).fill("Keep this part private");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await page.goto(conversation);
  const draft = page.locator(".mail-message[data-draft]");
  await expect(draft).toContainText("Keep this part private");
  await expect(draft).toContainText("private@example.org");
  await page.emulateMedia({ media: "print" });
  await expect(draft).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await draft.locator(".mail-message-header").click();
  await expect(draft.locator(".mail-message-content")).toHaveCount(0);
  const first = page.locator(".mail-message").first().locator(".mail-message-header");
  if ((await first.getAttribute("aria-expanded")) === "false") await first.click();
  await page.getByRole("button", { name: "More about this message", exact: true }).click();
  await page.getByRole("menuitem", { name: "Print conversation", exact: true }).click();
  await expect(page.locator("html[data-printed]")).toBeAttached();
  await expect(page.locator(".mail-thread")).toContainText("I am making mushroom pie on Friday");
  await expect(page.locator(".mail-thread")).not.toContainText(
    /Keep this part private|private@example.org/,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(draft.locator(".mail-message-header")).toHaveAttribute("aria-expanded", "false");
});

test("a conversation prints as its messages, without the app around them", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "");
  });
  await importSampleMailbox(page);
  await openThread(page, "A bright afternoon by the river");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  const onScreen = await page.locator(".mail-message-content").count();
  const screenColour = await page
    .locator(".suite-shell")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole("button", { name: "More about this message", exact: true }).last().click();
  await page.getByRole("menuitem", { name: "Print conversation", exact: true }).click();
  await expect(page.locator("html[data-printed]")).toBeAttached();
  const messages = page.locator(".mail-message");
  await expect(page.locator(".mail-message-content")).toHaveCount(await messages.count());

  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  // The browser's own black on white, whatever the screen shows.
  const paper = await page.evaluate(() => {
    const sheet = document.body.appendChild(document.createElement("div"));
    sheet.style.cssText = "color-scheme: light; background: Canvas; color: CanvasText";
    const { backgroundColor, color } = getComputedStyle(sheet);
    sheet.style.color = "color-mix(in srgb, CanvasText 73%, Canvas)";
    const muted = getComputedStyle(sheet).color;
    sheet.remove();
    return { background: backgroundColor, ink: color, muted };
  });
  expect(paper.background).not.toBe(screenColour);
  await expect(page.locator(".suite-shell")).toHaveCSS("background-color", paper.background);
  await expect(page.locator(".mail-thread")).toHaveCSS("color", paper.ink);
  await expect(messages.first().locator("time")).toHaveCSS("color", paper.muted);
  await expect(
    page.getByRole("heading", { name: "A bright afternoon by the river", exact: true }),
  ).toBeVisible();
  await expect(messages.first().locator("time")).toBeVisible();
  await expect(messages.first().getByText("riverside.png", { exact: true })).toBeVisible();
  for (const gone of [
    page.locator(".mail-list-panel"),
    page.locator(".mail-actions").first(),
    page.locator(".mail-reply-actions").first(),
    page.locator(".suite-topbar"),
    page.locator(".suite-tabbar-slot"),
    page.locator(".mail-compose-button"),
  ])
    await expect(gone).toBeHidden();
  await page.emulateMedia({ media: "screen", colorScheme: "dark" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".mail-message-content")).toHaveCount(onScreen);
  await expect(page.locator(".suite-shell")).toHaveCSS("background-color", screenColour);
});
