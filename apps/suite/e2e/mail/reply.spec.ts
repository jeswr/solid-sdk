// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
import { expect, type Page, test } from "@playwright/test";
import { importSampleMailbox, openThread, resetMailDemo } from "./helpers";

// Reply and forward from an imported message (sst-usc2).
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
  await importSampleMailbox(page);
});
const answer = (page: Page, action: string) =>
  page
    .getByRole("navigation", { name: "Answer this message", exact: true })
    .last()
    .getByRole("link", { name: action, exact: true });

const invoice = "Bicycle service invoice 2026-031";

test("Reply opens a draft to the sender with the subject prefixed and the original quoted", async ({
  page,
}) => {
  await openThread(page, "Dinner on Friday?");
  await answer(page, "Reply").click();
  await expect(page).toHaveURL(/\/mail\/compose\?reply=[^&]+&mode=reply$/);
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("lila@example.net");
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue("Re: Dinner on Friday?");
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toBeFocused();
  await expect(message).toHaveValue("");
  await page.getByRole("button", { name: "Show quoted text" }).click();
  await expect(message).toBeFocused();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    /^\n\nOn .*10.* 2026.*, Lila Vale <lila@example\.net> wrote:\n> I am making mushroom pie on Friday\./,
  );
});

test("a reply sent from the demo pod joins the original conversation as a message from me", async ({
  page,
}) => {
  await openThread(page, "Dinner on Friday?");
  await answer(page, "Reply").click();
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toHaveValue("");
  await page.getByRole("button", { name: "Show quoted text" }).click();
  await expect(message).toHaveValue(/mushroom pie/);
  await page.getByRole("button", { name: "Hide quoted text" }).click();
  await expect(message).toHaveValue("");
  await message.press("ControlOrMeta+Home");
  await message.pressSequentially("Seven works. I will bring Noel.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/mail\/t\//);
  await expect(page.getByText("Seven works. I will bring Noel.", { exact: false })).toBeVisible();
  const quote = page.locator(".mail-message").last().getByText("Show quoted text", { exact: true });
  await quote.click();
  await expect(page.locator(".mail-message").last().locator("blockquote")).toContainText(
    "I am making mushroom pie",
  );
  await expect(page.locator(".mail-message-person strong")).toHaveText(["Lila Vale", "me"]);
  await page.goto("/mail/sent");
  await expect(page.locator("tr[data-thread]")).toHaveCount(1);
  await expect(page.locator("tr[data-thread]")).toContainText("Dinner on Friday?");
});

test("Forward opens an unaddressed draft that says the original file will come along", async ({
  page,
}) => {
  await openThread(page, invoice);
  await answer(page, "Forward").click();
  await expect(page).toHaveURL(/\/mail\/compose\?reply=[^&]+&mode=forward$/);
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue(`Fwd: ${invoice}`);
  await expect(
    page
      .getByRole("region", { name: "Attachments", exact: true })
      .getByText("The original message's file is attached when you save this draft.", {
        exact: true,
      }),
  ).toBeVisible();
});

test("saving a forward attaches the original file to the draft, and it is still there on reopening", async ({
  page,
}) => {
  await openThread(page, invoice);
  await answer(page, "Forward").click();
  await page.getByLabel("To", { exact: true }).fill("noel@example.org");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  const files = page.getByRole("region", { name: "Attachments", exact: true });
  await expect(files.getByRole("listitem")).toHaveText(/^invoice-2026-031\.pdf · \d/);
  await expect(files.getByText(/is attached when you save this draft/)).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Subject", { exact: true })).toHaveValue(`Fwd: ${invoice}`);
  await expect(files.getByRole("listitem")).toHaveText(/^invoice-2026-031\.pdf · \d/);
  await expect(files.getByRole("button", { name: "Remove invoice-2026-031.pdf" })).toBeVisible();
});
