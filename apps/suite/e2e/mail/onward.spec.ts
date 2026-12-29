// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { expect, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { importSampleMailbox, resetMailDemo } from "./helpers";

// What a message leads to: an answer in its conversation, a task, an event, the person who wrote it.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetMailDemo(page);
  await importSampleMailbox(page);
});
async function openGarden(page: Page) {
  const row = page.locator("tr[data-thread]").filter({ hasText: "Saturday at the garden" });
  const thread = (await row.getAttribute("data-thread")) as string;
  await page.goto(`/mail/t/${encodeRef(thread)}`);
  await expect(page.getByRole("link", { name: "Reply", exact: true }).last()).toBeVisible();
  return thread;
}
const menu = (page: Page) =>
  page.getByRole("button", { name: "More about this message", exact: true }).last().click();

test("answers without a click into the message, and returns to the conversation", async ({
  page,
}) => {
  await openGarden(page);
  const conversation = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Reply", exact: true }).last().click();
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toBeFocused();
  await page.keyboard.type("I'll bring the trowels.");
  await expect(message).toHaveValue(/^I'll bring the trowels\./);
  const width = page.viewportSize()?.width ?? 0;
  const send = page.getByRole("button", { name: "Send", exact: true });
  if (width < 640) {
    // A phone with its keyboard open.
    await page.setViewportSize({ width, height: 400 });
    const tabs = page.locator(".suite-bottom-tabs");
    await expect(tabs).toHaveCount(1);
    await expect(tabs).toBeHidden();
    await page.setViewportSize({ width: 390, height: 400 });
    await expect(tabs).toBeHidden();
    await expect(send).toBeInViewport({ ratio: 1 });
    const height = 420;
    await page.setViewportSize({ width, height });
    await expect(send).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => (await message.boundingBox())?.y ?? height)
      .toBeLessThan(height / 3);
    await page.setViewportSize({ width, height: 400 });
    await expect(page.locator(".suite-tabbar-slot")).toBeHidden();
    await expect(send).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Save draft", exact: true })).toBeInViewport({
      ratio: 1,
    });
  }
  await send.click();
  await expect(page).toHaveURL((url) => url.pathname === conversation);
  await expect(page.getByText("I'll bring the trowels.").last()).toBeVisible();
});

test("keeps Send and Save draft in view at 400px and above an overlaid keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/mail/compose?to=noel%40example.org");
  const message = page.getByLabel("Message", { exact: true });
  const tabs = page.locator(".suite-bottom-tabs");
  const send = page.getByRole("button", { name: "Send", exact: true });
  const save = page.getByRole("button", { name: "Save draft", exact: true });
  await expect(message).toBeFocused();
  await expect(tabs).toBeVisible();
  await message.fill("Shall we meet at ten?");
  // A browser that keeps the full layout height while the keyboard covers its lower half.
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-phone-keyboard", "");
    document.documentElement.style.setProperty("--keyboard-inset", "400px");
  });
  for (const action of [send, save]) {
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() => action.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(400);
  }
  await page.evaluate(() => {
    document.documentElement.removeAttribute("data-phone-keyboard");
    document.documentElement.style.removeProperty("--keyboard-inset");
  });
  // A short window, even without keyboard detection, must not scroll a strip of tabs into view.
  await page.setViewportSize({ width: 320, height: 400 });
  await expect(tabs).toBeHidden();
  await expect(send).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  const main = page.locator(".suite-main");
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(send).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await save.click();
  await expect(page).toHaveURL(/\/mail\/compose\?draft=/);
  await expect(tabs).toBeHidden();
  await expect(save).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(tabs).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(message).toHaveValue("Shall we meet at ten?");
});

