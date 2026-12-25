// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { agentScreenshot, openAgent } from "./helpers";

const box = (page: Page) => page.getByRole("textbox", { name: "Message your agent" });
const log = (page: Page) => page.getByRole("log");
const waiting = (page: Page) => page.getByRole("list", { name: "Files to send" });
const choose = (page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) =>
  page.getByLabel("Choose pictures or files").setInputFiles(files);
const text = (name: string, words = "Milk, eggs") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(words),
});
/** What the picker, the clipboard and a drag all bring: a real picture, larger than is needed. */
const picture = (page: Page, name = "Garden plan.png") =>
  page.evaluate(async (called) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 2000 });
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    pen.fillStyle = "seagreen";
    pen.fillRect(0, 0, 3000, 2000);
    pen.fillStyle = "white";
    pen.font = "300px sans-serif";
    pen.fillText("Garden plan", 500, 1000);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made as Blob)));
    const bytes = [...new Uint8Array(await blob.arrayBuffer())];
    return { name: called, bytes };
  }, name);
/** Give the page files as a paste or a drop does. */
const bring = (page: Page, how: "paste" | "drop", file: { name: string; bytes: number[] }) =>
  page.getByRole("textbox", { name: "Message your agent" }).evaluate(
    (field, { how, file }) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: "image/png" }));
      const options = { bubbles: true, cancelable: true };
      if (how === "drop")
        field.dispatchEvent(new DragEvent("dragover", { ...options, dataTransfer: data }));
      const event =
        how === "drop"
          ? new DragEvent("drop", { ...options, dataTransfer: data })
          : new ClipboardEvent("paste", { ...options, clipboardData: data });
      field.dispatchEvent(event);
    },
    { how, file },
  );

test("choose a picture and a file, send them, open them and find them again", async ({
  page,
}, info) => {
  await openAgent(page, "chat?new=1");
  const garden = await picture(page);
  await choose(page, [
    { name: garden.name, mimeType: "image/png", buffer: Buffer.from(garden.bytes) },
    text("Shopping list.txt"),
  ]);
  await expect(waiting(page).getByRole("listitem")).toHaveCount(2);
  await expect(waiting(page).locator("img")).toBeVisible();
  await box(page).fill("Does this fit the budget?");
  await agentScreenshot(page, info, "files-ready");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(waiting(page)).toBeHidden();

  // Drawn again, it is smaller and has a name to match.
  const open = log(page).getByRole("button", { name: "Open Garden plan.webp" });
  await expect(open.locator("img")).toBeVisible();
  await expect(log(page).getByText("Sending…")).toBeHidden();
  await expect(page).toHaveURL(/\/agent\/chat\/c\//);
  await agentScreenshot(page, info, "files-sent");

  // What is shown after a reload comes from the pod.
  await page.reload();
  await expect(open.locator("img")).toBeVisible();
  expect(
    await open.locator("img").evaluate((image) => (image as HTMLImageElement).naturalWidth),
  ).toBe(2000);
  await open.click();
  const large = page.getByRole("dialog", { name: "Garden plan.webp" });
  await expect(large.getByRole("img", { name: "Garden plan.webp" })).toBeVisible();
  await agentScreenshot(page, info, "files-open");
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  const saved = page.waitForEvent("download");
  await log(page).getByRole("button", { name: "Save Shopping list.txt" }).click();
  expect((await saved).suggestedFilename()).toBe("Shopping list.txt");
});

test("paste a picture and send it without words, then ask again with the same one", async ({
  page,
}) => {
  await openAgent(page, "chat?new=1");
  const send = page.getByRole("button", { name: "Send message", exact: true });
  await expect(send).toBeDisabled();
  await box(page).focus();
  await bring(page, "paste", await picture(page, "image.png"));
  await expect(waiting(page).getByText("image.webp")).toBeVisible();
  await page.keyboard.press("Enter");
  const shown = log(page).getByRole("button", { name: "Open image.webp" });
  await expect(shown.locator("img")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "image.webp" })).toBeVisible();
  await expect(log(page).getByText("Sending…")).toBeHidden();
  // The arrow brings it back, as it does words.
  await box(page).press("ArrowUp");
  await expect(waiting(page).getByText("image.webp")).toBeVisible();
  await box(page).fill("What is this?");
  await send.click();
  await expect(shown).toHaveCount(2);
  await expect(shown.last().locator("img")).toBeVisible();
});

