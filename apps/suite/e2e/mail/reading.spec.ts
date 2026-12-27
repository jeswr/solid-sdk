// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { importSampleMailbox, openThread, resetMailDemo } from "./helpers";

// Reading: keys for the open conversation, formatted mail, long lists.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
});
const rows = (page: Page) => page.locator("tr[data-thread]");
const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) >= 1024;
// No script runs in a formatted message, so the check would wait for it for ever.
async function accessible(page: Page) {
  expect((await new AxeBuilder({ page }).exclude("iframe.mail-html").analyze()).violations).toEqual(
    [],
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function importMessages(page: Page, messages: string[][]) {
  await page.goto("/mail/import");
  await page.getByLabel("Mailbox file", { exact: true }).setInputFiles({
    name: "mail.mbox",
    mimeType: "application/mbox",
    buffer: Buffer.from(
      messages
        .map((lines) => ["From x@example.org Tue Mar 10 09:00:00 2026", ...lines, ""].join("\r\n"))
        .join("\r\n"),
    ),
  });
  await page.getByRole("button", { name: "Import mailbox", exact: true }).click();
  await page.getByRole("link", { name: "Open Inbox", exact: true }).click();
  await expect(rows(page).first()).toBeVisible();
}
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("opening and stepping through mail keeps the same list through Back and Forward", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await importSampleMailbox(page);
  const list = page.locator(".mail-list");
  const first = rows(page).first();
  const tick = first.getByRole("checkbox");
  await tick.check();
  const original = await list.evaluateHandle((node) => node);
  const before = await page.evaluate(() => window.history.length);
  const navigation: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname !== "/mail/inbox") return;
    if (request.isNavigationRequest() || (url.searchParams.has("t") && request.headers().rsc))
      navigation.push(url.pathname);
  });
  await first.locator(".mail-row-copy").click();
  const heading = page.locator(".mail-thread h2");
  await expect(heading).toHaveText("Saturday at the garden");
  const opened = page.url();
  expect(new URL(opened).searchParams.has("t")).toBe(true);
  await page.keyboard.press("j");
  await expect(rows(page).nth(1)).toHaveAttribute("aria-current", "true");
  await expect(heading).toBeVisible();
  const next = page.url();
  expect(next).not.toBe(opened);
  expect(await page.evaluate(() => window.history.length)).toBe(before + 1);
  await page.goBack();
  await expect(page).toHaveURL(/\/mail\/inbox$/);
  await expect(heading).toHaveCount(0);
  await expect(tick).toBeChecked();
  await page.goForward();
  await expect(page).toHaveURL(next);
  await expect(heading).toBeVisible();
  await page.locator(".mail-thread .mail-back").click();
  await expect(page).toHaveURL(/\/mail\/inbox$/);
  await expect(tick).toBeChecked();
  expect(await original.evaluate((node) => node === document.querySelector(".mail-list"))).toBe(
    true,
  );
  expect(navigation).toEqual([]);
  await original.dispose();
});

test("keys act on the conversation on screen, and Ctrl+Z brings it back", async ({ page }) => {
  await importSampleMailbox(page);
  await expect(rows(page)).toHaveCount(11);
  const opened = await page.evaluate(() => performance.timeOrigin);
  let queries = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/mail/inbox" && url.searchParams.has("t")) queries++;
  });
  await page.keyboard.press("j");
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press("Enter");
  const heading = page.locator(".mail-thread :is(h1, h2)");
  await expect(heading).toBeVisible();
  if (wide(page)) expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
  const first = await heading.textContent();
  await page.keyboard.press("j");
  await expect(heading).not.toHaveText(first ?? "");
  const second = (await heading.textContent()) ?? "";
  await page.keyboard.press("j");
  await expect(heading).not.toHaveText(second);
  const third = (await heading.textContent()) ?? "";
  await page.keyboard.press("#");
  await expect(page.getByText("Moved to Trash", { exact: true })).toBeVisible();
  if (wide(page)) {
    await expect(heading).not.toHaveText(third);
    await accessible(page);
    await page.keyboard.press("Escape");
  }
  await expect(page).toHaveURL(/\/mail\/inbox$/);
  if (wide(page)) expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
  expect(queries).toBe(0);
  await expect(rows(page)).toHaveCount(10);
  await expect(rows(page).and(page.locator(":focus"))).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows(page)).toHaveCount(11);
  await page.keyboard.press("c");
  await expect(page).toHaveURL(/\/mail\/compose$/);
  await expect(page.getByLabel("To", { exact: true })).toBeFocused();
});

