// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { decodeRef } from "../../src/lib/refs";
import { keyboardOverlay } from "../touch";
import { aboveKeyboard, backToList, createRoom, onPhone, resetChatDemo } from "./helpers";

test.use({ locale: "en", storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  // Chrome delivers storage events at the window in registration order, even
  // to capture listeners. Suspend delivery before the shell can see sign-out.
  await page.addInitScript(() => {
    let away = false;
    window.addEventListener("pagehide", (event) => {
      away = !event.isTrusted && event.persisted;
    });
    window.addEventListener("pageshow", () => {
      away = false;
    });
    window.addEventListener("storage", (event) => {
      if (away) event.stopImmediatePropagation();
    });
  });
  await resetChatDemo(page);
  await createRoom(page);
});

const poll = (page: Page, question: string) => page.getByRole("region", { name: question });
const answer = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}, `) });
async function ask(page: Page, question: string, answers: string[], several = false) {
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
  await dialog.getByRole("textbox", { name: "Question", exact: true }).fill(question);
  for (const [index, text] of answers.entries()) {
    if (index > 1) await dialog.getByRole("button", { name: "Add answer", exact: true }).click();
    await dialog.getByRole("textbox", { name: `Answer ${index + 1}`, exact: true }).fill(text);
  }
  if (several) await dialog.getByRole("switch", { name: "Allow several answers" }).click();
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(poll(page, question)).toBeVisible();
}

test("a poll is asked, voted in, changed and closed, and is still there after a reload", async ({
  page,
}) => {
  await ask(page, "Where do we meet?", ["Library", "Café", "Park"]);
  await expect(poll(page, "Where do we meet?")).toContainText("Choose one");
  await answer(page, "Library").click();
  await expect(answer(page, "Library")).toHaveAccessibleName("Library, 1 vote, including yours");
  await answer(page, "Park").click();
  await expect(answer(page, "Library")).toHaveAccessibleName("Library, 0 votes");
  await expect(answer(page, "Park")).toHaveAttribute("aria-pressed", "true");

  const viewVotes = page.getByRole("button", { name: "View votes", exact: true });
  await viewVotes.click();
  const votes = page.getByRole("dialog", { name: "Votes", exact: true });
  await expect(votes.getByRole("region", { name: /^Park/ }).getByRole("listitem")).toHaveText([
    /You$/,
  ]);
  await page.keyboard.press("Escape");
  await expect(votes).toBeHidden();
  await expect(viewVotes).toBeFocused();

  // The tick is optimistic. Reload only once both changes have been saved.
  const close = page.getByRole("button", { name: "Close poll", exact: true });
  await expect(close).toBeEnabled();
  await page.reload();
  await expect(answer(page, "Park")).toBeVisible({ timeout: 15_000 });
  await expect(answer(page, "Park")).toHaveAttribute("aria-pressed", "true");
  await expect(answer(page, "Library")).toHaveAccessibleName("Library, 0 votes");
  // The same answer again takes the vote back.
  await answer(page, "Park").click();
  await expect(poll(page, "Where do we meet?")).toContainText("No votes yet");

  await close.click();
  await expect(poll(page, "Where do we meet?")).toContainText("Poll closed");
  await expect(answer(page, "Park")).toBeDisabled();
  await page.reload();
  await expect(poll(page, "Where do we meet?")).toContainText("Poll closed");
  await expect(poll(page, "Where do we meet?")).toContainText("No votes yet");
  await expect(answer(page, "Park")).toBeDisabled();
  await expect(close).toHaveCount(0);
});

test("several answers can be chosen where the poll allows it", async ({ page }) => {
  await ask(page, "What do you bring?", ["Bread", "Cheese"], true);
  await answer(page, "Bread").click();
  await answer(page, "Cheese").click();
  await expect(answer(page, "Bread")).toHaveAttribute("aria-pressed", "true");
  await expect(answer(page, "Cheese")).toHaveAttribute("aria-pressed", "true");
  await expect(poll(page, "What do you bring?")).toContainText("1 person voted");
  await page.getByRole("button", { name: "Close poll", exact: true }).click();
  await expect(poll(page, "What do you bring?")).toContainText("Poll closed");
  await page.reload();
  await expect(poll(page, "What do you bring?")).toContainText("1 person voted");
  for (const name of ["Bread", "Cheese"]) {
    await expect(answer(page, name)).toHaveAttribute("aria-pressed", "true");
    await expect(answer(page, name)).toBeDisabled();
  }
});

test("a poll that is not complete says what is missing, and keeps what was written", async ({
  page,
}) => {
  const words = page.getByRole("textbox", { name: "Message", exact: true });
  const opener = page.getByRole("button", { name: "Create poll", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
  await dialog.getByRole("textbox", { name: "Question", exact: true }).fill("Tea?");
  await dialog.getByRole("textbox", { name: "Answer 1", exact: true }).fill("Yes");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText("Give at least two answers.");
  const missing = dialog.getByRole("textbox", { name: "Answer 2", exact: true });
  await expect(missing).toBeFocused();
  await expect(missing).toHaveAccessibleDescription("Give at least two answers.");
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(words).toHaveValue("");
  await opener.press("Enter");
  await expect(dialog.getByRole("textbox", { name: "Question", exact: true })).toHaveValue("Tea?");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(dialog.getByRole("textbox", { name: "Answer 1", exact: true })).toHaveValue("Yes");
  await page.reload();
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Question", exact: true })).toHaveValue("Tea?");
  await expect(dialog.getByRole("textbox", { name: "Answer 1", exact: true })).toHaveValue("Yes");
  await dialog.getByRole("textbox", { name: "Answer 2", exact: true }).fill("No");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(poll(page, "Tea?")).toBeVisible();
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  await expect(dialog.getByRole("textbox", { name: "Question", exact: true })).toHaveValue("");
  await expect(dialog.getByRole("textbox", { name: "Answer 1", exact: true })).toHaveValue("");
});

async function holdPoll(page: Page, lock: string) {
  await page.evaluate(
    (name) =>
      new Promise<void>((entered) => {
        void navigator.locks.request(
          name,
          () =>
            new Promise<void>((release) => {
              window.addEventListener("release-poll", () => release(), { once: true });
              entered();
            }),
        );
      }),
    lock,
  );
}

async function expectWaiting(page: Page, lock: string) {
  await expect
    .poll(() =>
      page.evaluate(
        async (name) =>
          (await navigator.locks.query()).pending?.some((entry) => entry.name === name),
        lock,
      ),
    )
    .toBe(true);
}

async function releasePoll(page: Page, lock: string) {
  await page.evaluate(async (name) => {
    window.dispatchEvent(new Event("release-poll"));
    // Take the lock once ourselves, after all the pending edits have had their turn.
    await navigator.locks.request(name, () => {});
  }, lock);
}

async function signOutWithOneMessage(page: Page) {
  if (onPhone(page)) await backToList(page);
  await page
    .getByRole("button", { name: "Account: Alice Wilder", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog", { name: "Account menu", exact: true })
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  await expect(page.getByText(/1 unsent Chat message is still waiting/)).toBeVisible();
}

function pollLock(page: Page) {
  const room = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
  return `solid-suite:chat:v1:draft:${JSON.stringify([DEMO_WEBID, `${room}#poll`])}`;
}

const newDrafts = (page: Page, lock: string) =>
  page.evaluate(
    (name) =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith(`${name.slice(0, -1)},null,`))
        .map((key) => localStorage.getItem(key)),
    lock,
  );

async function waitingPoll(page: Page, writer: Page) {
  const lock = pollLock(page);
  const markers = () =>
    page.evaluate(
      (name) => Object.keys(localStorage).filter((key) => key.startsWith(`${name.slice(0, -1)},`)),
      lock,
    );
  const draft = () => page.evaluate((name) => localStorage.getItem(name), lock);
  await holdPoll(page, lock);
  await writer.goto(page.url());
  await writer.getByRole("button", { name: "Create poll", exact: true }).click();
  await writer.getByRole("textbox", { name: "Question", exact: true }).fill("Anyone coming?");
  await expectWaiting(page, lock);
  await expect.poll(markers).toHaveLength(1);
  expect(await draft()).toBeNull();
  return { lock, markers, draft };
}

async function signBackIn(page: Page, address: string) {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page.goto(address);
}

test("closing a tab waiting to save a poll leaves only the real message at sign-out", async ({
  page,
  context,
}) => {
  const address = page.url();
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Keep this message");
  const writer = await context.newPage();
  const { lock, markers, draft } = await waitingPoll(page, writer);
  await writer.close();
  await page.bringToFront();
  await releasePoll(page, lock);
  await signOutWithOneMessage(page);
  await expect.poll(markers).toHaveLength(0);
  expect(await draft()).toBeNull();
  await signBackIn(page, address);
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(
    "Keep this message",
  );
});

test("the sign-out notice goes away when a closed tab's poll lock clears", async ({
  page,
  context,
}) => {
  const writer = await context.newPage();
  const { lock, markers, draft } = await waitingPoll(page, writer);
  await writer.close();
  await page.bringToFront();
  await signOutWithOneMessage(page);
  await expect.poll(markers).toHaveLength(1);
  await releasePoll(page, lock);
  await expect.poll(markers).toHaveLength(0);
  expect(await draft()).toBeNull();
  await expect(page.getByText(/unsent Chat message/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Discard", exact: true })).toHaveCount(0);
});

test("Discard in another tab cancels the first poll edit and keeps a new draft after sign-in", async ({
  page,
  context,
}) => {
  const address = page.url();
  const writer = await context.newPage();
  const { lock, markers, draft } = await waitingPoll(page, writer);
  await page.bringToFront();
  await signOutWithOneMessage(page);
  await expect.poll(markers).toHaveLength(1);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect.poll(markers).toHaveLength(0);
  await releasePoll(page, lock);
  expect(await draft()).toBeNull();
  await writer.close();
  await signBackIn(page, address);
  const open = page.getByRole("button", { name: "Create poll", exact: true });
  const question = page.getByRole("textbox", { name: "Question", exact: true });
  await open.click();
  await expect(question).toHaveValue("");
  await question.fill("A new question");
  await expect
    .poll(() => newDrafts(page, lock))
    .toEqual([expect.stringContaining("A new question")]);
  expect(await draft()).toBeNull();
  await page.reload();
  await open.click();
  await expect(question).toHaveValue("A new question");
});

test("Discard at sign-out also removes a poll edit still waiting for its lock", async ({
  page,
}) => {
  const room = page.url();
  const open = page.getByRole("button", { name: "Create poll", exact: true });
  const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
  const question = dialog.getByLabel("Question", { exact: true });
  await open.click();
  await question.fill("Lunch?");
  const draft = () =>
    page.evaluate(() =>
      Object.keys(localStorage).find(
        (key) => key.startsWith("solid-suite:chat:v1:draft:") && key.endsWith('/#poll"]'),
      ),
    );
  await expect.poll(draft).toBeTruthy();
  const lock = await draft();
  if (!lock) throw new Error("Missing poll draft");
  await holdPoll(page, lock);
  await question.fill("Private question");
  await expectWaiting(page, lock);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await signOutWithOneMessage(page);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect.poll(draft).toBeUndefined();
  await releasePoll(page, lock);
  expect(await draft()).toBeUndefined();
  await signBackIn(page, room);
  await open.click();
  await expect(question).toHaveValue("");
});

async function fillPoll(page: Page) {
  await page.getByRole("button", { name: "Create poll", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
  await dialog.getByLabel("Question", { exact: true }).fill("Private question?");
  await dialog.getByLabel("Answer 1", { exact: true }).fill("Yes");
  await dialog.getByLabel("Answer 2", { exact: true }).fill("No");
  return dialog;
}

// Model a suspended editor that misses storage events while another tab signs
// out and back in. The account menu, storage, locks and demo pod are real.
async function discardWhileAway(editor: Page, other: Page, lock: string) {
  const address = editor.url();
  await editor.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
  );
  await other.goto(address);
  await expect(other.getByRole("button", { name: "Create poll", exact: true })).toBeVisible();
  await signOutWithOneMessage(other);
  await other.getByRole("button", { name: "Discard", exact: true }).click();
  await expect
    .poll(() =>
      other.evaluate(
        (name) => Object.keys(localStorage).filter((key) => key.startsWith(name.slice(0, -1))),
        lock,
      ),
    )
    .toEqual([]);
  await signBackIn(other, address);
}

async function restoreEditor(page: Page) {
  await page.bringToFront();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
}

test("Discard stops a waiting Create even after the account signs back in", async ({
  page,
  context,
}) => {
  const lock = pollLock(page);
  const editor = await fillPoll(page);
  const other = await context.newPage();
  await holdPoll(page, lock);
  try {
    await editor.getByRole("button", { name: "Create", exact: true }).click();
    await expect(editor.getByRole("button", { name: "Creating…" })).toBeDisabled();
    await expectWaiting(page, lock);
    await discardWhileAway(page, other, lock);
    await restoreEditor(page);
  } finally {
    await releasePoll(page, lock);
    await other.close();
  }
  await expect(editor.getByRole("button", { name: "Create", exact: true })).toBeEnabled();
  await expect(editor.getByLabel("Question", { exact: true })).toHaveValue("");
  await page.reload();
  await expect(page.getByRole("button", { name: "Create poll", exact: true })).toBeVisible();
  await expect(page.getByRole("log", { name: "Messages", exact: true })).toBeVisible();
  await expect(poll(page, "Private question?")).toHaveCount(0);
});

test("a restored editor loads the new poll before changing an answer", async ({
  page,
  context,
}) => {
  const lock = pollLock(page);
  const editor = await fillPoll(page);
  const other = await context.newPage();
  try {
    await discardWhileAway(page, other, lock);
    await other.getByRole("button", { name: "Create poll", exact: true }).click();
    await other.getByLabel("Question", { exact: true }).fill("Where next?");
    await other.getByLabel("Answer 1", { exact: true }).fill("Leeds");
    await expect.poll(() => newDrafts(other, lock)).toEqual([expect.stringContaining("Leeds")]);
    await restoreEditor(page);
    await expect(editor.getByLabel("Question", { exact: true })).toHaveValue("Where next?");
    await expect(editor.getByLabel("Answer 2", { exact: true })).toHaveValue("");
    await editor.getByLabel("Answer 2", { exact: true }).fill("York");
    await expect.poll(() => newDrafts(page, lock)).toEqual([expect.stringContaining("York")]);
    await other.reload();
    await other.getByRole("button", { name: "Create poll", exact: true }).click();
    await expect(other.getByLabel("Question", { exact: true })).toHaveValue("Where next?");
    await expect(other.getByLabel("Answer 1", { exact: true })).toHaveValue("Leeds");
    await expect(other.getByLabel("Answer 2", { exact: true })).toHaveValue("York");
  } finally {
    await other.close();
  }
});

test("a full device keeps the answers and waits to save before posting", async ({ page }) => {
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("solid-suite:chat:v1:draft:"))
        throw new DOMException("Full", "QuotaExceededError");
      set.call(this, key, value);
    };
    window.addEventListener(
      "free-space",
      () => {
        Storage.prototype.setItem = set;
      },
      { once: true },
    );
  });
  const dialog = await fillPoll(page);
  const create = dialog.getByRole("button", { name: "Create", exact: true });
  await expect(dialog.getByRole("alert")).toContainText("Couldn't save this poll");
  await create.click();
  await expect(create).toBeEnabled();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't save this poll");
  await expect(dialog.getByLabel("Answer 2", { exact: true })).toHaveValue("No");
  await expect(poll(page, "Private question?")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("free-space")));
  await create.click();
  await expect(dialog).toBeHidden();
  await expect(poll(page, "Private question?")).toBeVisible();
  await page.reload();
  await expect(poll(page, "Private question?")).toHaveCount(1);
});

test("sending a poll leaves a newer draft in a second tab after reload", async ({
  page,
  context,
}) => {
  const openDraft = async (tab: Page) => {
    await tab.getByRole("button", { name: "Create poll", exact: true }).click();
    return tab.getByRole("dialog", { name: "Create poll", exact: true });
  };
  const first = await openDraft(page);
  await first.getByLabel("Question", { exact: true }).fill("Lunch?");
  await first.getByLabel("Answer 1", { exact: true }).fill("Pizza");
  await first.getByLabel("Answer 2", { exact: true }).fill("Soup");
  const other = await context.newPage();
  try {
    await other.goto(page.url());
    const second = await openDraft(other);
    await expect(second.getByLabel("Answer 2", { exact: true })).toHaveValue("Soup");
    await second.getByLabel("Question", { exact: true }).fill("Dinner?");
    await second.getByLabel("Answer 1", { exact: true }).fill("Pasta");
    await page.bringToFront();
    await expect(first.getByLabel("Question", { exact: true })).toHaveValue("Lunch?");
    await first.getByRole("button", { name: "Create", exact: true }).click();
    await expect(first).toBeHidden();
    await expect(poll(page, "Lunch?")).toBeVisible();
    await other.bringToFront();
    await other.reload();
    const saved = await openDraft(other);
    await expect(saved.getByLabel("Question", { exact: true })).toHaveValue("Dinner?");
    await expect(saved.getByLabel("Answer 1", { exact: true })).toHaveValue("Pasta");
    await expect(saved.getByLabel("Answer 2", { exact: true })).toHaveValue("Soup");
  } finally {
    await other.close();
  }
});

test("a poll has no Edit, can be deleted, and passes the accessibility checks", async ({
  page,
}) => {
  await ask(page, "Red or blue?", ["Red", "Blue"]);
  await answer(page, "Red").click();
  const { violations } = await new AxeBuilder({ page }).include(".chat-poll").analyze();
  expect(violations).toEqual([]);
  const article = page.getByRole("article").filter({ has: poll(page, "Red or blue?") });
  await article.hover();
  await article.getByRole("button", { name: "Message actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Edit", exact: true })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("This can't be undone.");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Delete/ })
    .click();
  const deleted = page.getByRole("article").getByText("Message deleted", { exact: true });
  await expect(deleted).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Message deleted" })).toHaveCount(1);
  await expect(poll(page, "Red or blue?")).toHaveCount(0);
  await page.reload();
  await expect(deleted).toBeVisible();
  await expect(poll(page, "Red or blue?")).toHaveCount(0);
});

test.describe("Phone keyboard", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("the last answer and Create fit above the keyboard without losing a message draft", async ({
    page,
  }) => {
    const message = page.getByRole("textbox", { name: "Message", exact: true });
    await message.fill("Keep this message");
    await page.getByRole("button", { name: "Create poll", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Create poll", exact: true });
    const question = dialog.getByRole("textbox", { name: "Question", exact: true });
    const create = dialog.getByRole("button", { name: "Create", exact: true });
    await question.fill("Which table?");
    await keyboardOverlay(page);
    await aboveKeyboard(question);
    await aboveKeyboard(create);
    for (let i = 1; i <= 10; i++) {
      if (i > 2) await dialog.getByRole("button", { name: "Add answer", exact: true }).tap();
      const field = dialog.getByRole("textbox", { name: `Answer ${i}`, exact: true });
      await field.fill(`Table ${i}`);
      await aboveKeyboard(field);
      await aboveKeyboard(create);
    }
    await create.tap();
    await expect(dialog).toBeHidden();
    await expect(answer(page, "Table 10")).toBeVisible();
    await expect(message).toHaveValue("Keep this message");
  });
});
