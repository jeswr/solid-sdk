// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { messageSlug } from "@jeswr/pod-connectors/mail";
import { parseMailbox, serialiseToTurtle } from "@jeswr/solid-mail";
import { expect, type Page, test } from "@playwright/test";
import { editSavedPod, savedPod } from "../demo-storage";
import {
  allowMailFaults,
  importSampleMailbox,
  mailFault,
  openThread,
  resetMailDemo,
} from "./helpers";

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

test("Retry checks a legacy reply address and Reply keeps the address shown", async ({ page }) => {
  const pod = await savedPod(page);
  const url = new URL(messageSlug("imported", "<dinner@example.org>"), pod.root).href;
  const response = await pod.fetch(url);
  const mailbox = await parseMailbox(await response.text(), url);
  const message = mailbox.message(`${url}#it`);
  expect(message.replyTo.size).toBe(0);
  const original = message.encoding;
  if (!original) throw new Error("The sample has no original message");
  // Keep the message version stable while it is opened.
  message.setRead(true, new Date());
  expect(
    (
      await pod.fetch(url, {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          "if-match": response.headers.get("etag") as string,
        },
        body: serialiseToTurtle(mailbox),
      })
    ).ok,
  ).toBe(true);
  const raw = await pod.fetch(original);
  expect(
    (
      await pod.fetch(original, {
        method: "PUT",
        headers: {
          "content-type": "message/rfc822",
          "if-match": raw.headers.get("etag") as string,
        },
        body: `Reply-To: desk@example.org\r\n${await raw.text()}`,
      })
    ).ok,
  ).toBe(true);
  await editSavedPod(page, () => pod.snapshot());
  await allowMailFaults(page);
  await page.reload();
  await mailFault(page, "original");
  await openThread(page, "Dinner on Friday?");
  const notice = page.locator(".mail-reply-destination");
  await expect(notice).toContainText("Couldn't check the reply address");
  await mailFault(page, "");
  await notice.getByRole("button", { name: "Retry" }).click();
  await expect(notice).toHaveText("Reply to: desk@example.org");
  await mailFault(page, "original");
  await answer(page, "Reply").click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("desk@example.org");
  await expect(notice).toContainText("desk@example.org");
});

test("Reply and Reply all use the saved reply address when the original file is missing", async ({
  page,
}) => {
  const pod = await savedPod(page);
  const url = new URL(messageSlug("imported", "<dinner@example.org>"), pod.root).href;
  const response = await pod.fetch(url);
  const mailbox = await parseMailbox(await response.text(), url);
  const message = mailbox.message(`${url}#it`);
  expect(message.subjectLine).toBe("Dinner on Friday?");
  message.replyTo.add("mailto:desk@example.org");
  message.cc.add("mailto:noel@example.org");
  const saved = await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": response.headers.get("etag") as string },
    body: serialiseToTurtle(mailbox),
  });
  expect(saved.ok).toBe(true);
  expect((await pod.fetch(message.encoding as string, { method: "DELETE" })).ok).toBe(true);
  await editSavedPod(page, () => pod.snapshot());
  await page.reload();
  await openThread(page, "Dinner on Friday?");
  const conversation = page.url();
  await answer(page, "Reply").click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("desk@example.org");
  await page.goto(conversation);
  await answer(page, "Reply all").click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue(
    "desk@example.org, mira@example.org",
  );
  await expect(page.getByLabel("Cc", { exact: true })).toHaveValue("noel@example.org");
});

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
  const show = page.getByRole("button", { name: "Show quoted text" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await show.click();
  await expect(message).toBeFocused();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    /^\n\nOn .*10.* 2026.*, Lila Vale <lila@example\.net> wrote:\n> I am making mushroom pie on Friday\./,
  );
  await expect(message).toBeFocused();
  const edited = (await message.inputValue()).replace("mushroom pie", "pie");
  await message.fill(`I can come.${edited}`);
  await page.getByRole("button", { name: "Hide quoted text" }).click();
  await expect(message).toHaveValue("I can come.");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await page.reload();
  await expect(message).toHaveValue("I can come.");
  await show.click();
  await expect(message).toHaveValue(`I can come.${edited}`);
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
  const sent = page.locator(".mail-message").last();
  await expect(sent.locator(".mail-message-text")).toHaveText("Seven works. I will bring Noel.");
  await sent.locator(".mail-quotes summary").click();
  await expect(sent.locator(".mail-quotes blockquote")).toContainText(
    "> I am making mushroom pie on Friday.",
  );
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

test("Reply-To is visible before and after choosing Reply", async ({ page }) => {
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "query.eml",
    mimeType: "message/rfc822",
    buffer: Buffer.from(
      [
        "From: Pat <pat@example.org>",
        "To: Robin <robin@example.org>",
        "Reply-To: Pat <desk@example.org>",
        "Subject: A different desk",
        "Message-ID: <desk@example.org>",
        "",
        "Question",
      ].join("\r\n"),
    ),
  });
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await openThread(page, "A different desk");
  await expect(page.locator(".mail-reply-destination")).toHaveText("Reply to: desk@example.org");
  await page.getByRole("button", { name: "More about this message", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show details" }).click();
  await expect(page.getByRole("definition").filter({ hasText: "desk@example.org" })).toBeVisible();
  await answer(page, "Reply").click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("desk@example.org");
  await expect(page.locator(".mail-reply-destination")).toContainText("desk@example.org");
});
