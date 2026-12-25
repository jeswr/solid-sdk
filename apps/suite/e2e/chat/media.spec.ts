// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send, toggleDetails } from "./helpers";

// Voice messages, pictures, sound and video in a conversation. Chromium's own test microphone
// beeps once a second, so what is recorded here is a real file that a real player reads.
const executablePath = process.env.SUITE_E2E_CHROMIUM;
test.use({
  locale: "en",
  permissions: ["microphone"],
  launchOptions: {
    ...(executablePath ? { executablePath } : {}),
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
/** Pictures of different shapes, drawn by the page so that each is a real file. */
async function attachPictures(page: Page, names: string[]) {
  const pictures = await page.evaluate(
    (all) =>
      all.map((_, index) => {
        const canvas = document.createElement("canvas");
        canvas.width = 300 + index * 60;
        canvas.height = 400 - index * 40;
        const context = canvas.getContext("2d") as CanvasRenderingContext2D;
        context.fillStyle = ["teal", "tomato", "olive", "navy"][index % 4] as string;
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png").split(",")[1] as string;
      }),
    names,
  );
  await page.locator(".chat-composer input[type=file]").setInputFiles(
    names.map((name, index) => ({
      name,
      mimeType: "image/png",
      buffer: Buffer.from(pictures[index] as string, "base64"),
    })),
  );
  await expect(
    page.getByRole("list", { name: "Attached files" }).getByRole("listitem"),
  ).toHaveCount(names.length);
}
const viewer = (page: Page) => page.getByRole("dialog");

test("a voice message is recorded, sent at once and played back with its length", async ({
  page,
}) => {
  await createRoom(page, "Voices");
  await page.getByRole("button", { name: "Record a voice message", exact: true }).click();
  const timer = page.getByRole("timer", { name: "Recorded" });
  await expect(timer).toHaveText("0:02", { timeout: 10_000 });
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeHidden();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Pause recording", exact: true }).click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continue recording", exact: true }).click();
  await page.getByRole("button", { name: "Send voice message", exact: true }).click();
  const note = page.getByRole("article").getByRole("group", { name: "Voice message" });
  await expect(note).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
  const height = (await note.boundingBox())?.height;
  await note.getByRole("button", { name: "Play Voice message", exact: true }).click();
  // A browser's recording does not say how long it is: the player finds out.
  await expect(note).toContainText(/\/ 0:0[2-9]/);
  await expect(note.getByRole("slider")).toBeEnabled();
  expect((await note.boundingBox())?.height).toBe(height);
  await note.getByRole("button", { name: "Playback speed 1×", exact: true }).click();
  await expect(
    note.getByRole("button", { name: "Playback speed 1.5×", exact: true }),
  ).toBeVisible();
  await note.getByRole("slider").focus();
  await page.keyboard.press("End");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("what was said can be heard before it is sent, and added to", async ({ page }) => {
  await createRoom(page, "Heard first");
  await page.getByRole("button", { name: "Record a voice message", exact: true }).click();
  await expect(page.getByRole("timer", { name: "Recorded" })).toHaveText("0:02", {
    timeout: 10_000,
  });
  await page.getByRole("button", { name: "Pause recording", exact: true }).click();
  const recording = page.getByRole("group", { name: "Your recording", exact: true });
  await expect(recording).toBeVisible();
  await expect(page.getByRole("timer", { name: "Recorded" })).toBeHidden();
  await expect(page.getByRole("article")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await recording.getByRole("button", { name: "Play your recording", exact: true }).click();
  const place = recording.getByRole("slider", { name: "Position in your recording", exact: true });
  await expect.poll(async () => Number(await place.inputValue())).toBeGreaterThan(0.5);
  // To the end, and it is ready to be heard again.
  await expect(
    recording.getByRole("button", { name: "Play your recording", exact: true }),
  ).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => Number(await place.inputValue())).toBe(0);
  await place.focus();
  await page.keyboard.press("ArrowRight");
  await expect(place).toHaveAttribute("aria-valuetext", /^1 second of /);
  await recording.getByRole("button", { name: "Play your recording", exact: true }).click();
  await expect.poll(async () => Number(await place.inputValue())).toBeGreaterThan(1.2);

  await page.getByRole("button", { name: "Continue recording", exact: true }).click();
  await expect(recording).toBeHidden();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("timer", { name: "Recorded" })).toHaveText(/^0:0[4-9]$/, {
    timeout: 10_000,
  });
  await page.getByRole("button", { name: "Send voice message", exact: true }).click();
  const note = page.getByRole("article").getByRole("group", { name: "Voice message" });
  await note.getByRole("button", { name: "Play Voice message", exact: true }).click();
  // Both parts are in it.
  await expect(note).toContainText(/\/ 0:(?:0[4-9]|1\d)/);
});

test("the bar of a paused recording fits the smallest phone", async ({ page }) => {
  await createRoom(page, "Small");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole("button", { name: "Record a voice message", exact: true }).click();
  await expect(page.getByRole("timer", { name: "Recorded" })).toHaveText("0:01");
  await expect(page.getByRole("timer", { name: "Recorded" })).toHaveText("0:02");
  await page.getByRole("button", { name: "Pause recording", exact: true }).click();
  for (const name of [
    "Cancel voice message",
    "Play your recording",
    "Continue recording",
    "Send voice message",
  ])
    await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  const position = page.getByRole("slider", { name: "Position in your recording" });
  await expect(position).toBeInViewport({ ratio: 1 });
  const slider = await position.boundingBox();
  expect(slider?.width).toBeGreaterThan(48);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Play your recording", exact: true }).click();
  await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(0);
  expect((await position.boundingBox())?.width).toBeGreaterThan(120);
  await expect(position).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Cancel voice message", exact: true }).click();
  await expect(page.getByRole("group", { name: "Your recording" })).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("a recording that is cancelled is never sent, and typing goes on", async ({ page }) => {
  await createRoom(page, "Second thoughts");
  await page.getByRole("button", { name: "Record a voice message", exact: true }).click();
  await expect(page.getByRole("timer", { name: "Recorded" })).toHaveText("0:01");
  await page.getByRole("button", { name: "Cancel voice message", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Record a voice message", exact: true }),
  ).toBeFocused();
  await send(page, "Never mind");
  await expect(page.getByRole("article")).toHaveCount(1);
});

test("a refused microphone says how to allow it, and leaves the message field alone", async ({
  page,
}) => {
  await createRoom(page, "Refused");
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  await page.getByRole("button", { name: "Record a voice message", exact: true }).click();
  await expect(page.getByText(/^Chat can't use your microphone\./)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
});

test("several pictures make one grid, and open full screen one after another", async ({ page }) => {
  await createRoom(page, "Pictures");
  await attachPictures(page, ["one.png"]);
  // Before it is sent it shows as itself.
  await expect(page.locator(".chat-composer img")).toBeVisible();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await attachPictures(page, ["two.png", "three.png", "four.png", "five.png", "six.png"]);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const last = page.getByRole("button", { name: "Open image five.png, and 1 more", exact: true });
  await expect(last).toBeVisible();
  await expect(page.locator('.chat-pictures[data-count="4"]').getByRole("button")).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await last.click();
  await expect(viewer(page).getByRole("img", { name: "five.png", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer(page).getByRole("img", { name: "six.png", exact: true })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(viewer(page).getByRole("img", { name: "one.png", exact: true })).toBeVisible();
  await viewer(page).getByRole("button", { name: "Next", exact: true }).click();
  await expect(viewer(page).getByRole("img", { name: "two.png", exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const saved = page.waitForEvent("download");
  await viewer(page).getByRole("link", { name: "Download", exact: true }).click();
  expect((await saved).suggestedFilename()).toBe("two.png");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toBeHidden();
  await expect(last).toBeFocused();
});

test("the details show what was shared, and one's own picture can be deleted there", async ({
  page,
}) => {
  await createRoom(page, "Shared");
  await send(page, "Seeds: https://example.org/seeds");
  await attachPictures(page, ["beds.png", "shed.png"]);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open image shed.png", exact: true }),
  ).toBeVisible();
  await toggleDetails(page);
  const details = page.locator(".chat-details");
  await expect(details.getByRole("heading", { name: "Photos and videos" })).toBeVisible();
  await expect(details.getByRole("link", { name: "example.org/seeds" })).toBeVisible();
  await details.getByRole("button", { name: "Open image beds.png", exact: true }).click();
  await viewer(page).getByRole("button", { name: "Delete beds.png", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("This can't be undone.");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("File deleted", { exact: true })).toBeVisible();
  await expect(viewer(page).last()).toContainText("shed.png");
  await page.keyboard.press("Escape");
  await expect(
    details.getByRole("button", { name: "Open image beds.png", exact: true }),
  ).toHaveCount(0);
});
