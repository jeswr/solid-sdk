// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { roomInvitation } from "@jeswr/pod-access/notify";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
// solid-agent-notify is pod-access's transport (a declared dev dependency, so Turbo reruns
// this suite when it changes).
import { buildActivity, serializeTurtle } from "solid-agent-notify";
import { createRoom, resetChatDemo, send } from "./helpers";

const BOB = "https://bob.example.org/profile/card#me";
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
async function accessible(page: Page) {
  await expect(page).toHaveTitle("Chat · Solid Suite");
  // Radix animates the closing portal; wait for its content to leave the DOM
  // before scanning the full page (keep every axe rule enabled).
  await expect(page.locator("[data-radix-popper-content-wrapper]")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function capture(page: Page, info: TestInfo, view: string) {
  await page.evaluate(() => document.fonts.ready);
  const directory = fileURLToPath(
    new URL("../../../../artifacts/playwright/chat/", import.meta.url),
  );
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${info.project.name}-${view}.png`, fullPage: true });
}
async function newConversation(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const navigation =
    (page.viewportSize()?.width ?? 1280) < 1024
      ? page.getByRole("dialog", { name: "Chat navigation", exact: true })
      : page.getByRole("navigation", { name: "Conversations", exact: true });
  await navigation.getByRole("link", { name: "New conversation", exact: true }).click();
  if ((page.viewportSize()?.width ?? 1280) < 1024) await expect(navigation).toBeHidden();
  await expect(page.getByRole("dialog", { name: "New conversation", exact: true })).toBeVisible();
}
test("empty state and the new room dialog are accessible", async ({ page }, info) => {
  await page.goto("/chat");
  await expect(
    page.getByRole("main").getByText("No conversations yet", { exact: true }),
  ).toBeVisible();
  await accessible(page);
  await capture(page, info, "empty");
  // A phone shows the conversation list as the page; a wider window has it beside the empty state.
  await page
    .getByRole("main")
    .getByRole("link", {
      name:
        (page.viewportSize()?.width ?? 1280) < 1024 ? "New conversation" : "Start a conversation",
      exact: true,
    })
    .click();
  await expect(page.getByRole("dialog", { name: "New conversation", exact: true })).toBeVisible();
  await accessible(page);
  await capture(page, info, "new");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL("/chat");
});
test("searches messages and follows a highlighted result to the focused room message", async ({
  page,
}, info) => {
  await createRoom(page, "Search room");
  await send(page, "Garden plans for Saturday");
  await send(page, "Bring a picnic blanket");
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const navigation =
    (page.viewportSize()?.width ?? 1280) < 1024
      ? page.getByRole("dialog", { name: "Chat navigation", exact: true })
      : page.getByRole("navigation", { name: "Conversations", exact: true });
  const search = navigation.getByRole("searchbox", { name: "Search messages", exact: true });
  await search.fill("garden");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/chat\/search\?q=garden$/);
  const pageSearch = page.getByRole("searchbox", {
    name: "Search messages in joined rooms",
    exact: true,
  });
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await expect(page.getByRole("dialog", { name: "Chat navigation", exact: true })).toBeHidden();
    // The closing drawer returns focus to its toggle, which races the search page's own
    // autofocus; settle focus on the page field so the toggle's tooltip can't linger.
    await pageSearch.focus();
  }
  await expect(page.getByRole("heading", { name: "Search", level: 1, exact: true })).toBeVisible();
  const results = page.getByRole("list", { name: "Search results", exact: true });
  await expect(results.getByRole("link")).toHaveCount(1);
  await expect(results.locator("mark")).toHaveText("Garden");
  await expect(page.getByRole("main").getByRole("status")).toContainText("1 message in 1 room");
  await expect(page.getByRole("main").getByRole("status")).not.toContainText("days");
  await expect(pageSearch).toHaveValue("garden");
  await accessible(page);
  await capture(page, info, "search");
  await results.getByRole("link").click();
  await expect(page).toHaveURL(/\/chat\/r\/[^?]+\?message=/);
  const target = page.getByRole("article").filter({ hasText: "Garden plans for Saturday" });
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute("data-highlighted", "");
  await accessible(page);
  const badHint = new URL(page.url());
  badHint.searchParams.set("message", "bad%message");
  await page.goto(badHint.href);
  await expect(
    page.getByRole("heading", { name: "Search room", level: 1, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
});
test("create, append, edit, tombstone, turn into task, live sync and keyboard navigation", async ({
  page,
  context,
}, info) => {
  await createRoom(page);
  const roomUrl = page.url();
  const first = await send(page, "First message");
  const second = await send(page, "Second message");
  await expect(page.getByRole("article")).toHaveCount(2);
  await first.hover();
  await first.getByRole("button", { name: "Add reaction", exact: true }).click();
  await page.getByRole("menuitem", { name: "React with 👍", exact: true }).click();
  const reaction = first.getByRole("button", { name: "👍 1 reaction, including you", exact: true });
  await expect(reaction).toHaveAttribute("aria-pressed", "true");
  await expect(reaction).toHaveText("👍 1");
  // A reload proves reactions come from the day resource rather than local component state.
  await page.reload();
  await expect(reaction).toHaveAttribute("aria-pressed", "true");
  await reaction.click();
  await expect(reaction).toBeHidden();
  // The actions menu also exposes the picker to keyboard users and restores focus on Escape.
  const actions = first.getByRole("button", { name: "Message actions", exact: true });
  await actions.focus();
  await actions.press("ArrowDown");
  const addReaction = page.getByRole("menuitem", { name: "Add reaction", exact: true });
  await addReaction.focus();
  await addReaction.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: "React with 👍", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await first.hover();
  await first.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Edit message", exact: true });
  await editor.fill("First edited");
  await editor.press("Enter");
  await expect(page.getByRole("article").filter({ hasText: "First edited" })).toContainText(
    "edited",
  );
  await second.hover();
  await second.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete message", exact: true })
    .click();
  await expect(page.getByRole("article").filter({ hasText: "Message deleted" })).toBeVisible();
  const edited = page.getByRole("article").filter({ hasText: "First edited" });
  await edited.hover();
  await edited.getByRole("button", { name: "Message actions" }).click();
  await page.getByRole("menuitem", { name: "Turn into task", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Task title", exact: true })).toHaveValue(
    "First edited",
  );
  await page.getByLabel("Due date (optional)", { exact: true }).fill("2026-12-01");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(edited).toContainText("Task: First edited");
  const other = await context.newPage();
  await other.goto(roomUrl);
  await send(other, "Hello from a second page");
  await page.bringToFront();
  await expect(
    page.getByRole("article").filter({ hasText: "Hello from a second page" }),
  ).toBeVisible();
  await other.close();
  const log = page.getByRole("log", { name: "Messages", exact: true });
  await log.focus();
  await page.keyboard.press("Home");
  await expect(page.getByRole("article").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("article").nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("article").last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Edit", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // Focus returns to the actions trigger, whose tooltip opens on focus; move focus
  // back to the log so the scan sees the room rather than a transient tooltip.
  // Radix restores that focus only once the menu's exit animation unmounts it, so
  // wait for it first: focusing the log earlier would be undone by the restore.
  await expect(edited.getByRole("button", { name: "Message actions", exact: true })).toBeFocused();
  await log.focus();
  await accessible(page);
  await capture(page, info, "room");
  await log.focus();
  await page.keyboard.press("]");
  await expect(
    page.getByRole("heading", { name: "Conversation details", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Members", exact: true })).toBeVisible();
  await capture(page, info, "details");
  await page.getByRole("button", { name: "Close details", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conversation details", exact: true }),
  ).toBeHidden();
  await log.focus();
  await page.keyboard.press("]");
  await expect(
    page.getByRole("heading", { name: "Conversation details", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close details", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("article").filter({ hasText: "First edited" })).toBeVisible();
});
test("creates and reopens a DM and copies an invitation", async ({ page }) => {
  await createRoom(page);
  await newConversation(page);
  await page.getByRole("tab", { name: "Direct message", exact: true }).click();
  await page.getByRole("combobox", { name: "Add people", exact: true }).fill(BOB);
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  await page.getByRole("button", { name: "Start direct message", exact: true }).click();
  await page.getByRole("button", { name: "Copy invite link", exact: true }).click();
  const link = await page.evaluate(() => sessionStorage.getItem("chat-test-clipboard"));
  expect(link).toMatch(/\/chat\/r\//);
  await page.getByRole("button", { name: "Open conversation", exact: true }).click();
  await expect(page).toHaveURL(link as string);
  const dmUrl = page.url();
  await expect(page.locator(".chat-room-heading").getByRole("heading", { level: 1 })).toHaveText(
    "bob.example.org",
  );
  await newConversation(page);
  await page.getByRole("tab", { name: "Direct message", exact: true }).click();
  await page.getByRole("combobox", { name: "Add people", exact: true }).fill(BOB);
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  await page.getByRole("button", { name: "Start direct message", exact: true }).click();
  await expect(page).toHaveURL(dmUrl);
  await page.getByRole("button", { name: "Conversation options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("chat-test-clipboard")))
    .toBe(dmUrl);
});
test("keeps offline sends queued and supports multiline text and the edit shortcut", async ({
  page,
  context,
}) => {
  await createRoom(page, "Offline room");
  await context.setOffline(true);
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Queued message");
  await composer.press("Enter");
  const queued = page.getByRole("article").filter({ hasText: "Queued message" });
  await expect(queued).toContainText("Sending…");
  await context.setOffline(false);
  await expect(queued.getByText("Sending…", { exact: true })).toBeHidden();
  await composer.press("ArrowUp");
  const edit = page.getByRole("textbox", { name: "Edit message", exact: true });
  await expect(edit).toHaveValue("Queued message");
  await edit.press("Escape");
  await composer.fill("Line one");
  await composer.press("Shift+Enter");
  await composer.press("L");
  await expect(composer).toHaveValue("Line one\nL");
});

// The demo has one user and an LDN inbox. Seed an Offer through its fixture fetch;
// Cross-user delivery remains tracked in the two-user CSS work (sst-rn91).
// The Offer claims Bob, a second (fictional) member of the room: the user's own WebID is
// never accepted as a sender claim.
test("demo inbox offers open, join and disappear after leaving through the UI", async ({
  page,
}) => {
  await page.goto("/chat/new");
  await page.getByRole("textbox", { name: "Room name", exact: true }).fill("Invited book club");
  await page.getByRole("combobox", { name: "Add people", exact: true }).fill(BOB);
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  await page.getByRole("button", { name: "Open conversation", exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/r\//);
  await expect(
    page.getByRole("heading", { name: "Invited book club", level: 1, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeEnabled();
  const roomUrl = page.url();
  await page.getByRole("button", { name: "Conversation options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Leave room", exact: true }).click();
  await expect(page.getByRole("button", { name: "Join room", exact: true })).toBeEnabled();
  const root = "https://alice.demo.pod/";
  const room = `${root}chat/rooms/invited-book-club/`;
  // pod-access's Offer, serialised by solid-agent-notify's typed builder and Turtle writer.
  const offer = roomInvitation(room);
  if (offer.type !== "Offer") throw new Error("roomInvitation must build an Offer");
  const body = await serializeTurtle(buildActivity({ ...offer, type: offer.type, actor: BOB }));
  await page.evaluate(
    async ({ root, body }) => {
      const pod = window.__suiteDemoPod;
      if (!pod) throw new Error("Demo pod fixture is unavailable");
      const posted = await pod.fetch(`${root}inbox/`, {
        method: "POST",
        headers: { "content-type": "text/turtle" },
        body,
      });
      if (!posted.ok) throw new Error("Demo inbox refused the fixture Offer");
    },
    { root, body },
  );
  // Leaving hides this device's earlier invitations to the room. Read the inbox as another of the
  // account's devices would, one that never saw the room being left.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.includes("invitation-dismissals")) localStorage.removeItem(key);
  });
  await page.goto("/chat");
  const invitations = page.getByRole("region", { name: "Invitations", exact: true });
  await expect(
    invitations.getByRole("link", { name: "Invited book club", exact: true }),
  ).toHaveAttribute("href", new URL(roomUrl).pathname);
  await expect(invitations).toContainText("Invitation claims to be from bob.example.org");
  await invitations.getByRole("link").click();
  await page.getByRole("button", { name: "Join room", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeEnabled();
  // On a phone the region lives in the drawer: see the drawer open before reading its absence.
  const drawer = page.getByRole("dialog", { name: "Chat navigation", exact: true });
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await expect(drawer).toBeVisible();
  }
  await expect(invitations).toBeHidden();
  await page.reload();
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await expect(drawer).toBeVisible();
  }
  await expect(invitations).toBeHidden();
});

test("slash reaches search with a collapsed desktop sidebar or a closed narrow drawer", async ({
  page,
}) => {
  const main = page.getByRole("main");
  if ((page.viewportSize()?.width ?? 1280) >= 1024) {
    await main.focus();
    await page.keyboard.press("[");
    await expect(page.locator(".suite-sidebar-slot")).toBeHidden();
  }
  await main.focus();
  await page.keyboard.press("/");
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    // The conversation list is the page, with its own search field.
    const field = main.getByRole("searchbox", { name: "Search messages", exact: true });
    await expect(field).toBeFocused();
    await field.press("Enter");
  }
  await expect(page).toHaveURL(/\/chat\/search(?:\?q=)?$/);
  const search = page.getByRole("searchbox", {
    name: "Search messages in joined rooms",
    exact: true,
  });
  await expect(search).toBeVisible();
  await main.focus();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
});

test("closes the narrow drawer after selecting a room and returns details focus to its only toggle", async ({
  page,
}) => {
  await createRoom(page, "Drawer room");
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    // Visiting the search page leaves the existing room available in navigation.
    await page.goto("/chat/search");
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Chat navigation", exact: true });
    await drawer.getByRole("link", { name: /^Drawer room/ }).click();
    await expect(drawer).toBeHidden();
    await expect(page.locator(".chat-room-heading")).toContainText("Drawer room");
  }
  await expect(page.getByRole("button", { name: "Show details", exact: true })).toHaveCount(0);
  const toggle = page.getByRole("button", { name: "Toggle details pane", exact: true });
  await expect(toggle).toHaveCount(1);
  await toggle.click();
  await expect(
    page.getByRole("heading", { name: "Conversation details", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close details", exact: true }).click();
  await expect(toggle).toBeFocused();
});
