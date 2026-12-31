// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// Quick capture as people do it on a phone: a photo, a shopping list, a word looked up.
import { deflateSync } from "node:zlib";
import type { Locator } from "@playwright/test";
import {
  audit,
  capture,
  card,
  expect,
  noSidewaysScroll,
  openNote,
  searchBox,
  test,
} from "../fixtures/notes";
import { historySettled } from "../history";
import { keyboardOverlay, panKeyboard } from "../touch";

/** A 2 by 2 red PNG, which every browser can draw. */
function photo() {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = (table[(c ^ byte) & 255] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const row = [0, 200, 30, 30, 200, 30, 30];
  return {
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", head),
      chunk("IDAT", deflateSync(Buffer.from([...row, ...row]))),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  };
}
const drawn = (picture: Locator) =>
  expect
    .poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth).catch(() => 0))
    .toBeGreaterThan(0);

test.describe("on a phone or tablet", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("Add image opens device pictures in one tap for a new note and an open note", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/notes");
    const pick = async (multiple: boolean) => {
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("button", { name: "Add image", exact: true }).tap(),
      ]);
      expect(await chooser.element().getAttribute("capture")).toBeNull();
      expect(await chooser.element().getAttribute("accept")).toBe("image/*");
      expect(chooser.isMultiple()).toBe(multiple);
      await chooser.setFiles(photo());
    };
    await pick(true);
    await drawn(page.locator(".notes-capture-images img"));
    await expect(page.getByRole("button", { name: "Photos or Drive" })).toBeVisible();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Coastal walk");
    await page.getByRole("textbox", { name: "Description of image 1" }).fill("The headland");
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(card(page, "Coastal walk")).toHaveAttribute("aria-busy", "false");
    await historySettled(page);
    const dialog = await openNote(page, "Coastal walk");
    const seePicture = async (name: string) => {
      const picture = dialog.getByRole("img", { name, exact: true });
      await expect(picture).toBeVisible();
      await drawn(picture);
    };
    await seePicture("The headland");
    await pick(false);
    await page.getByRole("textbox", { name: "Describe this image" }).fill("At the harbour");
    await page.getByRole("button", { name: "Insert image", exact: true }).tap();
    await seePicture("At the harbour");
    await seePicture("The headland");
    await expect(dialog.getByRole("status").first()).toHaveText("Saved");
    await noSidewaysScroll(page, "device pictures");
    await historySettled(page);
    await page.reload();
    await seePicture("The headland");
    await seePicture("At the harbour");
  });

  test("Keep full title stays above the phone keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/notes");
    await capture(page, "Spring", "Order bulbs");
    const dialog = await openNote(page, "Spring");
    const title = "🌼".repeat(240);
    const field = dialog.getByRole("textbox", { name: "Note title", exact: true });
    await field.fill(title);
    await keyboardOverlay(page, 370);
    const keep = dialog.getByRole("button", { name: "Keep full title in note" });
    await expect(field).toBeFocused();
    await expect
      .poll(() =>
        keep.evaluate((button) => {
          const { left, top, bottom, width, height } = button.getBoundingClientRect();
          return (
            top >= 0 &&
            bottom <= 370 &&
            button.contains(document.elementFromPoint(left + width / 2, top + height / 2))
          );
        }),
      )
      .toBe(true);
    await keep.tap();
    await expect(field).toHaveValue(`${"🌼".repeat(99)}…`);
    await expect(dialog.getByRole("status").first()).toHaveText("Saved");
    await historySettled(page);
    await page.reload();
    const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
    await expect(body.locator("p")).toHaveText([title, "Order bulbs"]);
    await noSidewaysScroll(page, "long title kept in the note");
  });

  test("Close saves a long draft above the phone keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/notes");
    await page.getByRole("textbox", { name: "Take a note", exact: true }).tap();
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Field notes");
    const body = page.getByRole("textbox", { name: "Note text", exact: true });
    await body.fill(Array.from({ length: 60 }, (_, i) => `Observation ${i + 1}`).join("\n"));
    await body.press("ControlOrMeta+End");
    await page.evaluate(() => {
      const view = window.visualViewport as VisualViewport;
      Object.defineProperty(view, "height", { configurable: true, value: 370 });
      view.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard");
    await expect(body).toBeFocused();
    const close = page.getByRole("button", { name: "Close", exact: true });
    await expect
      .poll(() =>
        close.evaluate((button) => {
          const { left, top, bottom, width, height } = button.getBoundingClientRect();
          return (
            top >= 0 &&
            bottom <= 370 &&
            button.contains(document.elementFromPoint(left + width / 2, top + height / 2))
          );
        }),
      )
      .toBe(true);
    await close.tap();
    await expect(card(page, "Field notes")).toHaveAttribute("aria-busy", "false");
    await historySettled(page);
    await page.reload();
    const dialog = await openNote(page, "Field notes");
    const words = dialog.getByRole("textbox", { name: "Note body" });
    await expect(words).toContainText("Observation 60");
    // Close stays in reach while writing in the note, also when the phone moves the page up.
    await words.focus();
    await keyboardOverlay(page, 370);
    for (const top of [0, 120]) {
      await panKeyboard(page, top);
      const bounds = await dialog
        .getByRole("button", { name: "Close", exact: true })
        .evaluate((item) => item.getBoundingClientRect().toJSON());
      expect(bounds.top).toBeGreaterThanOrEqual(top);
      expect(bounds.bottom).toBeLessThanOrEqual(top + 370);
    }
  });

  test("a photo goes straight into a new note, and into an open one", async ({ page }) => {
    // Opening the camera is the phone's own doing: the page never asks for it.
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new Error("Notes asked for the camera");
      };
    });
    await page.goto("/notes");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "Take a photo", exact: true }).tap(),
    ]);
    expect(await chooser.element().getAttribute("capture")).toBe("environment");
    await chooser.setFiles(photo());
    await drawn(page.locator(".notes-capture-images img"));
    await audit(page, "photo-capture");
    await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Parking spot");
    await page.getByRole("textbox", { name: "Description of image 1" }).fill("Level 3, bay 12");
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(card(page, "Parking spot")).toHaveAttribute("aria-busy", "false");
    await historySettled(page);
    await page.reload();
    await drawn(page.locator(".notes-card .notes-card-cover"));
    const dialog = await openNote(page, "Parking spot");
    const [second] = await Promise.all([
      page.waitForEvent("filechooser"),
      dialog.getByRole("button", { name: "Take a photo", exact: true }).tap(),
    ]);
    expect(await second.element().getAttribute("capture")).toBe("environment");
    await noSidewaysScroll(page, "open note");
    await second.setFiles(photo());
    await page.getByRole("textbox", { name: "Describe this image" }).fill("The lift");
    await page.getByRole("button", { name: "Insert image", exact: true }).tap();
    await expect(dialog.getByRole("img", { name: "The lift" })).toBeVisible();
    await expect(dialog.getByRole("status").first()).toHaveText("Saved");
    await page.reload();
    await expect(page.getByRole("img", { name: "The lift" })).toBeVisible();
  });
});

