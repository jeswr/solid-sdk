// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { expect, type Locator, type Page } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

/** A fresh demo pod, the demo account remembered, Chat open and clipboard writes observable. */
export async function resetChatDemo(page: Page, { story = false } = {}) {
  await page.route("**/__chat-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset Chat demo</title>",
    }),
  );
  await page.goto("/__chat-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod database deletion blocked"));
    });
  });
  await page.unroute("**/__chat-test-reset");
  await seedDemoSession(page, { story });
  await page.goto("/chat");
  // With conversations there, a wide screen opens the latest one; the story takes a while to write.
  const ready = story
    ? page.locator(".chat-room-link").first()
    : page.getByRole("heading", { name: "Chat", level: 1, exact: true });
  await expect(ready).toBeVisible({ timeout: 20_000 });
  // Observe clipboard writes without requiring a platform clipboard in CI.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          sessionStorage.setItem("chat-test-clipboard", text);
        },
      },
    });
  });
}
export async function createRoom(page: Page, name = "Book club") {
  await page.goto("/chat/new");
  await page.getByRole("button", { name: /^Make it a room/ }).click();
  await page.getByRole("textbox", { name: "Room name", exact: true }).fill(name);
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New conversation", exact: true })).toBeHidden();
  await expect(page.getByRole("heading", { name, level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeEnabled();
}
export async function send(page: Page, text: string) {
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill(text);
  // On a phone Enter starts a new line, as in any messenger.
  await page.locator(".chat-room").getByRole("button", { name: "Send message" }).click();
  const article = page
    .getByRole("article")
    .filter({ has: page.locator(".chat-message-text", { hasText: text }) });
  await expect(article).toBeVisible();
  await expect(article.getByText("Sending…", { exact: true })).toBeHidden();
  return article;
}

/** Below this width a conversation takes the whole screen, with its own way back to the list. */
export const onPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
/** Opens the details: on a phone by the conversation's name, elsewhere by the frame's button. */
export const detailsToggle = (page: Page) =>
  onPhone(page)
    ? page.locator(".chat-room-header").getByRole("heading", { level: 1 }).getByRole("button")
    : page.getByRole("button", { name: "Toggle details pane", exact: true });
export const toggleDetails = (page: Page) => detailsToggle(page).click();
/** How many are in the room: pictures in a list, or on a phone a line under the name. */
export const memberCount = (page: Page, count: string) =>
  onPhone(page)
    ? page.locator(".chat-room-heading").getByText(count, { exact: true })
    : page.getByRole("list", { name: count, exact: true });
export async function backToList(page: Page) {
  await page.getByRole("link", { name: "Back to conversations", exact: true }).click();
  await expect(page.getByRole("link", { name: "New conversation", exact: true })).toBeVisible();
}

/** A browser keyboard can cover the lower part of a full-height layout viewport. */
export async function keyboardOverlay(page: Page, height = 380) {
  await page.evaluate((height) => {
    const view = window.visualViewport as VisualViewport;
    Object.defineProperty(view, "height", { configurable: true, get: () => height });
    view.dispatchEvent(new Event("resize"));
  }, height);
  await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
}
/** IntersectionObserver alone sees the whole layout viewport, including the part under a keyboard. */
export async function aboveKeyboard(control: Locator, height = 380) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect(async () => {
    const box = await control.boundingBox();
    if (!box) throw new Error("The control is missing");
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }).toPass({ timeout: 5_000 });
}