test("fills in a new task or event from a message, with the way back to it", async ({ page }) => {
  const thread = await openGarden(page);
  const back = new URL(`/mail/t/${encodeRef(thread)}`, page.url()).href;
  const addresses: URL[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) addresses.push(new URL(frame.url()));
  });
  page.on("request", (request) => addresses.push(new URL(request.url())));
  for (const [item, path] of [
    ["Add to Tasks", "/tasks/inbox"],
    ["Create event", "/calendar/e/new"],
  ] as const) {
    await page.goto(back);
    addresses.length = 0;
    await menu(page);
    await page.getByRole("menuitem", { name: item, exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === path);
    const title = page.getByRole("textbox", { name: /^(?:Task title|Title)/ }).first();
    await expect(title).toHaveValue(/aturday at the garden/);
    const description = page.getByRole("textbox", { name: /^Description/ });
    const opened = addresses.filter((url) => url.pathname === path);
    expect(opened.some((url) => url.searchParams.has("fromMail"))).toBe(true);
    for (const url of opened) {
      expect([...url.searchParams.values()].join(" ")).not.toMatch(
        /noel@example.org|east gate|trowels|Saturday at the garden|mail\/t\//i,
      );
      for (const field of ["people", "text", "name", "title", "description"])
        expect(url.searchParams.has(field)).toBe(false);
    }
    if (item === "Add to Tasks") {
      await expect(description).toHaveValue(`From this email: ${back}`);
      await expect(page).toHaveURL(
        (url) => !url.searchParams.has("fromMail") && !url.searchParams.has("create"),
      );
      const drafts = await page.evaluate(() =>
        Object.entries(sessionStorage)
          .filter(([key]) => key.startsWith("suite.tasks.draft."))
          .map(([, value]) => value)
          .join(" "),
      );
      expect(drafts).not.toMatch(/Saturday at the garden|mail\/t\//i);
      continue;
    }
    const params = new URL(page.url()).searchParams;
    expect([...params.keys()]).toEqual(["fromMail"]);
    expect(params.has("people")).toBe(false);
    expect(params.has("text")).toBe(false);
    expect([...params.values()].join(" ")).not.toMatch(/noel@example.org|east gate|trowels/);
    await expect(title).toHaveValue("Saturday at the garden");
    // The whole message, apart from the link back to it and what the person writes.
    const words = page.getByLabel("Email text", { exact: true });
    await expect(words).toHaveValue(
      /^The east gate will be open .* a flask of coffee\.\n\nSee you Saturday,\nNoel$/,
    );
    await expect(page.getByRole("link", { name: "Open the email", exact: true })).toHaveAttribute(
      "href",
      back,
    );
    await page.getByText("Edit email link", { exact: true }).click();
    await expect(description).toHaveValue(`Open the email: ${back}`);
    const invitations = page.getByRole("list", { name: "Email invitations" });
    await expect(invitations.getByRole("listitem")).toHaveText(["noel@example.org"]);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await words.fill("Meet at the east gate.");
    await invitations.getByRole("button", { name: "Remove noel@example.org" }).click();
    await expect(invitations).toHaveCount(0);
    await expect(words).toHaveValue("Meet at the east gate.");
  }
});

test("reopening a Mail link reveals no email and plain name links still work", async ({ page }) => {
  await openGarden(page);
  await menu(page);
  await page.getByRole("menuitem", { name: "Create event", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await expect(title).toHaveValue("Saturday at the garden");
  const invitations = page.getByRole("list", { name: "Email invitations" });
  await expect(invitations.getByRole("listitem")).toHaveText(["noel@example.org"]);
  await page.reload();
  await expect(title).toHaveValue("");
  await expect(page.getByRole("textbox", { name: /^Description/ })).toHaveValue("");
  await expect(invitations).toHaveCount(0);
  await page.goto("/calendar/e/new?name=Choir+practice");
  await expect(title).toHaveValue("Choir practice");
  await expect(invitations).toHaveCount(0);
  await page.goto("/tasks/inbox?create=task&title=Bring+music");
  await expect(page.getByRole("textbox", { name: "Task title", exact: true }).first()).toHaveValue(
    "Bring music",
  );
  await expect(page.getByRole("textbox", { name: /^Description/ })).toHaveValue("");
});

test("opens a sender who is in Contacts, and offers to add one who isn't", async ({ page }) => {
  await openGarden(page);
  const conversation = page.url();
  await menu(page);
  await page.getByRole("menuitem", { name: "Add sender to Contacts", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\/new/);
  await expect(page.getByRole("textbox", { name: /^(?:Full )?name/i }).first()).toHaveValue(
    "Noel Hart",
  );
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  await expect(page).not.toHaveURL(/\/contacts\/new/);
  await page.goto(conversation);
  await menu(page);
  await page.getByRole("menuitem", { name: "Open sender in Contacts", exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\/c\//);
  await expect(page.getByText("noel@example.org").first()).toBeVisible();
});
