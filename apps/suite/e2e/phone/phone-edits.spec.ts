// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TasksOffline } from "../../src/apps/tasks/state/offline";
import { APP, openPhone } from "../../test/phone/phone.mjs";
import { Pod, storage, webId } from "../../test/tasks/pod";

/** Warm the same cache that opening Inbox with a connection would have left here. */
async function earlierInbox() {
  const pod = new Pod();
  const store = new TaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    typeIndex: false,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
  });
  const inbox = await store.bootstrapInbox();
  const task = await store.createTask(inbox, { title: "Buy apples", state: "open" });
  const cache = new Map<string, string>();
  const saved = new TasksOffline({
    webId,
    storageUrl: storage,
    fetch: pod.fetch,
    storage: {
      getItem: (key) => cache.get(key) ?? null,
      setItem: (key, value) => {
        cache.set(key, value);
      },
      removeItem: (key) => {
        cache.delete(key);
      },
    },
    online: () => true,
    outbox: () => null,
  });
  for (const url of [
    inbox.url,
    new URL(".", inbox.url).href,
    new URL(".", task.url).href,
    task.url,
  ])
    await saved.fetch(url);
  saved.flushReads();
  return [...cache];
}

test("the phone's Back button asks before closing a quick expense and keeps the amount", async ({
  browser,
}, info) => {
  const viewport = info.project.use.viewport ?? { width: 375, height: 844 };
  const phone = await openPhone(browser, { viewport });
  const { page } = phone;
  try {
    await phone.launch();
    await page.getByRole("button", { name: "Try it with a demo pod" }).tap();
    await page.waitForURL(`${APP}/home/`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    if (viewport.width < 768) {
      await page.getByRole("button", { name: "Add", exact: true }).tap();
      await page.getByRole("menuitem", { name: "Expense", exact: true }).tap();
    } else {
      const palette = page.getByRole("dialog", { name: "Command palette" });
      await expect(async () => {
        if (!(await palette.isVisible())) await page.keyboard.press("ControlOrMeta+k");
        await expect(palette).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 15_000 });
      await palette.getByRole("combobox").fill("New transaction");
      await palette
        .getByRole("option", { name: /New transaction/ })
        .first()
        .tap();
    }
    const sheet = page.getByRole("dialog", { name: "Add transaction", exact: true });
    const amount = sheet.getByLabel("Amount (GBP)", { exact: true });
    await expect(amount).toBeFocused();
    await page.setViewportSize({ width: viewport.width, height: 400 });
    await page.keyboard.type("3.45");
    await expect(amount).toHaveValue("3.45");
    await phone.back();
    const question = page.getByRole("alertdialog", { name: "Discard this transaction?" });
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Keep editing" }).tap();
    await expect(amount).toHaveValue("3.45");
    const add = sheet.getByRole("button", { name: "Add transaction", exact: true });
    await expect(add).toBeInViewport();
    await add.tap();
    await expect(sheet).toBeHidden();
    await page.setViewportSize(viewport);
    await expect(
      page.locator(".mon-tx").filter({ hasText: "-£3.45" }).filter({ hasText: "Expense" }),
    ).toBeVisible();
    await expect(page.locator(".mon-save")).toHaveText("");
    expect(phone.calls.filter(({ method }) => method === "minimizeApp")).toEqual([]);
  } finally {
    await phone.close();
  }
});

test("a profile without a saved sign-in cannot change a cached task", async ({ browser }, info) => {
  test.setTimeout(120_000);
  const viewport = info.project.use.viewport ?? { width: 375, height: 844 };
  const phone = await openPhone(browser, { viewport });
  const { page } = phone;
  const writes: string[] = [];
  await phone.context.route("https://pod.test/**", async (route) => {
    const method = route.request().method();
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) writes.push(method);
    await route.abort("internetdisconnected");
  });
  try {
    await phone.open("/signin/");
    await page.waitForFunction(() => localStorage.getItem("suite.accounts.v1") !== null);
    const id = `solid:${webId}`;
    const account = {
      id,
      webId,
      name: "Alice",
      kind: "solid",
      issuer: "https://pod.test/",
      storageUrl: storage,
    };
    await page.evaluate(
      ({ account, cache }) => {
        localStorage.setItem(
          "suite.accounts.v1",
          JSON.stringify({
            activeId: account.id,
            accounts: [account],
          }),
        );
        for (const [key, value] of cache) localStorage.setItem(key, value);
      },
      { account, cache: await earlierInbox() },
    );
    await phone.network(false);
    await phone.open("/tasks/inbox/");
    const check = page.getByRole("alertdialog", { name: "You're offline" });
    await expect(check).toContainText("Your account opens again when it can be reached.");
    await page.keyboard.press("q");
    await expect(check).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
    await expect(page.getByText("Buy apples", { exact: true })).toHaveCount(0);
    await phone.open("/tasks/inbox/?create=task");
    await expect(check).toBeVisible();
    await page.keyboard.press("c");
    await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
    await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0);
    await expect(page.getByText("Buy apples", { exact: true })).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally {
    await phone.close();
  }
});