test("a photo taken without a connection waits on the device and goes with its note", async ({
  page,
  context,
}) => {
  await page.goto("/notes");
  await expect(page.getByRole("heading", { name: "Notes you add appear here" })).toBeVisible();
  await context.setOffline(true);
  await page.getByLabel("Photo from the camera").setInputFiles(photo());
  await drawn(page.locator(".notes-capture-images img"));
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Trail sign");
  await page.getByRole("textbox", { name: "Description of image 1" }).fill("Turn left");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "Trail sign")).toContainText("Saved on this device");
  await expect(card(page, "Trail sign")).toContainText("1 picture");
  await context.setOffline(false);
  await expect(page.locator(".notes-device-chip")).toHaveCount(0);
  await expect(card(page, "Trail sign")).toHaveAttribute("aria-busy", "false");
  // Nothing of it stays behind on the device. A page that goes away before the picture is deleted
  // leaves it to a later visit, so this waits for it.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const wanted = indexedDB.databases();
            void wanted.then((all) => {
              const name = all.find((item) => item.name?.startsWith("suite.notes.pictures:"))?.name;
              if (!name) return resolve(0);
              const open = indexedDB.open(name);
              open.onerror = () => reject(open.error);
              open.onsuccess = () => {
                const count = open.result.transaction("pictures").objectStore("pictures").count();
                count.onsuccess = () => resolve(count.result);
              };
            });
          }),
      ),
    )
    .toBe(0);
  await page.reload();
  await drawn(page.locator(".notes-card .notes-card-cover"));
  const dialog = await openNote(page, "Trail sign");
  await expect(dialog.getByRole("img", { name: "Turn left" })).toHaveCount(1);
});

test("a list offers what was on earlier lists, in a new note and an open one", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Last week", "[x] Oat milk\n[x] Olive oil\n[x] Bread");
  await page.getByRole("button", { name: "New list", exact: true }).click();
  const item = (index: number) =>
    page.getByRole("textbox", { name: `List item ${index}`, exact: true });
  await item(1).pressSequentially("ol");
  const offered = page.locator(".notes-suggestions");
  await expect(offered).toContainText("Olive oil");
  await audit(page, "list-suggestions");
  await offered.getByText("Olive oil", { exact: true }).click();
  await expect(item(1)).toHaveValue("Olive oil");
  await expect(item(2)).toBeFocused();
  // Screen readers and the Tab key never meet the offers.
  await expect(page.getByRole("button", { name: "Olive oil", exact: true })).toHaveCount(0);
  await item(2).pressSequentially("oat");
  await expect(offered).toContainText("Oat milk");
  await offered.getByText("Hide", { exact: true }).click();
  await item(2).pressSequentially(" mi");
  await expect(offered).toHaveCount(0);
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("This week");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card(page, "This week")).toHaveAttribute("aria-busy", "false");
  const dialog = await openNote(page, "This week");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await body.locator("p", { hasText: "oat mi" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("bre");
  await dialog.locator(".notes-suggestions").getByText("Bread", { exact: true }).click();
  await expect(body.locator("li p").last()).toHaveText("Bread");
  await expect(dialog.getByRole("status").first()).toHaveText("Saved");
  await page.reload();
  await expect(body.locator("li p").last()).toHaveText("Bread");
});

test("a search result opens at the words that were found", async ({ page }) => {
  await page.goto("/notes");
  const lines = Array.from({ length: 120 }, (_, index) => `Line ${index} of the minutes`);
  lines[90] = "The lighthouse keeper called";
  await capture(page, "Minutes", lines.join("\n"));
  const box = await searchBox(page);
  await box.fill("lighthouse");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/notes\/search\?q=lighthouse/);
  const dialog = await openNote(page, "Minutes");
  const found = dialog.locator(".docs-find-active");
  await expect(found).toHaveText("lighthouse");
  await expect(found).toBeInViewport();
  await audit(page, "opened-at-word");
  // Opened from the list instead, the note starts at its beginning.
  await page.keyboard.press("Escape");
  await page.goto("/notes");
  await openNote(page, "Minutes");
  await expect(found).toHaveCount(0);
  await expect(dialog.getByText("Line 0 of the minutes")).toBeInViewport();
});
