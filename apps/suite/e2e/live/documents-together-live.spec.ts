// AUTHORED-BY Claude Opus 5.6
// Two people in one document at the same moment, on the live server: how soon one sees what the
// other types, and where the other is.
import { type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { expect, settled } from "./people";
import { copiedLink, twoPeople } from "./two-people";

const people = twoPeople();
test.beforeEach(() => {
  test.slow();
  markKnownGap(test.info());
});

const body = (page: Page) => page.getByRole("textbox", { name: "Document body" });

/** Alice's new document, open on Bob's screen too. */
async function together(title: string, words: string, role: "Viewer" | "Editor" = "Editor") {
  const page = await people.alice.context.newPage();
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill(title);
  await body(page).fill(words);
  await expect(page.getByText(/^Saved/).first()).toBeVisible({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Share / });
  await people.shareWithBob(page, dialog, role);
  const link = await copiedLink(page, dialog);
  const theirs = await people.openAsBob(link);
  await expect(body(theirs)).toContainText(words);
  return { page, theirs, link };
}

const wall = () => performance.timeOrigin + performance.now();
/** When each letter was pressed on one page, and when it stood on the other. */
async function delays(from: Page, to: Page, letters: number, gap: () => number) {
  await body(from).click();
  await from.keyboard.press("ControlOrMeta+End");
  await from.waitForTimeout(300);
  const start = (await body(to).innerText()).trimEnd().length;
  await from.evaluate(`window.pressed = []; window.addEventListener("keydown", (event) => {
    if (event.key.length === 1) window.pressed.push((${wall})());
  }, true)`);
  await to.evaluate(
    `(() => {
      const root = document.querySelector('[aria-label="Document body"]');
      window.seen = [];
      new MutationObserver(() => {
        const copy = root.cloneNode(true);
        for (const other of copy.querySelectorAll(".docs-remote-cursor")) other.remove();
        const length = copy.textContent.replaceAll("\\u2060", "").trimEnd().length - ${start};
        while (window.seen.length < length) window.seen.push((${wall})());
      }).observe(root, { childList: true, subtree: true, characterData: true });
    })()`,
  );
  for (let index = 0; index < letters; index++) {
    await from.keyboard.type("abcdefghijklmnopqrstuvwxyz"[index % 26] as string);
    await from.waitForTimeout(gap());
  }
  await expect
    .poll(() => to.evaluate("window.seen.length") as Promise<number>, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(letters);
  const pressed = (await from.evaluate("window.pressed")) as number[];
  const seen = (await to.evaluate("window.seen")) as number[];
  const sorted = pressed.map((at, index) => (seen[index] as number) - at).sort((a, b) => a - b);
  const part = (share: number) =>
    Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] as number);
  return { median: part(0.5), most: part(0.95), worst: part(1) };
}

test("each edit reaches the other screen through the available connection", async () => {
  const { page, theirs } = await together("Minutes of the day", "Present.");
  await page.waitForTimeout(8_000);
  // A steady hand, and single letters with pauses between them.
  const typing = await delays(page, theirs, 60, () => 90 + Math.random() * 80);
  await page.waitForTimeout(3_000);
  const single = await delays(theirs, page, 12, () => 900 + Math.random() * 600);
  expect(typing.median).toBeGreaterThanOrEqual(0);
  expect(single.median).toBeGreaterThanOrEqual(0);
  expect(Math.max(typing.worst, single.worst)).toBeLessThan(30_000);
  console.log(`delay in ms, typing ${JSON.stringify(typing)}, single ${JSON.stringify(single)}`);
});

test("one person alone in a document asks the pod for little", async () => {
  const page = await people.alice.context.newPage();
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Diary");
  await body(page).fill("Rain.");
  await expect(page.getByText(/^Saved/).first()).toBeVisible({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/docs\/d\//);
  await settled(page);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("//pod.test/"))
      sent.push(`${request.method()} ${request.url().replace(/.*\/docs\//, "")}`);
  });
  await page.reload();
  await expect(body(page)).toContainText("Rain.");
  await page.waitForTimeout(60_000);
  const opened = sent.length;
  await body(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Then sun, and a walk by the river.", { delay: 100 });
  await page.waitForTimeout(10_000);
  console.log(`requests: open and wait ${opened}, a sentence ${sent.length - opened}`);
  expect(sent.filter((request) => request.includes("/live/"))).toEqual([]);
  expect(sent.some((request) => request.startsWith("PUT "))).toBe(true);
  if (process.env.SHOW) console.log(sent.join("\n"));
});

test("commenting access keeps the text read-only", async () => {
  const page = await people.alice.context.newPage();
  await page.goto("/docs/new");
  await body(page).fill("Please check this line");
  await expect(page.getByText(/^Saved/).first()).toBeVisible({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Share / });
  if (process.env.SUITE_CSS_ACCESS?.startsWith("acp")) {
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(people.bob.person.webId);
    await picker.press("Enter");
    await expect(dialog.getByRole("radio", { name: "Viewer" })).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Commenter" })).toHaveCount(0);
    return;
  }
  await people.shareWithBob(page, dialog, "Commenter");
  const link = await copiedLink(page, dialog);
  const reader = await people.openAsBob(link);
  await expect(body(reader)).toHaveText("Please check this line");
  await expect(body(reader)).toHaveAttribute("contenteditable", "false");
  await expect(
    reader.getByText(/^You can comment. Select some text to add a comment/),
  ).toBeVisible();
  await body(reader).selectText();
  await reader.getByRole("menuitem", { name: "Insert", exact: true }).click();
  await reader.getByRole("menuitem", { name: /^Comment/ }).click();
  const note = reader.getByRole("textbox", { name: "Add comment", exact: true });
  await note.fill("This looks right");
  await note.press("ControlOrMeta+Enter");
  await expect(note).toBeHidden();
  await page.getByRole("button", { name: "Comments, 1 open" }).click();
  await expect(page.getByText("This looks right", { exact: true })).toBeVisible();
  await expect(body(page)).toHaveText("Please check this line");
  await expect(body(reader)).toHaveAttribute("contenteditable", "false");
});

test("two writers keep the same footnotes in reading order after reopening", async () => {
  const { page, theirs } = await together("Meeting notes", "The morning session");
  const notes = (tab: Page) => tab.getByRole("textbox", { name: /^Footnote \d+$/ });
  // Start from opposite ends. Each writer may still be seeing a page with no signs at all.
  const write = async (tab: Page, edge: "Home" | "End", text: string) => {
    await body(tab).press(`ControlOrMeta+${edge}`);
    await tab.keyboard.press("Control+Alt+f");
    await expect(tab.locator('.docs-footnotes [role="textbox"]:focus')).toBeVisible();
    await tab.keyboard.insertText(text);
    await tab.keyboard.press("Escape");
    await expect(body(tab)).toBeFocused();
  };
  await Promise.all([write(page, "End", "Last bus"), write(theirs, "Home", "First train")]);
  const togetherAgain = async (tab: Page) => {
    await expect(notes(tab)).toHaveText(["First train", "Last bus"], { timeout: 30_000 });
    await expect(body(tab).locator('[role="doc-noteref"]')).toHaveCount(2);
    await expect(body(tab)).toContainText("The morning session");
  };
  await Promise.all([togetherAgain(page), togetherAgain(theirs)]);
  await Promise.all([page.reload(), theirs.reload()]);
  // Somebody else's document asks again before it is opened with his sign-in.
  await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
  await Promise.all([togetherAgain(page), togetherAgain(theirs)]);
});
