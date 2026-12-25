// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { resetMailDemo } from "./helpers";

const sample = fileURLToPath(new URL("../../public/samples/sample-mailbox.mbox", import.meta.url));
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
async function capture(page: Page, info: TestInfo, view: string) {
  await page.evaluate(() => document.fonts.ready);
  const directory = fileURLToPath(
    new URL("../../../../artifacts/playwright/mail/", import.meta.url),
  );
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${info.project.name}-${view}.png`, fullPage: true });
}
// No script runs in a formatted message, so the check would wait for it for ever.
async function accessible(page: Page) {
  await expect(page).toHaveTitle(/^(.+ · )?Mail · Solid Suite$/);
  expect((await new AxeBuilder({ page }).exclude("iframe.mail-html").analyze()).violations).toEqual(
    [],
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
/** The drawer autofocuses its Close button, whose tooltip takes the first Escape. */
async function closeWithEscape(page: Page, drawer: Locator) {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden({ timeout: 500 });
  }).toPass({ timeout: 5_000 });
}
async function nav(page: Page, folder: string) {
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Mail navigation", exact: true })
      .getByRole("link", { name: new RegExp(`^${folder}(?: \\d+ unread)?$`) })
      .click();
    await expect(page.getByRole("dialog", { name: "Mail navigation", exact: true })).toBeHidden();
  } else
    await page
      .getByRole("navigation", { name: "Mail", exact: true })
      .getByRole("link", { name: new RegExp(`^${folder}(?: \\d+ unread)?$`) })
      .click();
  await expect(page.getByRole("heading", { name: folder, exact: true, level: 1 })).toBeVisible();
}
test("imports, reads with the keyboard, stars, archives and searches a mailbox", async ({
  page,
}, info) => {
  await page.goto("/mail/import");
  await expect(page.getByRole("heading", { name: "Import mail", exact: true })).toBeVisible();
  await accessible(page);
  await capture(page, info, "import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(sample);
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  await expect(
    page.getByText("18 messages imported · 2 attachments · 0 failed", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  const rows = page.locator("tr[data-thread]");
  await expect(rows).toHaveCount(11);
  await accessible(page);
  await capture(page, info, "inbox");
  await expect(rows.first()).toContainText("Noel Hart");
  await expect(rows.first().locator(".mail-row-copy")).toContainText(
    "Re: Saturday at the garden — The east gate",
  );
  // Both ellipsis lines and the date fit inside each row at every project width.
  expect(
    await rows.evaluateAll((elements) =>
      elements.every((row) => {
        const meta = row.querySelector(".mail-row-meta");
        const content = row.querySelector(".mail-row-content");
        const date = meta?.querySelector("time");
        const people = row.querySelector(".mail-row-people");
        const copy = row.querySelector(".mail-row-copy");
        if (!meta || !content || !date || !people || !copy) return false;
        return (
          date.scrollWidth <= meta.clientWidth &&
          meta.getBoundingClientRect().right < row.getBoundingClientRect().right &&
          content.getBoundingClientRect().right <= meta.getBoundingClientRect().left &&
          [people, copy].every((line) => getComputedStyle(line).textOverflow === "ellipsis")
        );
      }),
    ),
  ).toBe(true);
  // Inactive descendants cannot bypass the roving row focus.
  await rows.first().locator('input[type="checkbox"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.first().locator("a")).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toBeFocused();
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Compose", exact: true }).filter({ visible: true }),
  ).toHaveAttribute("href", "/mail/compose");
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await closeWithEscape(page, page.getByRole("dialog", { name: "Mail navigation", exact: true }));
  // The sender, the date and the gap between them open the conversation, not only its subject.
  for (const part of [".mail-row-people", "time"]) {
    const list = page.url();
    // The whole row is one link, which lies over them on a phone.
    await rows.first().locator(part).click({ force: true });
    await expect(
      page.getByRole("heading", { name: "Saturday at the garden", exact: true }),
    ).toBeVisible();
    await page.goto(list);
    await expect(rows).toHaveCount(11);
  }
  const iri = await rows.first().getAttribute("data-thread");
  await rows.first().focus();
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Saturday at the garden", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Saturday at the garden", exact: true }),
  ).toHaveJSProperty("tagName", (page.viewportSize()?.width ?? 1280) < 1024 ? "H1" : "H2");
  await page.getByRole("button", { name: "Star thread", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unstar thread", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");
  // A desktop selection URL remains visible when loaded on narrow layouts too.
  if (!iri) throw new Error("The imported thread has no resource identifier");
  await page.goto(`/mail/inbox?t=${encodeRef(iri)}`);
  await expect(
    page.getByRole("heading", {
      name: "Saturday at the garden",
      exact: true,
      level: 2,
    }),
  ).toBeVisible();
  await accessible(page);
  // Also verify the full thread deep link on the wide layout.
  if (!iri) throw new Error("The imported thread has no resource identifier");
  await page.goto(`/mail/t/${encodeRef(iri)}`);
  await expect(
    page.getByRole("heading", { name: "Saturday at the garden", exact: true }),
  ).toBeVisible();
  await accessible(page);
  expect(
    await page.locator(".mail-message-header time").evaluateAll(
      (dates) =>
        dates.length > 0 &&
        dates.every((date) => {
          const text = document.createRange();
          text.selectNodeContents(date);
          // On a phone the day stands over the time.
          return text.getClientRects().length <= (innerWidth < 640 ? 2 : 1);
        }),
    ),
  ).toBe(true);
  const sender = page.locator(".mail-message-person").last();
  await expect(sender.locator("strong")).toHaveText("Noel Hart");
  await expect(sender.locator(".mail-sender-address")).toHaveText("<noel@example.org>");
  await capture(page, info, "thread");
  await expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");
  await nav(page, "Starred");
  await expect(
    page.locator("tr[data-thread]").filter({ hasText: "Re: Saturday at the garden" }),
  ).toBeVisible();
  const starred = page.locator("tr[data-thread]").filter({ hasText: "Re: Saturday at the garden" });
  await starred.focus();
  await page.keyboard.press("e");
  await nav(page, "Archive");
  await expect(
    page.locator("tr[data-thread]").filter({ hasText: "Re: Saturday at the garden" }),
  ).toBeVisible();
  // Phones keep the search field behind a button in the header.
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await page.getByRole("button", { name: "Search mail", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Search mail", exact: true })
    .fill('subject:"Re: Saturday at the garden"');
  await page.getByRole("combobox", { name: "Search mail", exact: true }).press("Enter");
  await expect(page.locator("tr[data-thread]")).toHaveCount(1);
  await expect(page.locator("tr[data-thread]")).toContainText("Re: Saturday at the garden");
  // Leaves the header's search button, whose tooltip stays open while it has focus.
  await page.locator("tr[data-thread]").focus();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await accessible(page);
  await capture(page, info, "search");
  // Whole messages are searched, and the filters narrow what is found.
  await page.goto("/mail/search?q=garden");
  const found = page.locator("tr[data-thread]");
  await expect(found.first()).toBeVisible();
  const before = await found.count();
  const unread = page.getByRole("button", { name: "Unread", exact: true });
  await unread.click();
  await expect(unread).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/is%3Aunread/);
  await page.getByRole("button", { name: "Dates", exact: true }).click();
  await page.getByLabel("Until", { exact: true }).fill("2001-01-01");
  await page.getByLabel("Until", { exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "No results for ‘garden’" })).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(found).toHaveCount(before);
});
test("imports saved messages, files what the person wrote in Sent and knows mail it has", async ({
  page,
}) => {
  const saved = (id: string, from: string, to: string) => ({
    name: `${id}.eml`,
    mimeType: "message/rfc822",
    buffer: Buffer.from(
      `Message-ID: <${id}@example.org>\r\nFrom: ${from}\r\nTo: ${to}\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\nSubject: ${id}\r\nReply-To: desk@example.org\r\n\r\nHello\r\n`,
    ),
  });
  const files = [
    saved("Question", "Nora <nora@example.org>", "alice@example.org"),
    saved("Answer", "Alice <alice@example.org>", "nora@example.org"),
  ];
  const run = async () => {
    await page.goto("/mail/import");
    await page.getByLabel("Mailbox file", { exact: true }).setInputFiles(files);
    await expect(page.getByText("Question.eml, Answer.eml")).toBeVisible();
    await page.getByLabel("Your email address (optional)").fill("alice@example.org");
    await accessible(page);
    await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Import complete", exact: true })).toBeVisible();
  };
  await run();
  await expect(page.getByText("2 messages imported · 0 attachments · 0 failed")).toBeVisible();
  await run();
  await expect(
    page.getByText("0 messages imported · 0 attachments · 2 already here · 0 failed"),
  ).toBeVisible();
  await page.goto("/mail/sent");
  await expect(page.locator("tr[data-thread]")).toHaveCount(1);
  await expect(page.locator("tr[data-thread]")).toContainText("Answer");
  await page.goto("/mail/inbox");
  await expect(page.locator("tr[data-thread]")).toHaveCount(1);
  // The answer goes where the message asks for it.
  await page
    .getByRole("link", { name: /Question/ })
    .first()
    .click();
  await page
    .getByRole("navigation", { name: "Answer this message", exact: true })
    .last()
    .getByRole("link", { name: "Reply", exact: true })
    .click();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue(/desk@example\.org/);
});
test("shows import file guidance and empty searches without losing navigation", async ({
  page,
}, info) => {
  await page.goto("/mail/inbox");
  await expect(page.getByRole("heading", { name: "No mail yet", level: 2 })).toBeVisible();
  await accessible(page);
  await capture(page, info, "empty");
  await page.goto("/mail/import");
  await page
    .getByLabel("Mailbox file", { exact: true })
    .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("notes") });
  await expect(
    page.getByRole("form", { name: "Mailbox import", exact: true }).getByRole("alert"),
  ).toContainText("Choose an .mbox, .mbx, .eml or Takeout .zip file.");
  // Anything typed is searched for; what is no filter is read as words.
  await page.goto("/mail/search?q=unknown%3Aoperator");
  await expect(
    page.getByRole("heading", { name: "No results for ‘unknown:operator’" }),
  ).toBeVisible();
  await page.goto("/mail/not-a-folder");
  await expect(page.getByRole("heading", { name: "This folder doesn't exist" })).toBeVisible();
});
test("composes, saves, edits and discards a draft in the pod", async ({ page }, info) => {
  await page.goto("/mail/compose");
  await expect(page.getByRole("heading", { name: "New message", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await page.getByLabel("To", { exact: true }).fill("Bob Example <bob@example.org>");
  await page.getByLabel("Subject", { exact: true }).fill("Allotment rota");
  await page.getByLabel("Message", { exact: true }).fill("Can you water on Thursday?");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit draft", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await accessible(page);
  await capture(page, info, "compose");
  await page.goto("/mail/drafts");
  await expect(page.getByRole("heading", { name: "Drafts", level: 1 })).toBeVisible();
  await page
    .getByRole("link", { name: /Allotment rota/ })
    .first()
    .click();
  // Drafts open where they are written.
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("bob@example.org");
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
    "Can you water on Thursday?",
  );
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "Discard this draft?", exact: true })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Drafts", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Allotment rota/ })).toHaveCount(0);
  await page.goto("/mail/compose?draft=not-a-ref");
  await expect(page.getByRole("heading", { name: "This draft isn't here any more" })).toBeVisible();
});

test("closes narrow Mail navigation after navigating and lets Escape close it after reopening", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1280) >= 1024, "Narrow navigation drawer");
  await page.goto("/mail/inbox");
  const toggle = page.getByRole("button", { name: "Toggle sidebar", exact: true });
  const drawer = page.getByRole("dialog", { name: "Mail navigation", exact: true });
  await toggle.click();
  await drawer.getByRole("link", { name: "Import mail", exact: true }).click();
  await expect(page).toHaveURL(/\/mail\/import$/);
  await expect(drawer).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Import mail", level: 1, exact: true }),
  ).toBeVisible();
  // The close is remembered: a reload doesn't reopen the drawer.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Import mail", level: 1, exact: true }),
  ).toBeVisible();
  await expect(drawer).toBeHidden();
  await toggle.click();
  await expect(drawer).toBeVisible();
  await closeWithEscape(page, drawer);
  await expect(toggle).toBeFocused();
});

test("demo Send files a composed message in Sent with a not-delivered note and removes it from Drafts", async ({
  page,
}, info) => {
  await page.goto("/mail/compose");
  await expect(page.getByRole("heading", { name: "New message", level: 1 })).toBeVisible();
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeDisabled();
  await page.getByLabel("To", { exact: true }).fill("Bob Example <bob@example.org>");
  await expect(send).toBeEnabled();
  await page.getByLabel("Subject", { exact: true }).fill("Demo garden invitation");
  await page.getByLabel("Message", { exact: true }).fill("Meet by the greenhouse on Saturday.");
  await accessible(page);
  await send.click();
  await expect(page).toHaveURL(/\/mail\/sent$/);
  await expect(page.getByRole("heading", { name: "Sent", exact: true, level: 1 })).toBeVisible();
  await expect(
    page.getByText("Saved in Sent (demo, not delivered)", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("tr[data-thread]")).toHaveCount(1);
  await expect(page.locator("tr[data-thread]")).toContainText("Demo garden invitation");
  await page.getByRole("link", { name: "View", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Demo garden invitation", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Sent from the demo pod. Not delivered.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Meet by the greenhouse on Saturday.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Draft, not sent.", { exact: true })).toHaveCount(0);
  await accessible(page);
  await capture(page, info, "demo-sent");
  await page.reload();
  await expect(
    page.getByText("Sent from the demo pod. Not delivered.", { exact: true }),
  ).toBeVisible();
  await nav(page, "Drafts");
  await expect(page.getByRole("link", { name: /Demo garden invitation/ })).toHaveCount(0);
  await expect(page.locator("tr[data-thread]")).toHaveCount(0);
  await nav(page, "Sent");
  await expect(page.locator("tr[data-thread]")).toContainText("Demo garden invitation");
});