test("drop a picture anywhere on the conversation, and take it away again", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  await box(page).fill("Keep these words");
  await bring(page, "drop", await picture(page));
  await expect(page.getByText("Drop to add to your message")).toBeHidden();
  await waiting(page).getByRole("button", { name: "Remove Garden plan.webp" }).click();
  await expect(waiting(page)).toBeHidden();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("Keep these words");
});

test("says what it can't take, and takes five at most", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  await choose(page, [
    { name: "letter.docx", mimeType: "application/msword", buffer: Buffer.from([0x50, 0x4b, 3]) },
  ]);
  await expect(page.getByText("Your agent can't read “letter.docx”.")).toBeVisible();
  await expect(waiting(page)).toBeHidden();
  await choose(
    page,
    [1, 2, 3, 4, 5, 6].map((n) => text(`${n}.txt`)),
  );
  await expect(page.getByText("A message can bring 5 files.").first()).toBeVisible();
  await expect(waiting(page).getByRole("listitem")).toHaveCount(5);
  await box(page).fill("/remember all of this");
  await box(page).press("Enter");
  await expect(page.getByText("Your agent remembers words only.")).toBeVisible();
  await expect(box(page)).toHaveValue("/remember all of this");
});

test("deleting the conversation deletes its files", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  await choose(page, [text("secret.txt")]);
  await box(page).fill("Read this");
  await box(page).press("Enter");
  await expect(log(page).getByRole("button", { name: "Save secret.txt" })).toBeVisible();
  await expect(log(page).getByText("Sending…")).toBeHidden();
  const names = () =>
    page.evaluate(() =>
      (window.__suiteDemoPod?.snapshot().resources ?? [])
        .map(([url]) => url)
        .filter((url) => url.includes("secret.txt")),
    );
  expect(await names()).toHaveLength(1);
  if ((page.viewportSize()?.width ?? 0) < 1024)
    await page.getByRole("link", { name: "All conversations" }).click();
  await page.getByRole("button", { name: /Options for .*Read this/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("button", { name: /^Delete/ })
    .last()
    .click();
  await expect.poll(names).toEqual([]);
});

test("speak a message, on a device that can turn speech into words by itself", async ({ page }) => {
  // No test machine has a microphone and a speech model, so the browser's part is played here.
  await page.addInitScript(() => {
    class Speech extends EventTarget {
      static available = async (asked: { processLocally: boolean }) =>
        asked.processLocally ? "available" : "unavailable";
      get processLocally() {
        return true;
      }
      set processLocally(_: boolean) {}
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start() {
        Object.assign(window, {
          hear: (transcript: string) =>
            this.onresult?.({ results: [{ isFinal: true, 0: { transcript } }] }),
        });
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Speech, webkitSpeechRecognition: Speech });
  });
  await openAgent(page, "chat?new=1");
  await box(page).fill("Hello.");
  await page.getByRole("button", { name: "Speak your message" }).click();
  await expect(page.getByText("Listening…")).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { hear(words: string): void }).hear("What is on this week?"),
  );
  await expect(box(page)).toHaveValue("Hello. What is on this week?");
  await expect(box(page)).toBeFocused();
  await expect(page.getByText("Listening…")).toBeHidden();
  // Nothing said is no message, and says so.
  await page.getByRole("button", { name: "Speak your message" }).click();
  await page.getByRole("button", { name: "Stop listening" }).click();
  await expect(page.getByText("No speech captured. Try again or type your message.")).toBeVisible();
});
