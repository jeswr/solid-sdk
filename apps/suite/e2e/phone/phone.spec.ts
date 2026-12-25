// AUTHORED-BY Claude Opus 5.6
// The bundled app as a phone shows it: under the system bars, with a back button and a keyboard.
import { test as base, expect, type Locator } from "@playwright/test";
import { APP, openPhone, type Phone } from "../../test/phone/phone.mjs";

const test = base.extend<{ phone: Phone }>({
  phone: async ({ browser }, use) => {
    const phone = await openPhone(browser);
    const problems: string[] = [];
    phone.page.on("pageerror", (error) => problems.push(error.message));
    await use(phone);
    await phone.close();
    expect(problems, "no uncaught errors").toEqual([]);
  },
});

const HOME = `${APP}/home/`;
const box = async (locator: Locator) => {
  const value = await locator.boundingBox();
  if (!value) throw new Error("Not on the screen");
  return value;
};
const called = (phone: Phone, name: string, method: string) =>
  phone.calls.filter((call) => call.name === name && call.method === method);

/** The demo needs no account or server, as for someone trying the app from the store. */
async function openDemo(phone: Phone) {
  await phone.launch();
  await phone.page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await phone.page.waitForURL(HOME, { timeout: 40_000 });
  await expect(phone.page.getByRole("heading", { level: 1 })).toBeVisible();
}

test("a first launch opens sign-in, clear of the system bars", async ({ phone }) => {
  await phone.launch();
  await phone.page.waitForURL(`${APP}/signin/`);
  const card = phone.page.getByRole("form", { name: "Sign in with your account ID" });
  await expect(card).toBeVisible();
  const width = await phone.page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(phone.page.viewportSize()?.width);
  const first = await phone.page.evaluate(() =>
    Math.min(
      ...[...document.querySelectorAll(".shell-public *")]
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width && rect.height)
        .map((rect) => rect.top),
    ),
  );
  expect(first).toBeGreaterThanOrEqual(phone.insets.top);
  // Back from the first screen leaves the app rather than doing nothing.
  await phone.back();
  await expect.poll(() => called(phone, "App", "minimizeApp").length).toBe(1);
});

test("the demo opens the full suite, with its bars drawn to the screen's edges", async ({
  phone,
}) => {
  await openDemo(phone);
  const { page, insets } = phone;
  const height = page.viewportSize()?.height ?? 0;
  const top = await box(page.locator(".suite-topbar"));
  expect(top.y).toBe(0);
  for (const control of await page.locator(".suite-topbar").getByRole("button").all())
    if (await control.isVisible())
      expect((await box(control)).y).toBeGreaterThanOrEqual(insets.top);
  const tabs = await box(page.locator(".suite-bottom-tabs"));
  expect(Math.round(tabs.y + tabs.height)).toBe(height);
  const tab = await box(page.locator(".suite-bottom-tabs").getByText("Home"));
  expect(tab.y + tab.height).toBeLessThanOrEqual(height - insets.bottom);
  expect(called(phone, "SystemBars", "setStyle").at(-1)?.args).toMatchObject({ style: "LIGHT" });
  // The next launch goes straight to the start page.
  await phone.launch();
  await page.waitForURL(HOME);
});

test("the back button closes what is open, then goes back, then leaves", async ({ phone }) => {
  await openDemo(phone);
  const { page } = phone;
  await page.evaluate(() => Object.assign(window, { kept: true }));
  await page.locator(".suite-bottom-tabs").getByRole("link", { name: "Drive" }).click();
  await page.waitForURL(`${APP}/drive/my/`);
  await page.locator(".suite-bottom-tabs").getByRole("button").last().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await phone.back();
  await expect(sheet).toBeHidden();
  expect(page.url()).toBe(`${APP}/drive/my/`);
  await phone.back();
  await page.waitForURL(HOME);
  expect(called(phone, "App", "minimizeApp")).toHaveLength(0);
  await phone.back();
  await expect.poll(() => called(phone, "App", "minimizeApp").length).toBe(1);
  expect(await page.evaluate(() => "kept" in window)).toBe(true);
});

