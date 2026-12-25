// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
const bring = (
  page: Page,
  how: "paste" | "drop",
  file: { name: string; bytes: number[] },
  words = "",
) =>
  page.getByRole("textbox", { name: "Message your agent" }).evaluate(
    (field, { how, file, words }) => {
      const data = new DataTransfer();
      if (words) data.items.add(words, "text/plain");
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
    { how, file, words },
  );
/** What the pod holds with this in its address. */
const inPod = (page: Page, part: string) =>
  page.evaluate(
    (part) =>
      (window.__suiteDemoPod?.snapshot().resources ?? [])
        .map(([url]) => url)
        .filter((url) => url.includes(part)),
    part,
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
  await expect(
    page.getByText("“letter.docx” is a kind of file that your agent can't read."),
  ).toBeVisible();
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

test("a photo that can't be opened isn't sent, because it may say where it was taken", async ({
  page,
}) => {
  await openAgent(page, "chat?new=1");
  const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xe1, ...Buffer.from("Exif GPS")]);
  await choose(page, [{ name: "IMG_1.jpg", mimeType: "image/jpeg", buffer }]);
  await expect(page.getByText("“IMG_1.jpg” couldn't be opened.")).toBeVisible();
  await expect(waiting(page)).toBeHidden();
});

test("a picture keeps its clear background", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  const bytes = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 40 });
    canvas.getContext("2d")?.fillRect(0, 0, 10, 10);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made as Blob)));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  await bring(page, "paste", { name: "logo.png", bytes });
  const image = waiting(page).locator("img");
  await expect(image).toBeVisible();
  const clear = await image.evaluate((shown) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 40 });
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    pen.drawImage(shown as HTMLImageElement, 0, 0);
    return pen.getImageData(30, 30, 1, 1).data[3];
  });
  expect(clear).toBe(0);
});

test("a file copied from a folder is a file, and copied words stay words", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  const file = await picture(page, "plan.png");
  await bring(page, "paste", file, "plan.png");
  await expect(waiting(page).getByRole("listitem")).toHaveCount(1);
  await bring(page, "paste", file, "Some words from a document");
  await expect(page.getByText("Getting a file ready…")).toHaveCount(0);
  await expect(waiting(page).getByRole("listitem")).toHaveCount(1);
});

test("a file dropped beside the conversation doesn't open in place of the app", async ({
  page,
}) => {
  await openAgent(page, "chat?new=1");
  const refused = await page.evaluate(() =>
    ["dragover", "drop"].map((type) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["x"], "x.txt"));
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  );
  expect(refused).toEqual([true, true]);
  await expect(waiting(page)).toBeHidden();
});

test("a file taken out of a message that failed leaves the pod too", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod as unknown as { fetch: typeof fetch };
    const real = pod.fetch;
    pod.fetch = async (input, init) =>
      init?.method === "PUT" && /\/conversations\/.*\/0\.ttl$/.test(String(input))
        ? new Response(null, { status: 507 })
        : real(input, init);
  });
  await choose(page, [text("payslip.txt")]);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText("Your pod is full, so this wasn't sent.")).toBeVisible();
  const [left] = await inPod(page, "payslip.txt");
  expect(left).toBeTruthy();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await waiting(page).getByRole("button", { name: "Remove payslip.txt" }).click();
  const conversation = (left as string).replace(/files\/.*$/, "");
  await expect.poll(() => inPod(page, conversation)).toEqual([]);
});

test("the box stays on the narrowest phone, with all its buttons", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openAgent(page, "chat?new=1");
  await choose(page, [text(`${"A very long name ".repeat(5)}.txt`)]);
  const row = await page.locator(".agent-composer-row").boundingBox();
  expect(row?.x).toBeGreaterThanOrEqual(8);
  expect((row?.x ?? 0) + (row?.width ?? 0)).toBeLessThanOrEqual(312);
});

test("a tablet has a way back to all conversations while writing", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await openAgent(page, "chat?new=1");
  await expect(box(page)).toBeVisible();
  const back = page.getByRole("link", { name: "All conversations", exact: true });
  await expect(back).toBeInViewport();
  await back.click();
  await expect(box(page)).toBeHidden();
  await expect(page.getByRole("link", { name: "New conversation", exact: true })).toBeVisible();
});

test("deleting the conversation deletes its files", async ({ page }) => {
  await openAgent(page, "chat?new=1");
  await choose(page, [text("secret.txt")]);
  await box(page).fill("Read this");
  await box(page).press("Enter");
  await expect(log(page).getByRole("button", { name: "Save secret.txt" })).toBeVisible();
  await expect(log(page).getByText("Sending…")).toBeHidden();
  const names = () => inPod(page, "secret.txt");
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
        const { last } = window as unknown as { last?: string };
        if (last) this.onresult?.({ results: [{ isFinal: true, 0: { transcript: last } }] });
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
  // Sent while still speaking, it waits for the last words.
  await page.getByRole("button", { name: "Speak your message" }).click();
  await page.evaluate(() => Object.assign(window, { last: "And next week?" }));
  await box(page).press("Enter");
  await expect(log(page).getByText("Hello. What is on this week? And next week?")).toBeVisible();
  await expect(box(page)).toHaveValue("");
  // When nothing more was said, what was typed goes all the same.
  await page.evaluate(() => Object.assign(window, { last: "" }));
  await box(page).fill("Only typed");
  await page.getByRole("button", { name: "Speak your message" }).click();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(log(page).getByText("Only typed")).toBeVisible();
});
