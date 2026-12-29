// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// The bundled app signed in to a real Solid server (Community Solid Server over TLS).
import { test as base, expect, type Request } from "@playwright/test";
import { APP, openPhone } from "../../test/phone/phone.mjs";
import { startPod } from "../../test/phone/server.mjs";
import { capture, card, openNote } from "../fixtures/notes";

// Each test brings up its own pod at the app's registered loopback address.
const test = base.extend<{ pod: Awaited<ReturnType<typeof startPod>> }>({
  pod: async ({ browser: _ }, use) => {
    const pod = await startPod();
    try {
      await use(pod);
    } finally {
      await pod.stop();
    }
  },
});
test.describe.configure({ mode: "default" });
test.use({
  launchOptions: {
    ...(process.env.SUITE_E2E_CHROMIUM ? { executablePath: process.env.SUITE_E2E_CHROMIUM } : {}),
    // The pod is on this machine, which a browser page may not reach by default.
    args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests"],
  },
});

test("signs in, stays signed in, and opens without a network on what was read before", async ({
  browser,
  pod,
}, info) => {
  test.setTimeout(120_000);
  const phone = await openPhone(browser, {
    account: pod.account,
    viewport: info.project.use.viewport ?? { width: 412, height: 915 },
  });
  const { page } = phone;
  const greeting = page.getByRole("heading", { level: 1, name: /, Mobile$/ });
  try {
    await phone.launch();
    await page.waitForURL(`${APP}/signin/`);
    await phone.signIn(pod.account.webId);
    await page.waitForURL(`${APP}/home/`, { timeout: 30_000 });
    await expect(greeting).toBeVisible();
    await phone.launch();
    await page.waitForURL(`${APP}/home/`);
    await expect(greeting).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await phone.open("/notes/");
    const note = page.getByRole("main").getByText("Seed order");
    await page
      .getByRole("main")
      .getByRole("button", { name: "Create a note", exact: true })
      .click();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Seed order");
    // The first note also makes its folder and the folder's access rules, which are saved first.
    const saved = page.waitForResponse(
      (answer) =>
        /\/notes\/[^./][^/]*$/.test(answer.url()) &&
        answer.request().method() === "PUT" &&
        answer.ok(),
    );
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await saved;
    await expect(note).toBeVisible();
    // This server names no version for a new note, so Notes reads it back. Until then its text is
    // kept as a draft, and leaving now would bring the box back open.
    await phone.settled(pod.account.pod);
    // Search reads the storage for itself, once.
    await phone.open("/search/?q=seed");
    await expect(page.getByRole("main").getByText("Seed order")).toBeVisible();
    // An app opens its folder with checks and descriptions as well as reads. Those are kept too.
    await phone.open("/forms/");
    await expect(page.getByRole("heading", { name: "Your forms" })).toBeVisible();
    await phone.open("/notes/");
    await expect(note).toBeVisible();
    await phone.settled(pod.account.pod);

    await phone.network(false);
    await phone.launch();
    await page.waitForURL(`${APP}/home/`);
    await expect(greeting).toBeVisible();
    await phone.open("/forms/");
    await expect(page.getByRole("heading", { name: "Your forms" })).toBeVisible();
    await phone.open("/notes/");
    await expect(note).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    // The search page has no app of its own to read through.
    await phone.open("/search/?q=seed");
    await expect(page.getByRole("main").getByText("Seed order")).toBeVisible();
    await phone.open("/notes/");
    await expect(note).toBeVisible();

    // Started without a network, finished with one.
    await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
    const title = page.getByRole("textbox", { name: "Note title", exact: true });
    await title.fill("Buy twine");
    await phone.network(true);
    // The storage answers again, so the account goes on with no new sign-in.
    await expect(page.getByText("You're offline", { exact: true })).toHaveCount(0);
    await expect(note).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await phone.settled(pod.account.pod);
    await expect(title).toHaveValue("Buy twine");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await phone.settled(pod.account.pod);
    await phone.open("/notes/");
    await expect(page.getByRole("main").getByText("Buy twine")).toBeVisible();

    // Dismissing the fingerprint prompt locks the account. It used to say the session had ended.
    phone.refuseUnlock("cancelled");
    await phone.launch();
    await expect(page.getByRole("heading", { name: "Your account is locked" })).toBeVisible();
    const unlock = page.getByRole("button", { name: "Unlock", exact: true });
    await unlock.click();
    await expect(page.getByRole("alert").getByText(/^It wasn't unlocked/)).toBeVisible();
    phone.refuseUnlock();
    await unlock.click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(greeting).toBeVisible();
    expect(
      phone.calls.filter((call: { method: string }) => call.method === "authenticate"),
    ).toHaveLength(1);
  } finally {
    await phone.close();
  }
});

test("an unchecked sign-in keeps an entry, a task edit and a note across cold starts", async ({
  browser,
  pod,
}, info) => {
  test.setTimeout(150_000);
  const viewport = info.project.use.viewport ?? { width: 375, height: 844 };
  const phone = await openPhone(browser, { account: pod.account, viewport });
  const { page } = phone;

  page.setDefaultTimeout(20_000);
  const writes: string[] = [];
  try {
    await phone.launch();
    await page.waitForURL(`${APP}/signin/`);
    await phone.signIn(pod.account.webId);
    await page.waitForURL(`${APP}/home/`, { timeout: 30_000 });
    await phone.open("/tasks/inbox/");
    await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
    await page.keyboard.press("q");
    const field = page.getByRole("textbox", { name: "Task title", exact: true });
    await field.fill("Buy apples");
    await field.press("Enter");
    await expect(field).toHaveValue("");
    await field.press("Escape");
    const apples = page.locator("[data-tsk-row]").filter({ hasText: "Buy apples" });
    await expect(apples).toBeVisible();
    await phone.settled(pod.account.pod);

    // The account still has a grant. Its provider cannot be reached on a cold launch.
    const watch = (request: Request) => {
      if (
        request.url().startsWith(pod.account.pod) &&
        !["GET", "HEAD", "OPTIONS"].includes(request.method())
      )
        writes.push(request.method());
    };
    page.on("request", watch);
    await phone.network(false);
    await phone.open("/journal/");
    const notice = page.getByRole("status").filter({ hasText: "until your sign-in is checked" });
    await expect(notice).toContainText("You're offline");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Hide", exact: true }).tap();
    await page.getByRole("button", { name: "New entry", exact: true }).tap();
    await page.getByLabel("Title (optional)").fill("Along the river");
    await page.getByLabel("Your words").fill("Counting the lights");
    await page.getByRole("button", { name: "Save entry", exact: true }).tap();
    await expect(page.locator(".jn-entry")).toContainText("Waiting to sync");
    await phone.open("/tasks/inbox/");
    await expect(notice).toContainText("You're offline");
    await page.getByRole("button", { name: "Hide", exact: true }).tap();
    await apples.press("F2");
    await field.fill("Buy pears");
    await field.press("Enter");
    const pears = page.locator("[data-tsk-row]").filter({ hasText: "Buy pears" });
    await expect(pears).toContainText("Waiting to sync");
    await phone.open("/notes/");
    await expect(notice).toContainText("You're offline");
    await page.getByRole("button", { name: "Hide", exact: true }).tap();
    await page.getByRole("textbox", { name: "Take a note", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note title" }).fill("Train times");
    await page.getByRole("textbox", { name: "Note text" }).fill("Leave at seven");
    await phone.back();
    await expect(page.getByRole("article", { name: "Train times" })).toContainText(
      "Saved on this device",
    );
    await expect(page.getByRole("button", { name: "Offline, 3 changes waiting" })).toBeVisible();
    await phone.open("/tasks/inbox/");
    await expect(pears).toContainText("Waiting to sync");
    await phone.open("/journal/");
    await expect(page.locator(".jn-entry")).toContainText("Counting the lights");
    await phone.open("/notes/");
    await expect(page.getByRole("article", { name: "Train times" })).toContainText(
      "Leave at seven",
    );
    await expect(page.getByRole("button", { name: "Offline, 3 changes waiting" })).toBeVisible();
    expect(writes).toEqual([]);
    page.off("request", watch);
    await phone.network(true);
    await expect(page.getByText("You're offline", { exact: true })).toHaveCount(0);
    await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
    await phone.settled(pod.account.pod);
    await phone.open("/journal/");
    await expect(page.locator(".jn-entry")).toContainText("Counting the lights");
    await expect(page.locator(".jn-entry")).not.toContainText("Waiting to sync");
    await phone.open("/tasks/inbox/");
    await expect(pears).toBeVisible();
    await expect(pears).not.toContainText("Waiting to sync");
    await expect(apples).toHaveCount(0);
    await phone.open("/notes/");
    await expect(page.getByRole("article", { name: "Train times" })).toContainText(
      "Leave at seven",
    );
    await expect(page.getByRole("article", { name: "Train times" })).toHaveAttribute(
      "aria-busy",
      "false",
    );
  } finally {
    await phone.close();
  }
});

test("a cold phone can edit an earlier private entry and sends it once after checking sign-in", async ({
  browser,
  pod,
}, info) => {
  test.setTimeout(150_000);
  const phone = await openPhone(browser, {
    account: pod.account,
    viewport: info.project.use.viewport ?? { width: 375, height: 844 },
  });
  const { page } = phone;
  try {
    await phone.launch();
    await page.waitForURL(`${APP}/signin/`);
    await phone.signIn(pod.account.webId);
    await page.waitForURL(`${APP}/home/`);
    await phone.open("/journal/");
    const title = "Walk in the park";
    const entry = page.locator(".jn-entry");
    const words = page.getByLabel("Your words", { exact: true });
    const save = page.getByRole("button", { name: "Save entry", exact: true });
    await page.getByRole("button", { name: "New entry", exact: true }).tap();
    await page.getByLabel("Title (optional)").fill(title);
    await words.fill("Taking a break");
    await save.tap();
    await expect(entry).toContainText("Taking a break");
    await expect(page.locator(".jn-saving")).toHaveText("");
    await phone.settled(pod.account.pod);
    const writes: Request[] = [];
    page.on("request", (request) => {
      if (request.url().startsWith(`${pod.account.pod}journal/`) && request.method() === "PUT")
        writes.push(request);
    });
    await phone.network(false);
    await phone.open("/journal/");
    const notice = page.getByRole("status").filter({ hasText: "until your sign-in is checked" });
    await notice.getByRole("button", { name: "Hide" }).tap();
    await expect(entry).toContainText("Taking a break");
    await page.getByRole("button", { name: title, exact: true }).tap();
    await page.getByRole("button", { name: "Edit entry", exact: true }).tap();
    await expect(words).toHaveValue("Taking a break");
    const revised = "Taking a break under the sycamore";
    await words.fill(revised);
    await save.tap();
    const waiting = page.getByRole("button", { name: "Offline, 1 change waiting" });
    await expect(waiting).toBeVisible();
    await phone.open("/journal/");
    await expect(entry).toContainText(revised);
    await expect(entry).toContainText("Waiting to sync");
    expect(writes).toHaveLength(0);
    await phone.network(true);
    await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
    await phone.settled(pod.account.pod);
    await phone.open("/journal/");
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText(revised);
    await expect(entry).not.toContainText("Waiting to sync");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.headers()["if-match"]).toMatch(/^".+"$/);
  } finally {
    await phone.close();
  }
});

test("a cold phone keeps edits to a previously read note and sends them from Home", async ({
  browser,
  pod,
}, info) => {
  test.setTimeout(120_000);
  const phone = await openPhone(browser, {
    account: pod.account,
    viewport: info.project.use.viewport ?? { width: 375, height: 844 },
  });
  const { page } = phone;
  try {
    await phone.launch();
    await page.waitForURL(`${APP}/signin/`);
    await phone.signIn(pod.account.webId);
    await page.waitForURL(`${APP}/home/`);
    await phone.open("/notes/");
    const title = "Saturday plans";
    const note = card(page, title);
    await capture(page, title, "Take the train");
    await phone.settled(pod.account.pod);
    await phone.network(false);
    await phone.open("/notes/");
    const notice = page.getByRole("status").filter({ hasText: "until your sign-in is checked" });
    await expect(notice).toContainText("You're offline");
    await notice.getByRole("button", { name: "Hide" }).tap();
    await expect(note).toContainText("Take the train");
    const editor = await openNote(page, title);
    const body = editor.getByRole("textbox", { name: "Note body", exact: true });
    await body.press("ControlOrMeta+End");
    await page.keyboard.type(" to the coast");
    await expect(editor.getByRole("status")).toHaveText([
      "Waiting to sync",
      "You're offline. Reconnect to save changes to your pod.",
    ]);
    await phone.back();
    await expect(editor).toBeHidden();
    await expect(note).toContainText("Take the train to the coast");
    const waiting = page.getByRole("button", { name: "Offline, 1 change waiting" });
    await expect(waiting).toBeVisible();
    await phone.open("/home/");
    await expect(waiting).toBeVisible();
    const write = page.waitForResponse(
      (answer) =>
        answer.url().startsWith(pod.account.pod) &&
        answer.url().includes("/notes/") &&
        answer.request().method() === "PUT" &&
        answer.ok(),
    );
    await phone.network(true);
    await write;
    await expect(page.locator(".suite-offline-pill")).toHaveCount(0);
    await phone.settled(pod.account.pod);
    await phone.open("/notes/");
    await expect(note).toContainText("Take the train to the coast");
    await expect(note).toHaveAttribute("aria-busy", "false");
    await expect(page.getByRole("article")).toHaveCount(1);
  } finally {
    await phone.close();
  }
});
