// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { addComment } from "./controls";

test.beforeEach(async ({ page }) => {
  // App routes sit behind the shell session guard; start signed in to the demo account.
  await seedDemoSession(page);
  await page.route("**/__docs-comments-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset demo</title>" }),
  );
  await page.goto("/__docs-comments-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__docs-comments-reset");
  await seedDemoSession(page);
});

test("anchors, replies, resolves, reopens and persists a comment after editing before its text", async ({
  page,
}) => {
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Comment plan");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Before word after");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await body.focus();
  await body.evaluate((element) => {
    const text = element.querySelector("p")?.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 7);
    range.setEnd(text, 11);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
  await expect(addComment(page)).toHaveAttribute("aria-disabled", "false");
  await page.keyboard.press("Control+Alt+m");
  const panel = page.getByRole("complementary", { name: "Comments", exact: true });
  await panel.getByRole("textbox", { name: "Add comment", exact: true }).fill("Check this word");
  await page.keyboard.press("Control+Enter");
  const highlight = body.locator(".docs-comment-anchor");
  await expect(highlight).toHaveText("word");
  const thread = panel.getByRole("article");
  await expect(thread).toContainText("Check this word");
  const author = thread.getByText("Alice Wilder", { exact: true });
  await expect(author).toBeVisible();
  await expect(author).toHaveAttribute("title", "https://alice.demo.pod/profile/card#me");
  await expect(author).toHaveAccessibleDescription("https://alice.demo.pod/profile/card#me");
  await expect(
    thread.getByText("https://alice.demo.pod/profile/card#me", { exact: true }),
  ).toHaveCount(0);
  await thread.getByRole("button", { name: "Reply to thread", exact: true }).click();
  await thread.getByRole("textbox", { name: "Reply", exact: true }).fill("Agreed");
  await page.keyboard.press("Control+Enter");
  await expect(thread).toContainText("Agreed");
  await expect(author).toHaveCount(2);
  // The reply left "word" selected: typing before the caret reaches the start
  // would replace it, so retry until the caret is collapsed at the start.
  await expect(async () => {
    await body.focus();
    await page.keyboard.press("Control+Home");
    expect(
      await body.evaluate(() => {
        const selection = window.getSelection();
        return !!selection?.isCollapsed && selection.anchorOffset === 0;
      }),
    ).toBe(true);
  }).toPass();
  // A second "word" before the anchor: the highlight must stay on the original one.
  await page.keyboard.type("A word first. ");
  await expect(highlight).toHaveCount(1);
  await expect(highlight).toHaveText("word");
  expect(
    await highlight.evaluate((element) => {
      const range = document.createRange();
      range.setStart(element.closest("p") as Node, 0);
      range.setEndBefore(element);
      return range.toString();
    }),
  ).toBe("A word first. Before ");
  await highlight.click();
  await expect(thread).toBeFocused();
  await thread.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(thread).toHaveCount(0);
  await expect(highlight).toHaveCount(0);
  await panel.getByRole("button", { name: "All", exact: true }).click();
  await expect(thread).toContainText("Resolved");
  await thread.getByRole("button", { name: "Comment options", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Reopen", exact: true }).click();
  await expect(thread.getByText("Resolved", { exact: true })).toHaveCount(0);
  await expect(highlight).toHaveText("word");
  await expect(page.getByRole("button", { name: "Comments, 1 open", exact: true })).toBeVisible();
  await page.reload();
  await expect(body).toContainText("A word first. Before word after");
  await expect(highlight).toHaveText("word");
  await page.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
  await expect(panel.getByRole("article")).toContainText("Check this word");
  await expect(panel.getByRole("article")).toContainText("Agreed");
  await expect(author).toHaveCount(2);
});

test("goes through comments, resolves and deletes them from the keyboard, and says where it is", async ({
  page,
}) => {
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Two comments");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("First and second");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const panel = page.getByRole("complementary", { name: "Comments", exact: true });
  for (const [move, words] of [
    ["Home", "Is this first?"],
    ["End", "Is this last?"],
  ] as const) {
    await body.focus();
    await page.keyboard.press(`Control+${move}`);
    await page.keyboard.press(`Control+Shift+Arrow${move === "Home" ? "Right" : "Left"}`);
    await expect(addComment(page)).toHaveAttribute("aria-disabled", "false");
    await page.keyboard.press("Control+Alt+m");
    await panel.getByRole("textbox", { name: "Add comment", exact: true }).fill(words);
    await page.keyboard.press("Control+Enter");
    await expect(panel.getByRole("article").filter({ hasText: words })).toBeVisible();
  }
  const said = (words: string) => page.getByRole("status").filter({ hasText: words });
  await body.focus();
  await page.keyboard.press("Control+Alt+n");
  await expect(said("Comment 1 of 2, Alice Wilder: Is this first?")).toBeAttached();
  const first = panel.getByRole("article").filter({ hasText: "Is this first?" });
  const last = panel.getByRole("article").filter({ hasText: "Is this last?" });
  await first.getByRole("button", { name: "Resolve", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveCount(0);
  await expect(last).toBeFocused();
  await expect(said("Comment resolved")).toBeAttached();
  await last.getByRole("button", { name: "Comment options", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Copy link", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(last).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "Comments", exact: true })).toBeFocused();
  await expect(said("Comment deleted")).toBeAttached();
});

test("keeps the draft and the updated comment separate across two tabs", async ({
  page,
  context,
}, info) => {
  test.slow();
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Bring the maps on Friday");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await body.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Shift+ArrowLeft");
  await expect(addComment(page)).toHaveAttribute("aria-disabled", "false");
  await page.keyboard.press("Control+Alt+m");
  const comment = page.getByRole("textbox", { name: "Add comment", exact: true });
  await comment.fill("Check this date");
  await comment.press("Control+Enter");
  const panel = page.getByRole("complementary", { name: "Comments" });
  await expect(panel.getByText("Check this date")).toBeVisible();
  const second = await context.newPage();
  await second.goto(page.url());
  await second.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
  const edit = page.getByRole("textbox", { name: "Edit comment", exact: true });
  for (const tab of [page, second]) {
    await tab.getByRole("button", { name: "Comment options", exact: true }).click();
    await tab.getByRole("menuitem", { name: "Edit", exact: true }).click();
    await tab
      .getByRole("textbox", { name: "Edit comment", exact: true })
      .fill(tab === page ? "Is Friday still best?" : "Saturday would work too");
  }
  const otherPanel = second.getByRole("complementary", { name: "Comments" });
  await otherPanel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(otherPanel.getByText("Saturday would work too")).toBeVisible();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(panel.getByText("Saturday would work too")).toBeVisible();
  await expect(edit).toHaveValue("Is Friday still best?");
  await page.screenshot({ path: `e2e/screenshots/docs-comment-review-${info.project.name}.png` });
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await panel.getByRole("button", { name: "Reply to thread", exact: true }).click();
  const reply = panel.getByRole("textbox", { name: "Reply", exact: true });
  await reply.fill("Both dates work for me");
  await reply.press("Escape");
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
  await expect(reply).toHaveValue("Both dates work for me");
  await second.getByRole("button", { name: "Comment options", exact: true }).click();
  await second.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(otherPanel.getByRole("article")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const saved = panel.getByRole("textbox", { name: "Unsent reply" });
  await expect(saved).toHaveValue("Both dates work for me");
  await saved.focus();
  await page.screenshot({ path: `e2e/screenshots/docs-reply-removed-${info.project.name}.png` });
  await panel.getByRole("button", { name: "Discard reply", exact: true }).click();
  await expect(saved).toBeHidden();
  await second.close();
});

test("closing a tab keeps the unsent words on this device for review", async ({
  page,
  context,
}, info) => {
  await page.goto("/docs/new");
  const body = page.getByRole("textbox", { name: "Document body", exact: true });
  await body.fill("Bring the maps on Friday");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const where = page.url();
  await body.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+Shift+ArrowLeft");
  await page.keyboard.press("Control+Alt+m");
  const field = page.getByRole("textbox", { name: "Add comment", exact: true });
  await field.fill("Can we check the time?");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const info = (await indexedDB.databases()).find(({ name }) =>
          name?.startsWith("suite.docs.comments:"),
        );
        if (!info?.name) return 0;
        const name = info.name;
        return new Promise<number>((resolve, reject) => {
          const db = indexedDB.open(name);
          db.onsuccess = () => {
            const rows = db.result.transaction("items", "readonly").objectStore("items").count();
            rows.onsuccess = () => resolve(rows.result);
            rows.onerror = () => reject(rows.error);
            db.result.close();
          };
          db.onerror = () => reject(db.error);
        });
      }),
    )
    .toBe(1);
  await page.close();
  const returned = await context.newPage();
  await returned.goto(where);
  await returned.getByRole("button", { name: "Comments, 0 open", exact: true }).click();
  const kept = returned.getByRole("textbox", { name: "Saved comment", exact: true });
  await expect(kept).toHaveValue("Can we check the time?");
  await expect(kept).toHaveAttribute("readonly", "");
  await returned.screenshot({
    path: `e2e/screenshots/docs-saved-comment-${info.project.name}.png`,
  });
  await returned.getByRole("button", { name: "Discard draft", exact: true }).click();
  await returned.getByRole("button", { name: "Discard permanently", exact: true }).click();
  await expect(kept).toBeHidden();
  await returned.reload();
  await returned.getByRole("button", { name: "Comments, 0 open", exact: true }).click();
  await expect(returned.getByRole("heading", { name: "Comments", exact: true })).toBeVisible();
  await expect(kept).toBeHidden();
});
