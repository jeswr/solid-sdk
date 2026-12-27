// AUTHORED-BY GPT-6.3 Astra
import type { Locator, Page } from "@playwright/test";
import { audit, capture, card, expect, openNote, searchBox, test } from "../fixtures/notes";
import { historySettled } from "../history";

// Use Chromium's synthetic audio device with the real MediaRecorder, storage and decoder.
const executablePath = process.env.SUITE_E2E_CHROMIUM;
test.use({
  permissions: ["microphone"],
  launchOptions: {
    ...(executablePath ? { executablePath } : {}),
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});
const button = (within: Page | Locator, name: string) =>
  within.getByRole("button", { name, exact: true });
const recorder = (page: Page) => page.getByRole("group", { name: "Voice recording", exact: true });
const enough = (page: Page) =>
  expect(recorder(page).getByRole("timer", { name: "Recorded" })).toHaveText(/0:0[2-9]/, {
    timeout: 15_000,
  });

test("record, listen, rename and reopen a voice note", async ({ page }) => {
  await page.goto("/notes");
  await button(page, "Record").click();
  await enough(page);
  await button(page, "Pause recording").click();
  await expect(recorder(page).getByRole("status")).toHaveText("Paused");
  await audit(page, "voice-paused");
  await button(page, "Continue recording").click();
  await button(page, "Stop").click();
  await expect(button(page, "Add to note")).toBeFocused();
  await audit(page, "voice-preview");
  await button(page, "Play Voice note").click();
  await button(page, "Pause Voice note").click();
  await button(page, "Add to note").click();
  const firstName = page.getByRole("textbox", { name: "Name of the recording" });
  await expect(firstName).toBeFocused();
  await firstName.fill("Morning birds");
  await page.getByRole("textbox", { name: "Note title" }).fill("Garden");
  await page.getByRole("textbox", { name: "Note text" }).fill("By the apple tree");
  await button(page, "Close").click();
  await expect(card(page, "Garden")).toHaveAttribute("aria-busy", "false");
  await expect(card(page, "Garden")).toContainText("Recording");
  await historySettled(page);
  await page.reload();
  const dialog = await openNote(page, "Garden");
  const player = dialog.getByRole("group", { name: "Morning birds", exact: true });
  await expect(player.getByRole("slider")).toBeDisabled();
  await button(player, "Play Morning birds").click();
  await button(player, "Pause Morning birds").click();
  await button(player, "Playback speed 1×").click();
  await expect(button(player, "Playback speed 1.5×")).toBeVisible();
  const slider = player.getByRole("slider");
  await slider.press("Home");
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", /^1 second of /);
  await audit(page, "voice-player");
  await button(dialog, "Rename Morning birds").click();
  const name = dialog.getByRole("textbox", { name: "Name of the recording" });
  await name.fill("Blackbird");
  await name.press("Enter");
  await expect(button(dialog, "Play Blackbird")).toBeVisible();
  await expect(dialog.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await expect(button(dialog, "Play Blackbird")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Note body" })).toContainText(
    "By the apple tree",
  );
  await button(dialog, "Close").click();
  await expect(dialog).toBeHidden();
  const search = await searchBox(page);
  await search.fill("blackbird");
  await search.press("Enter");
  await expect(card(page, "Garden").locator("mark")).toHaveText("Blackbird");
  await openNote(page, "Garden");
  await expect(button(dialog, "Play Blackbird")).toBeInViewport();
  await expect(dialog.getByRole("slider", { name: "Position in Blackbird" })).toBeDisabled();
});

test("Undo restores a recording after Close and keeps the note's words", async ({ page }) => {
  await page.goto("/notes");
  await button(page, "Record").click();
  await page.getByRole("textbox", { name: "Note title" }).fill("River walk");
  await page.getByRole("textbox", { name: "Note text" }).fill("Downstream");
  await enough(page);
  await button(page, "Close").click();
  const saved = card(page, "River walk");
  await expect(saved).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  const dialog = await openNote(page, "River walk");
  await button(dialog, "Remove Voice note").click();
  await button(dialog, "Close").click();
  await expect(dialog).toBeHidden();
  await expect(saved).not.toContainText("Recording");
  await button(
    page.locator("[data-sonner-toast]").filter({ hasText: "Recording removed" }),
    "Undo",
  ).click();
  await expect(saved).toContainText("Recording");
  await expect(saved).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  const reopened = await openNote(page, "River walk");
  await expect(reopened.getByRole("textbox", { name: "Note body" })).toContainText("Downstream");
  await button(reopened, "Play Voice note").click();
  await expect(button(reopened, "Pause Voice note")).toBeVisible();
});

test.describe(() => {
  // The shell watches the keyboard on touch screens. A narrow desktop still has a mouse.
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });

  test("Back keeps a recording name typed with the phone keyboard open", async ({ page }) => {
    await page.goto("/notes");
    await button(page, "Record").tap();
    await page.getByRole("textbox", { name: "Note title" }).fill("Waterside");
    await enough(page);
    await button(page, "Close").tap();
    await expect(card(page, "Waterside")).toHaveAttribute("aria-busy", "false");
    await historySettled(page);
    const dialog = await openNote(page, "Waterside");
    await button(dialog, "Rename Voice note").tap();
    const name = dialog.getByRole("textbox", { name: "Name of the recording" });
    await name.fill("Wind & waves");
    await page.evaluate(() => {
      const view = window.visualViewport as VisualViewport;
      Object.defineProperty(view, "height", { configurable: true, value: 370 });
      view.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard");
    await expect(name).toBeFocused();
    for (const action of ["Save name", "Close"]) {
      await expect
        .poll(() =>
          button(dialog, action).evaluate((element) => {
            const { top, bottom, left, width, height } = element.getBoundingClientRect();
            return (
              top >= 0 &&
              bottom <= 370 &&
              element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
            );
          }),
        )
        .toBe(true);
    }
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/notes\/?$/);
    // The shell keeps the form still until the keyboard has really gone, not just lost its field.
    await page.evaluate(() => {
      const view = window.visualViewport as VisualViewport;
      Reflect.deleteProperty(view, "height");
      view.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).not.toHaveAttribute("data-phone-keyboard");
    await openNote(page, "Waterside");
    await expect(button(dialog, "Play Wind & waves")).toBeVisible();
    await expect(dialog.getByRole("status").first()).toHaveText("Saved");
    await page.reload();
    await button(dialog, "Play Wind & waves").click();
    await expect(button(dialog, "Pause Wind & waves")).toBeVisible();
  });
});

test("a drawing stays editable beside a recording after a reload", async ({ page }) => {
  await page.goto("/notes");
  await button(page, "Record").click();
  await enough(page);
  await button(page, "Stop").click();
  await button(page, "Add to note").click();
  await page.getByRole("textbox", { name: "Name of the recording" }).fill("Song thrush");
  await page.getByRole("textbox", { name: "Note title" }).fill("Bird map");
  await button(page, "Draw").click();
  const drawing = page.getByRole("dialog", { name: "New drawing" });
  await drawing.getByRole("img", { name: "Paper, empty" }).click();
  await drawing.getByRole("textbox", { name: /^Describe it/ }).fill("The nest");
  await button(drawing, "Done").click();
  await expect(drawing).toBeHidden();
  await button(page, "Close").click();
  const map = card(page, "Bird map");
  await expect(map).toHaveAttribute("aria-busy", "false");
  await expect(map.getByRole("img", { name: "The nest" })).toHaveAttribute("data-drawing", "true");
  await historySettled(page);
  await page.reload();
  const dialog = await openNote(page, "Bird map");
  await dialog.getByRole("img", { name: "The nest" }).click();
  const change = page.getByRole("dialog", { name: "Change drawing" });
  await change.getByRole("img", { name: "Paper, 1 stroke", exact: true }).click({
    position: { x: 30, y: 30 },
  });
  await expect(change.getByRole("img", { name: "Paper, 2 strokes" })).toBeVisible();
  await button(change, "Done").click();
  await expect(change).toBeHidden();
  await expect(dialog.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await button(dialog, "Play Song thrush").click();
  await button(dialog, "Pause Song thrush").click();
  await dialog.getByRole("img", { name: "The nest" }).click();
  await expect(change.getByRole("img", { name: "Paper, 2 strokes" })).toBeVisible();
});

test("a refused microphone leaves the text and a retry saves into the open note", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Interview", "First question");
  const dialog = await openNote(page, "Interview");
  await page.evaluate(() => {
    const permit = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async () => {
      navigator.mediaDevices.getUserMedia = permit;
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });
  const direct = button(dialog, "Record");
  if (await direct.isVisible()) await direct.click();
  else {
    await button(dialog, "More formatting").click();
    await page.getByRole("menuitem", { name: "Record", exact: true }).click();
  }
  await expect(recorder(page).getByRole("alert")).toContainText("Allow it for this site");
  const text = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await expect(text).toContainText("First question");
  await button(recorder(page), "Try again").click();
  await enough(page);
  // Close stops recording and gives the person the choice to keep it.
  await button(dialog, "Close").click();
  await expect(dialog).toBeVisible();
  await button(recorder(page), "Add to note").click();
  await expect(button(dialog, "Play Voice note")).toBeVisible();
  await expect(dialog.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await expect(text).toContainText("First question");
  await button(dialog, "Play Voice note").click();
  await button(dialog, "Pause Voice note").click();
  await button(dialog, "Remove Voice note").click();
  await expect(button(dialog, "Play Voice note")).toHaveCount(0);
  await page
    .locator("[data-sonner-toast]")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(button(dialog, "Play Voice note")).toBeVisible();
});

test("closing while recording offline keeps the audio and text through reconnect", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "Notes you add appear here" })).toBeVisible();
  await context.setOffline(true);
  await button(page, "Record").click();
  await page.getByRole("textbox", { name: "Note title" }).fill("Train journey");
  await page.getByRole("textbox", { name: "Note text" }).fill("From York");
  await enough(page);
  await button(page, "Close").click();
  const waiting = card(page, "Train journey");
  await expect(waiting).toContainText("Saved on this device");
  await expect(waiting).toContainText("Voice note");
  await context.setOffline(false);
  await expect(page.locator(".notes-device-chip")).toHaveCount(0);
  await expect(waiting).toHaveAttribute("aria-busy", "false");
  await historySettled(page);
  await page.reload();
  await expect(waiting).toHaveCount(1);
  const dialog = await openNote(page, "Train journey");
  await expect(dialog.getByRole("textbox", { name: "Note body" })).toContainText("From York");
  await button(dialog, "Play Voice note").click();
  await expect(button(dialog, "Pause Voice note")).toBeVisible();
});
