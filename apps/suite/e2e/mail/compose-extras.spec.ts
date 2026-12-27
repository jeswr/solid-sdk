// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { zipSync } from "fflate";
import { savedPod } from "../demo-storage";
import { importSampleMailbox, resetMailDemo } from "./helpers";

// Takeout ZIP import, recipient suggestions and draft files (lane 9 follow-ups).
const sample = fileURLToPath(new URL("../../public/samples/sample-mailbox.mbox", import.meta.url));
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("imports a Google Takeout ZIP without unzipping it first", async ({ page }) => {
  const mbox = new Uint8Array(await readFile(sample));
  const archive = zipSync({
    "Takeout/archive_browser.html": new TextEncoder().encode("<!doctype html>"),
    "Takeout/Mail/All mail Including Spam and Trash.mbox": mbox,
  });
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "takeout-20260310.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(archive),
  });
  await expect(page.getByText("takeout-20260310.zip")).toBeVisible();
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  await expect(
    page.getByText("18 messages imported · 2 attachments · 0 failed", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(page.locator("tr[data-thread]")).toHaveCount(11);
});

test("suggests people from imported mail as the To address is typed", async ({ page }) => {
  await importSampleMailbox(page);
  await page.goto("/mail/compose");
  const to = page.getByRole("combobox", { name: "To", exact: true });
  await to.fill("lil");
  const suggestions = page.getByRole("listbox");
  await expect(suggestions.getByRole("option")).toHaveCount(1);
  await expect(suggestions.getByRole("option")).toHaveText("Lila Vale lila@example.net");
  await expect(to).toHaveAttribute("aria-expanded", "true");
  await accessible(page);
  await to.press("Enter");
  await expect(to).toHaveValue("lila@example.net, ");
  await expect(to).toHaveAttribute("aria-expanded", "false");
  // A second address: Escape closes the list and keeps what was typed.
  await to.pressSequentially("noe");
  await expect(suggestions.getByRole("option")).toHaveText("Noel Hart noel@example.org");
  await to.press("Escape");
  await expect(to).toHaveAttribute("aria-expanded", "false");
  await expect(to).toHaveValue("lila@example.net, noe");
  // A click picks a suggestion too.
  await to.pressSequentially("l");
  await suggestions.getByRole("option", { name: /Noel Hart/ }).click();
  await expect(to).toHaveValue("lila@example.net, noel@example.org, ");
});

test("attaches a file to a new message, keeps it on reload and removes it", async ({ page }) => {
  await page.goto("/mail/compose");
  await page.getByLabel("To", { exact: true }).fill("bob@example.org");
  await page.getByLabel("Subject", { exact: true }).fill("Seed list");
  await page.getByLabel("Files to attach", { exact: true }).setInputFiles({
    name: "seeds.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("beans, peas, chard"),
  });
  // Files live with a saved draft, so attaching saves the message first.
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  const files = page.getByRole("region", { name: "Attachments", exact: true });
  await expect(files.getByRole("listitem")).toHaveText(/^seeds\.txt · 18 B/);
  await accessible(page);
  await page.reload();
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue("Seed list");
  await expect(files.getByRole("listitem")).toHaveText(/^seeds\.txt · 18 B/);
  await files.getByRole("button", { name: "Remove seeds.txt", exact: true }).click();
  await expect(files.getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue("Seed list");
  await expect(files.getByRole("listitem")).toHaveCount(0);
});

test("a lost reply to Remove leaves the replacement attached in another tab", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (pod === next) return;
        const send = next.fetch;
        let lost = false;
        const intercept: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const response = await send(input, init);
          if (!lost && method === "DELETE" && url.includes("/mail/attachments/") && response.ok) {
            lost = true;
            document.documentElement.dataset.removed = "true";
            await new Promise<void>((resolve) =>
              window.addEventListener("lose-reply", () => resolve(), { once: true }),
            );
            throw new TypeError("Lost reply");
          }
          return response;
        };
        pod = Object.assign(next, { fetch: intercept });
      },
    });
  });
  await page.goto("/mail/compose");
  const attach = async (tab: Page, name: string, contents: string) => {
    await tab.getByLabel("Files to attach", { exact: true }).setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(contents),
    });
    const remove = tab.getByRole("button", { name: `Remove ${name}`, exact: true });
    await expect(remove).toBeEnabled();
    return remove;
  };
  await page.getByLabel("Message", { exact: true }).fill("My plans");
  const remove = await attach(page, "first.txt", "Original");
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await remove.click();
  await expect(page.locator("html")).toHaveAttribute("data-removed", "true");
  const other = await context.newPage();
  try {
    await other.goto(page.url());
    const message = other.getByLabel("Message", { exact: true });
    await expect(message).toHaveValue("My plans");
    const replacement = await attach(other, "next.txt", "Updated");
    await page.evaluate(() => window.dispatchEvent(new Event("lose-reply")));
    await expect(remove).toHaveCount(0);
    await other.reload();
    await expect(message).toHaveValue("My plans");
    await expect(replacement).toBeVisible();
    const pod = await savedPod(other);
    const files = pod.snapshot().resources.filter(([url]) => url.includes("/mail/attachments/"));
    expect(files.map(([, file]) => new TextDecoder().decode(file.body))).toEqual(["Updated"]);
  } finally {
    await other.close();
  }
});

test("writes to someone in Bcc and says so only in the sent copy", async ({ page }) => {
  await page.goto("/mail/compose");
  await page.getByRole("combobox", { name: "To", exact: true }).fill("lila@example.net");
  await expect(page.getByRole("combobox", { name: "Bcc", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Add Bcc", exact: true }).click();
  const bcc = page.getByRole("combobox", { name: "Bcc", exact: true });
  await expect(bcc).toBeFocused();
  await bcc.fill("noel@example.org");
  await page.getByLabel("Subject", { exact: true }).fill("A surprise");
  await accessible(page);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/draft=/);
  await page.reload();
  await expect(bcc).toHaveValue("noel@example.org");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/mail\/sent/);
  await page.getByRole("link", { name: /A surprise/ }).click();
  await page.getByRole("button", { name: "More about this message", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show details" }).click();
  await expect(page.getByRole("definition").filter({ hasText: "noel@example.org" })).toBeVisible();
});
