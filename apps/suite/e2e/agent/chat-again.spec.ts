// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { agentScreenshot } from "./helpers";

// The demo's own agent answers here. The other agent specs play the agent themselves.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

/** Browsers under test bring no voices, so these stand in. What was said is kept on the page. */
async function giveVoices(page: Page, voices: { lang: string; localService: boolean }[]) {
  await page.addInitScript((known) => {
    const said: { text: string; lang: string }[] = [];
    const engine = {
      onvoiceschanged: null,
      getVoices: () => known.map((voice) => ({ ...voice, default: false, name: voice.lang })),
      speak: (one: { text: string; lang: string }) => said.push({ text: one.text, lang: one.lang }),
      cancel: () => said.push({ text: "(stopped)", lang: "" }),
    };
    Object.defineProperty(window, "speechSynthesis", { value: engine, configurable: true });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        lang = "";
        voice = null;
        constructor(readonly text: string) {}
      },
      configurable: true,
    });
    Object.assign(window, { said });
  }, voices);
}
const said = (page: Page) =>
  page.evaluate(() => (window as unknown as { said: { text: string; lang: string }[] }).said);
async function askInNew(page: Page, words: string) {
  await page.goto("/agent/chat?new=1");
  const box = page.getByRole("textbox", { name: "Message your agent" });
  await box.fill(words);
  await box.press("Enter");
  await expect(page.getByRole("log").getByRole("button", { name: "Copy message" })).toHaveCount(2);
}

test("an answer is read aloud with the device's own voice, and stops when asked", async ({
  page,
}, info) => {
  await giveVoices(page, [
    { lang: "en-US", localService: false },
    { lang: "en-GB", localService: true },
  ]);
  await askInNew(page, "What can you do?");
  const log = page.getByRole("log");
  // The owner's own message has no such button.
  await expect(log.getByRole("button", { name: "Read aloud" })).toHaveCount(1);
  await log.getByRole("button", { name: "Read aloud" }).click();
  const stop = log.getByRole("button", { name: "Stop reading" });
  await expect(stop).toBeFocused();
  const first = await said(page);
  expect(first).toHaveLength(1);
  expect(first[0]?.lang).toBe("en-GB");
  expect(first[0]?.text).not.toBe("");
  await agentScreenshot(page, info, "chat-reading");
  await stop.click();
  await expect(log.getByRole("button", { name: "Read aloud" })).toBeFocused();
  expect((await said(page)).at(-1)?.text).toBe("(stopped)");
  // Leaving the conversation stops it too.
  await log.getByRole("button", { name: "Read aloud" }).click();
  await expect(stop).toBeVisible();
  const before = (await said(page)).length;
  await page.evaluate(() => {
    const link = document.querySelector<HTMLAnchorElement>('a[href="/agent/chat/c/welcome"]');
    link?.click();
  });
  await expect(page).toHaveURL(/\/chat\/c\/welcome/);
  await expect.poll(async () => (await said(page)).length).toBe(before + 1);
  expect((await said(page)).at(-1)?.text).toBe("(stopped)");
});

test("nothing is read aloud when every voice would send the words away", async ({ page }) => {
  await giveVoices(page, [{ lang: "en-GB", localService: false }]);
  await askInNew(page, "What can you do?");
  await expect(page.getByRole("button", { name: "Copy message" }).last()).toBeVisible();
  await expect(page.getByRole("button", { name: "Read aloud" })).toHaveCount(0);
});

test("Another answer never sends files even when the same words are in the box", async ({
  page,
}) => {
  await askInNew(page, "What can you do?");
  const box = page.getByRole("textbox", { name: "Message your agent" });
  await box.fill("Make that answer shorter.");
  await page.getByLabel("Choose pictures or files").setInputFiles({
    name: "private.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Not part of my question"),
  });
  const remove = page.getByRole("button", { name: "Remove private.txt" });
  await expect(remove).toBeVisible();
  await page.getByRole("button", { name: "Another answer" }).click();
  await page.getByRole("menuitem", { name: "Shorter" }).click();
  const log = page.getByRole("log");
  await expect(log.getByRole("button", { name: "Copy message" })).toHaveCount(4);
  await expect(log).not.toContainText("private.txt");
  await expect(box).toHaveValue("Make that answer shorter.");
  await expect(remove).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__suiteDemoPod?.snapshot().resources.some(([url]) => url.includes("private.txt")),
    ),
  ).toBe(false);
});

test("the newest answer can be asked for again, shorter or in more detail", async ({
  page,
}, info) => {
  await askInNew(page, "What can you do?");
  const log = page.getByRole("log");
  const another = log.getByRole("button", { name: "Another answer" });
  await expect(another).toHaveCount(1);
  await another.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Try again", "Shorter", "More detail"]);
  await agentScreenshot(page, info, "chat-another-answer");
  // Closing the menu gives the focus back.
  await page.keyboard.press("Escape");
  await expect(another).toBeFocused();
  const box = page.getByRole("textbox", { name: "Message your agent" });
  await box.fill("Something I am still writing");
  await another.click();
  await page.getByRole("menuitem", { name: "Shorter" }).click();
  await expect(log.getByText("Make that answer shorter.", { exact: true })).toBeVisible();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("Something I am still writing");
  await expect(log.getByText("My answers come from fixed rules", { exact: false })).toBeVisible();
  // Only the newest answer has it.
  await expect(another).toHaveCount(1);
});