// Its title used to sit under the clock, and closing it left a mouse's hover label on the screen.
test("search opens as a page of its own, clear of the status bar", async ({ phone }) => {
  await openDemo(phone);
  const { page, insets } = phone;
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const field = page.locator("input[data-global-search]");
  await expect(field).toBeFocused();
  const hint = page.getByText("Find files, documents, tasks, people, apps and settings.");
  await expect(hint).toBeVisible();
  const sheet = await box(page.getByRole("dialog"));
  expect([sheet.y, sheet.height]).toEqual([0, page.viewportSize()?.height]);
  const close = await box(page.getByRole("dialog").getByRole("button", { name: "Close" }));
  expect(Math.min((await box(field)).y, close.y)).toBeGreaterThanOrEqual(insets.top);
  await page.keyboard.type("lisbon");
  await expect(page.getByRole("option", { name: /lisbon/i }).first()).toBeVisible();
  await expect(hint).toBeHidden();
  await phone.back();
  await expect(field).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

// A long menu used to run up under the clock, and one at the side touched the edge.
test("menus stay clear of the system bars and the screen's edges", async ({ phone }) => {
  await openDemo(phone);
  const { page, insets } = phone;
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const inside = async (menu: Locator) => {
    await expect(menu).toBeVisible();
    // A menu may still be growing into place.
    await expect(async () => {
      const at = await box(menu);
      expect(at.y).toBeGreaterThanOrEqual(insets.top);
      expect(at.y + at.height).toBeLessThanOrEqual(size.height - insets.bottom);
      expect(at.x).toBeGreaterThanOrEqual(8);
      expect(at.x + at.width).toBeLessThanOrEqual(size.width - 8);
    }).toPass({ timeout: 5_000 });
  };
  await page
    .getByRole("button", { name: /account/i })
    .first()
    .click();
  await inside(page.getByRole("dialog"));
  await phone.open("/drive/my/");
  await page.getByRole("button", { name: /^(More )?actions for Harbour Map/i }).click();
  // Drive's menu is a sheet that reaches the bottom edge, so what counts is where its actions are.
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const actions = menu.getByRole("menuitem");
  await actions.last().scrollIntoViewIfNeeded();
  await expect(async () => {
    expect((await box(menu)).y).toBeGreaterThanOrEqual(insets.top);
    const last = await box(actions.last());
    expect(last.y + last.height).toBeLessThanOrEqual(size.height - insets.bottom);
  }).toPass({ timeout: 5_000 });
});

test("a phone's menus leave out what only a keyboard can use", async ({ phone }) => {
  await openDemo(phone);
  const { page } = phone;
  await page
    .getByRole("button", { name: /account/i })
    .first()
    .click();
  await expect(page.getByRole("link", { name: "Give feedback" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Keyboard shortcuts" })).toBeHidden();
  await phone.open("/settings/");
  const sections = page.getByRole("navigation", { name: /settings/i });
  await expect(sections.getByRole("link", { name: "Offline" })).toBeVisible();
  await expect(sections.getByRole("link", { name: "Shortcuts" })).toBeHidden();
  await sections.getByRole("link", { name: "Notifications" }).click();
  await expect(page.getByText("Everything new is listed under the bell.")).toBeVisible();
  await expect(page.getByText(/desktop/i).filter({ visible: true })).toHaveCount(0);
});

test("on iPhone a swipe from the edge closes what is open, then goes back", async ({ browser }) => {
  const phone = await openPhone(browser, { platform: "ios" });
  try {
    await openDemo(phone);
    const { page } = phone;
    const touches = await phone.context.newCDPSession(page);
    const swipe = async () => {
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
        touches.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: x === undefined ? [] : [{ x, y: 400 }],
        });
      await touch("touchStart", 8);
      for (const x of [40, 90, 160]) await touch("touchMove", x);
      await touch("touchEnd");
    };
    await page.locator(".suite-bottom-tabs").getByRole("link", { name: "Drive" }).click();
    await page.waitForURL(`${APP}/drive/my/`);
    await page.locator(".suite-bottom-tabs").getByRole("button").last().click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await swipe();
    await expect(sheet).toBeHidden();
    expect(page.url()).toBe(`${APP}/drive/my/`);
    await swipe();
    await page.waitForURL(HOME);
  } finally {
    await phone.close();
  }
});

test("going back asks before it loses unsaved work", async ({ phone }) => {
  await openDemo(phone);
  const { page } = phone;
  await page.evaluate(() => window.suiteOpenPath?.("/drive/my"));
  await page.getByText("notes.md").first().click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("textbox").first();
  await editor.fill("Not saved yet");
  const file = page.url();
  await phone.back();
  await page.getByRole("button", { name: "Stay" }).click();
  await expect(editor).toHaveValue("Not saved yet");
  expect(page.url()).toBe(file);
  await phone.back();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await page.waitForURL(`${APP}/drive/my/`);
});

test("a shortcut moves the running app without reloading it", async ({ phone }) => {
  await openDemo(phone);
  const { page } = phone;
  await page.evaluate(() => Object.assign(window, { kept: true }));
  expect(await page.evaluate(() => window.suiteOpenPath?.("/calendar"))).toBe(true);
  await page.waitForURL(/\/calendar\//);
  expect(await page.evaluate(() => window.suiteOpenPath?.("//example.com/"))).toBe(false);
  expect(await page.evaluate(() => "kept" in window)).toBe(true);
});

test("the tab bar makes room for the keyboard", async ({ phone }) => {
  await openDemo(phone);
  const { page } = phone;
  await page.evaluate(() => window.suiteOpenPath?.("/bookmarks"));
  const field = page.getByLabel("Link to save", { exact: true });
  await field.tap();
  const tabs = page.locator(".suite-bottom-tabs");
  await expect(tabs).toBeVisible();
  await page.setViewportSize({ width: 412, height: 560 });
  await expect(tabs).toBeHidden();
  await expect(field).toBeInViewport();
  await page.setViewportSize({ width: 412, height: 915 });
  await expect(tabs).toBeVisible();
});

test("opened without a network, the app says so instead of asking for a new sign-in", async ({
  phone,
}) => {
  const { page } = phone;
  await phone.open("/signin/");
  // The page saves its own, empty, list of accounts as it starts: put this one in after that.
  await page.waitForFunction(() => localStorage.getItem("suite.accounts.v1") !== null);
  const webId = "https://pod.example/alice/profile/card#me";
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key as string, value as string),
    [
      "suite.accounts.v1",
      JSON.stringify({
        activeId: `solid:${webId}`,
        accounts: [
          {
            id: `solid:${webId}`,
            kind: "solid",
            webId,
            issuer: "https://pod.example/",
            storageUrl: "https://pod.example/alice/",
            name: "Alice",
          },
        ],
      }),
    ],
  );
  await phone.context.setOffline(true);
  await phone.launch();
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  await page.evaluate(() => Object.assign(window, { before: true }));
  await expect(page.getByRole("button", { name: "Sign in again" })).toHaveCount(0);
  await phone.back();
  await expect.poll(() => called(phone, "App", "minimizeApp").length).toBe(1);
  // Connected again, it tries the account once more by itself. This one's sign-in is gone.
  await phone.context.route("https://pod.example/**", (route) => route.fulfill({ status: 401 }));
  await phone.context.setOffline(false);
  await page.waitForFunction(() => !("before" in window), undefined, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /^Your session ended/ })).toBeVisible();
});

// The first store release has no Chat: apps/mobile/store/RELEASING.md says what it needs first.
test("Chat isn't offered, and a link to a conversation opens the web suite's page for it", async ({
  phone,
}) => {
  await openDemo(phone);
  const { page } = phone;
  await page.getByRole("button", { name: /apps/i }).first().click();
  await expect(page.getByRole("link", { name: "Contacts", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Chat", exact: true })).toHaveCount(0);
  await phone.open("/chat/r/a/");
  await expect(page.getByRole("heading", { name: "Chat is on the web" })).toBeVisible();
});