test("prints light lettering on a coloured background as dark ink and restores it on screen", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await importMessages(page, [
    [
      "From: Noel Hart <noel@example.org>",
      "To: Mira Vale <mira@example.org>",
      "Subject: Garden open day",
      "Date: Tue, 10 Mar 2026 09:00:00 +0000",
      "Message-ID: <print@example.org>",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<p style="background:#134c32"><a style="color:white" href="https://garden.example.org/">Garden times</a></p>',
    ],
  ]);
  await openThread(page, "Garden open day");
  const frame = page.locator("iframe.mail-html");
  const link = frame.contentFrame().getByRole("link", { name: "Garden times" });
  await expect(frame).toHaveCSS("color-scheme", "light");
  await expect(link).toHaveCSS("color", "rgb(255, 255, 255)");
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect(link).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  await page.emulateMedia({ media: "screen", colorScheme: "dark" });
  await expect(link).toHaveCSS("color", "rgb(255, 255, 255)");
});

test("shows tables, its own images, and images from the web only when asked", async ({ page }) => {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  await page.context().route("https://shop.example/**", async (route) => {
    asked.push({ url: route.request().url(), headers: await route.request().allHeaders() });
    await route.fulfill({ contentType: "image/png", body: Buffer.from(PNG, "base64") });
  });
  await importMessages(page, [
    [
      "From: Fernway <hello@shop.example>",
      "To: robin@example.com",
      "Subject: Winter sale",
      "Date: Tue, 10 Mar 2026 09:00:00 +0000",
      "Message-ID: <sale@shop.example>",
      "MIME-Version: 1.0",
      'Content-Type: multipart/related; boundary="b"',
      "",
      "--b",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<img id="own" src="cid:logo" alt="Fernway logo" width="40"><img src="https://shop.example/a.png" alt="Greenhouse" width="50">',
      '<table border="1"><tr><th>Item</th><th>Was</th><th>Now</th></tr><tr><td>Cedar cold frame, large, with a hinged lid, delivered flat-packed by courier</td><td>£120</td><td>£84</td></tr></table>',
      '<table width="1200"><tr><td style="background:#1a7f37;padding:12px 24px"><a style="color:#fff" href="https://shop.example/sale">Shop</a></td></tr></table>',
      "<div class=gmail_quote>On 1 March Robin wrote:<blockquote>Is there a sale?</blockquote></div>",
      "--b",
      "Content-Type: image/png",
      "Content-ID: <logo>",
      "Content-Transfer-Encoding: base64",
      "",
      PNG,
      "--b--",
    ],
  ]);
  await openThread(page, "Winter sale");
  const frame = page.locator("iframe.mail-html").contentFrame();
  const loaded = (alt: string) =>
    frame.getByAltText(alt).evaluate((image: HTMLImageElement) => image.naturalWidth);
  await expect.poll(() => loaded("Fernway logo")).toBe(1);
  await expect(frame.getByText("Greenhouse", { exact: true })).toBeVisible();
  expect(asked).toEqual([]);
  // Words in a narrow column used to break after any letter.
  const cell = frame.getByRole("columnheader", { name: "Was" });
  expect(
    await cell.evaluate((node) => node.getClientRects().length && node.clientHeight),
  ).toBeLessThan(40);
  await expect(frame.getByText("Is there a sale?")).toBeHidden();
  await frame.getByText("Show quoted text", { exact: true }).click();
  await expect(frame.getByText("Is there a sale?")).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Show images", exact: true }).click();
  await expect.poll(() => loaded("Greenhouse")).toBe(1);
  await expect.poll(() => loaded("Fernway logo")).toBe(1);
  expect(asked.map(({ url }) => url)).toEqual(["https://shop.example/a.png"]);
  expect(asked[0]?.headers).not.toHaveProperty("referer");
  expect(asked[0]?.headers).not.toHaveProperty("cookie");
  // The interception sees no cookies either way; the frame says whether it sends them.
  expect(
    await page
      .locator("iframe.mail-html")
      .evaluate(
        (element) => (element as HTMLIFrameElement & { credentialless: boolean }).credentialless,
      ),
  ).toBe(true);
  // The frame still fits its message once it was replaced.
  const height = async () => (await page.locator("iframe.mail-html").boundingBox())?.height ?? 0;
  await expect.poll(height).toBeGreaterThan(150);
});

test("comes back to the same place in a long list, and ticks a range with Shift", async ({
  page,
}) => {
  await importMessages(
    page,
    Array.from({ length: 60 }, (_, index) => [
      "From: Rae Bell <rae@example.org>",
      "To: robin@example.com",
      `Subject: Note ${index}`,
      `Date: Tue, 10 Mar 2026 09:${String(index).padStart(2, "0")}:00 +0000`,
      `Message-ID: <note-${index}@example.org>`,
      "",
      `See https://notes.example/${index}.`,
    ]),
  );
  const row = rows(page).filter({ hasText: "Note 30" });
  await row.scrollIntoViewIfNeeded();
  await row.getByRole("link").click();
  const link = page.getByRole("link", { name: "https://notes.example/30", exact: true });
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
  await rows(page).nth(1).getByRole("checkbox").click();
  await rows(page)
    .nth(4)
    .getByRole("checkbox")
    .click({ modifiers: ["Shift"] });
  await expect(rows(page).getByRole("checkbox", { checked: true })).toHaveCount(4);
});
