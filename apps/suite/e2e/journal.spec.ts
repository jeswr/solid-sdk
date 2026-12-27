// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { HILLS_PNG } from "../src/lib/demo-pod/binaries";
import { fadedIn } from "./axe-results";
import { seedDemoSession } from "./demo-session";
import { savedSnapshot } from "./demo-storage";
import { searchFor } from "./header-search";
import { historySettled } from "./history";
import { saveInReach } from "./journal-bookmarks-keyboard";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-11T12:00:00Z"));
  await page.route("**/__journal-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset journal demo</title>",
    }),
  );
  await page.goto("/__journal-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database is still open"));
    });
  });
  await page.unroute("**/__journal-reset");
});
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
}
const saved = (page: Page) => expect(page.locator(".jn-saving")).toHaveText("");
/** The sidebar's links, or the row of buttons that stands in for a closed sidebar. */
async function show(page: Page, view: "Entries" | "Calendar" | "Photos" | "Moods") {
  const link = page
    .getByRole("navigation", { name: "Journal views", exact: true })
    .getByRole("link", { name: view, exact: true });
  const button = page
    .getByRole("group", { name: "Journal view", exact: true })
    .getByRole("button", { name: view, exact: true });
  await link.or(button).filter({ visible: true }).click();
}
const editor = (page: Page) => page.getByRole("dialog", { name: "New entry", exact: true });
async function start(page: Page) {
  await page.goto("/journal");
  await expect(page.getByRole("heading", { name: "Journal", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator(".jn-entry").first()).toBeVisible();
}

test("writes, revisits, edits, searches and exports an entry", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).focus();
  await page.keyboard.press("Enter");
  const writing = editor(page);
  // The cursor is already in the words.
  await expect(writing.getByLabel("Your words")).toBeFocused();
  await page.keyboard.type("# Remember this");
  await writing
    .getByLabel("Your words")
    .fill("# Remember this\n\nI made **time** for a quiet walk.");
  await writing.getByLabel("Title (optional)").fill("A small win in Willowbridge");
  await writing.getByRole("button", { name: "Great", exact: true }).click();
  const tags = writing.getByRole("combobox", { name: "Tags" });
  await tags.fill("outd");
  await writing.getByRole("option", { name: "outdoors", exact: true }).click();
  await tags.fill("gratitude");
  await tags.press("Enter");
  await writing.getByLabel("Attach photos").setInputFiles({
    name: "a-small-moment.png",
    mimeType: "image/png",
    buffer: Buffer.from(HILLS_PNG),
  });
  await expect(writing.getByRole("button", { name: "Remove a-small-moment.png" })).toBeVisible();
  await accessible(page);
  await writing.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(writing.getByRole("heading", { name: "Remember this", level: 3 })).toBeVisible();
  await expect(
    writing.getByRole("region", { name: "Markdown preview" }).locator("strong"),
  ).toHaveText("time");
  await writing.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(writing).toBeHidden();
  await saved(page);
  await expect(page.getByRole("region", { name: "Unsaved draft" })).toHaveCount(0);
  await page.reload();
  await searchFor(page, "Search your journal", "quiet walk");
  // What was searched for stays out of the address and so out of the browser's history.
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.locator(".jn-excerpt mark").first()).toHaveText(/quiet/i);
  await searchFor(page, "Search your journal", "small win");
  await expect(page.locator(".jn-entry img")).toHaveCount(1);
  await page.getByRole("button", { name: "A small win in Willowbridge", exact: true }).click();
  // The address names the entry's file, never its words.
  expect(page.url()).toMatch(/\/journal\?entry=[^&]+$/);
  expect(page.url()).not.toMatch(/win|walk/i);
  const reader = page.getByRole("dialog", { name: "A small win in Willowbridge" });
  await expect(reader).toContainText("quiet walk");
  await expect(reader.getByRole("img", { name: "Journal attachment 1" })).toBeVisible();
  await accessible(page);
  await reader.getByRole("button", { name: "Edit entry", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit entry", exact: true });
  await edit.getByLabel("Your words").fill("A longer walk, and a cup of tea.");
  await page.keyboard.press("Control+Enter");
  await expect(edit).toBeHidden();
  await saved(page);
  await expect(page.locator(".jn-entry")).toContainText("cup of tea");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Journal options" }).click();
  await page.getByRole("menuitem", { name: "Export as Markdown" }).click();
  expect((await download).suggestedFilename()).toBe("my-journal.md");
});

test("deletes an entry at once and brings it back with Undo", async ({ page }) => {
  await start(page);
  const entry = page.getByRole("button", { name: "A little room to breathe", exact: true });
  const remove = async () => {
    await entry.click();
    await page.locator(".jn-reader").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(entry).toHaveCount(0);
  };
  await remove();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Deleted 'A little room to breathe'" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(entry).toBeVisible();
  await page.reload();
  await expect(entry).toBeVisible();
  await remove();
  // Undo stays open under the pointer, so move it away and let the time run out.
  await page.mouse.move(0, 0);
  await expect(page.getByText("Deleted 'A little room to breathe'")).toHaveCount(0, {
    timeout: 15_000,
  });
  await saved(page);
  await page.reload();
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  await expect(entry).toHaveCount(0);
});

test("restores an entry from Recently deleted, then deletes it for good", async ({ page }) => {
  await start(page);
  const name = "A little room to breathe";
  const entry = page.getByRole("button", { name, exact: true });
  const section = page.getByRole("region", { name: "Recently deleted", exact: true });
  const remove = async () => {
    await entry.click();
    await page.locator(".jn-reader").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(entry).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
    // Undo stays open under the pointer, so move it away and let the time run out.
    await page.mouse.move(0, 0);
    await expect(page.getByText(`Deleted '${name}'`)).toHaveCount(0, { timeout: 15_000 });
    await saved(page);
  };
  const openDeleted = async () => {
    await page.getByRole("button", { name: "Journal options" }).click();
    await page.getByRole("menuitem", { name: "Recently deleted" }).click();
    await expect(section.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  await remove();
  await openDeleted();
  await expect(section.getByRole("listitem")).toContainText("deleted for good in 30 days");
  await page.reload();
  await expect(section.getByRole("heading", { name, exact: true })).toBeVisible();
  await accessible(page);
  await section.getByRole("button", { name: `Restore “${name}”` }).click();
  await expect(section.getByRole("status")).toHaveText(`“${name}” is back in your journal.`);
  await expect(section.getByRole("heading", { name: "Recently deleted" })).toBeFocused();
  await show(page, "Entries");
  await expect(entry).toBeVisible();
  // Attach a real photo before deleting for good. Check what is saved on the pod
  // after a reload, independently of the pictures Journal keeps in memory.
  const pictures = async () =>
    (await savedSnapshot(page)).resources.filter(
      ([url, file]) =>
        new URL(url).pathname.includes("/journal/") && file.contentType.startsWith("image/"),
    );
  const before = new Set((await pictures()).map(([url]) => url));
  await entry.click();
  await page.locator(".jn-reader").getByRole("button", { name: "Edit entry", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit entry", exact: true });
  await edit.getByLabel("Attach photos").setInputFiles({
    name: "the-hills.png",
    mimeType: "image/png",
    buffer: Buffer.from(HILLS_PNG),
  });
  await expect(edit.getByRole("button", { name: "Remove the-hills.png" })).toBeVisible();
  await edit.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(edit).toBeHidden();
  await saved(page);
  const attached = async () => (await pictures()).filter(([url]) => !before.has(url));
  await expect.poll(attached).toHaveLength(1);
  const photos = await attached();
  await remove();
  await openDeleted();
  await section.getByRole("button", { name: `Delete for good “${name}”` }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete this entry for good?" });
  await expect(dialog).toContainText("This can't be undone.");
  await expect(dialog).toContainText("Photos stay in your journal folder in Drive.");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(section.getByRole("button", { name: `Delete for good “${name}”` })).toBeFocused();
  await section.getByRole("button", { name: `Delete for good “${name}”` }).click();
  await expect(dialog).toBeVisible();
  await fadedIn(page);
  await accessible(page);
  await dialog.getByRole("button", { name: "Delete for good", exact: true }).click();
  await expect(section.getByRole("status")).toContainText(`“${name}” deleted for good.`);
  await expect(section.getByRole("status")).toContainText(
    "Photos stay in your journal folder in Drive.",
  );
  await historySettled(page);
  await page.reload();
  await expect(section.getByText("Nothing here.")).toBeVisible();
  expect(await attached()).toEqual(photos);
  await show(page, "Entries");
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  await expect(entry).toHaveCount(0);
});

test("two tabs writing on the same draft keep both versions", async ({ page, context }) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByLabel("Your words").fill("Shared start");
  await page.keyboard.press("Escape");
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date("2026-11-11T12:05:00Z"));
  await start(other);
  await other.getByRole("button", { name: "Continue writing" }).click();
  await editor(other).getByLabel("Your words").fill("Shared start, and the rest of it");
  await other.keyboard.press("Escape");
  // The first tab carries on from the newer words instead of its own older ones.
  await page.getByRole("button", { name: "Continue writing" }).click();
  await expect(editor(page).getByLabel("Your words")).toHaveValue(
    "Shared start, and the rest of it",
  );
});

test("keeps an unfinished entry through a reload until it is saved or discarded", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByLabel("Your words").fill("Half a thought about the harbour");
  await expect(editor(page).getByText("Draft kept in this browser")).toBeVisible();
  await page.reload();
  const draft = page.getByRole("region", { name: "Unsaved draft" });
  await expect(draft).toContainText("Half a thought about the harbour");
  await draft.getByRole("button", { name: "Continue writing" }).click();
  await expect(editor(page).getByLabel("Your words")).toHaveValue(
    "Half a thought about the harbour",
  );
  await editor(page).getByRole("button", { name: "Save entry", exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Half a thought about the harbour", exact: true }),
  ).toBeVisible();
  await expect(draft).toHaveCount(0);

  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByLabel("Your words").fill("Never mind");
  await page.keyboard.press("Escape");
  await draft.getByRole("button", { name: "Discard", exact: true }).click();
  await draft.getByRole("button", { name: "Discard for good" }).click();
  await expect(draft).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".jn-entry").first()).toBeVisible();
  await expect(draft).toHaveCount(0);
});

test("signing out removes unfinished entries from this browser", async ({ page }) => {
  const kept = () =>
    page.evaluate(
      () => Object.keys(localStorage).filter((key) => key.startsWith("journal:draft:")).length,
    );
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByLabel("Your words").fill("Nobody else should read this");
  await page.keyboard.press("Escape");
  await historySettled(page);
  await page.reload();
  await expect(page.getByRole("region", { name: "Unsaved draft" })).toBeVisible();
  expect(await kept()).toBe(1);
  await page.getByRole("button", { name: /^Account/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  // The unfinished entry would be lost, so signing out asks first.
  const question = page.getByRole("alertdialog", { name: "Sign out and lose unsaved work?" });
  await expect(question).toContainText("Journal");
  expect(await kept()).toBe(1);
  await question.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect.poll(kept).toBe(0);
});

test("turns pages, goes back, and looks through days, moods and tags", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "A little room to breathe", exact: true }).click();
  const reader = page.locator(".jn-reader");
  await expect(reader.getByRole("button", { name: /^Later/ })).toBeDisabled();
  await reader.getByRole("button", { name: /^Earlier/ }).click();
  await expect(reader.locator(".jn-reader-title")).toHaveText("The map finally looks like a map");
  await page.keyboard.press("ArrowRight");
  await expect(reader.locator(".jn-reader-title")).toHaveText("A little room to breathe");
  await page.goBack();
  await expect(reader).toBeHidden();
  await expect(page).toHaveURL(/\/journal$/);

  await show(page, "Calendar");
  const calendar = page.getByRole("region", { name: "Writing calendar" });
  await expect(calendar).toBeVisible();
  await page.reload();
  await expect(calendar).toBeVisible();
  await calendar.getByRole("button", { name: /^11 November 2026: 1 entry/ }).click();
  await expect(page.locator(".jn-entry")).toHaveCount(1);
  await page.getByRole("button", { name: /^Clear filter: / }).click();

  await page.getByRole("button", { name: "#garden", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Clear filter: #garden" })).toBeVisible();
  await page.getByRole("button", { name: "Show good days" }).first().click();
  await expect(page.locator(".jn-entry").first()).toContainText("#garden");
  await page.getByRole("button", { name: "Clear filter: #garden" }).click();
  await page.getByRole("button", { name: "Clear filter: Good" }).click();

  // Phones have no such key, and keep the box behind a button.
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await page.keyboard.press("/");
    const search = page.getByRole("combobox", { name: "Search your journal", exact: true });
    await expect(search).toBeFocused();
    await search.blur();
  }
  await page.keyboard.press("c");
  await expect(editor(page).getByLabel("Your words")).toBeFocused();
  await page.keyboard.press("Escape");

  await show(page, "Moods");
  const moods = page.getByRole("region", { name: "Moods", exact: true });
  await expect(moods.getByRole("img", { name: /moods in this period/ })).toBeVisible();
  await expect(moods.getByRole("row", { name: /November 2026/ })).toBeVisible();
  await accessible(page);
});

test("styles words from the bar and the keyboard, and carries on a list", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  const words = editor(page).getByLabel("Your words");
  const bar = editor(page).getByRole("toolbar", { name: "Text style" });
  await expect(words).toBeFocused();
  await page.keyboard.type("A good day");
  await words.selectText();
  await bar.getByRole("button", { name: /^Bold/ }).click();
  await expect(words).toHaveValue("**A good day**");
  await expect(words).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await bar.getByRole("button", { name: /^List/ }).click();
  await page.keyboard.type("bread");
  await page.keyboard.press("Enter");
  await page.keyboard.type("jam");
  await expect(words).toHaveValue("**A good day**\n- bread\n- jam");
  await accessible(page);
});

test("finds a month in the year, and entries by place", async ({ page }) => {
  await start(page);
  await show(page, "Calendar");
  const calendar = page.getByRole("region", { name: "Writing calendar" });
  // Beside a long month and "Read 12 entries", the last arrow was cut off on a phone.
  const right = async (locator: Locator) => {
    const box = await locator.boundingBox();
    return (box?.x ?? 0) + (box?.width ?? 0);
  };
  await expect(calendar.getByRole("button", { name: /^Read \d+ entries/ })).toBeVisible();
  expect(await right(calendar.getByRole("button", { name: "Next month" }))).toBeLessThan(
    await right(calendar),
  );
  await calendar.getByRole("button", { name: "Year", exact: true }).click();
  await expect(calendar.getByRole("heading", { name: "2026" })).toBeVisible();
  await accessible(page);
  await calendar.getByRole("button", { name: /^November 2026: \d+ entries/ }).click();
  await calendar.getByRole("button", { name: /^Read \d+ entries/ }).click();
  await expect(page.getByRole("button", { name: "Clear filter: November 2026" })).toBeVisible();
  await page.getByRole("button", { name: "Clear filter: November 2026" }).click();
  await page.getByRole("button", { name: "Show entries from Merewick" }).first().click();
  await expect(page.getByRole("button", { name: "Clear filter: Merewick" })).toBeVisible();
  // Where someone was is theirs alone: it stays out of the address.
  await expect(page).toHaveURL(/\/journal$/);
});

test("exports everything as a ZIP that imports again, photos and all", async ({ page }) => {
  await start(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Journal options" }).click();
  await page.getByRole("menuitem", { name: "Export with photos (ZIP)" }).click();
  const path = await (await download).path();
  const gone = page.getByRole("button", { name: "A little room to breathe", exact: true });
  await gone.click();
  await page.locator(".jn-reader").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(gone).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(page.getByText("Deleted 'A little room to breathe'")).toHaveCount(0, {
    timeout: 15_000,
  });
  await saved(page);
  const dialog = page.getByRole("dialog", { name: "Import entries" });
  const importing = async () => {
    await page.getByRole("button", { name: "Journal options" }).click();
    await page.getByRole("menuitem", { name: "Import entries" }).click();
  };
  await importing();
  await dialog.getByLabel("ZIP file").setInputFiles({
    name: "notes.zip",
    mimeType: "application/zip",
    buffer: Buffer.from("not a zip"),
  });
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("ZIP file").setInputFiles(path);
  await expect(dialog.getByRole("status")).toContainText("1 entry to import.");
  await accessible(page);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(gone).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(gone).toBeVisible();
  // The same file again changes nothing: what is here already is left alone.
  await importing();
  await dialog.getByLabel("ZIP file").setInputFiles(path);
  await expect(dialog.getByRole("status")).toContainText("Nothing new to import.");
});

test("prints the entries with their words, not the page around them", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "");
  });
  await start(page);
  await page.getByRole("button", { name: "Journal options" }).click();
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click();
  await expect(page.locator("html[data-printed]")).toHaveCount(1);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".jn-print article").last()).toBeVisible();
  await expect(page.getByRole("button", { name: "New entry", exact: true })).toHaveCount(0);
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".jn-print")).toHaveCount(0);
});

test("fits every width in both themes, words first on a phone", async ({ page }) => {
  await start(page);
  for (const width of [375, 768, 1280])
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await accessible(page);
    }
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator(".jn-entry").first()).toBeInViewport();
  await expect(page.getByRole("region", { name: "On this day" })).toBeVisible();
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  // The editor takes the whole phone screen.
  await expect
    .poll(() =>
      editor(page).evaluate((node) => {
        const { left, top, width, height } = node.getBoundingClientRect();
        return [left, top, width, height].map(Math.round);
      }),
    )
    .toEqual([0, 0, 375, 812]);
  await expect(
    editor(page).getByRole("button", { name: "Save entry", exact: true }),
  ).toBeInViewport();
});

test("takes a photo too large to keep as it is, and shows every photo by month", async ({
  page,
}) => {
  await start(page);
  await show(page, "Photos");
  const wall = page.getByRole("region", { name: "Photos", exact: true });
  await expect(wall.getByText("7 photos", { exact: true })).toBeVisible();
  await page.keyboard.press("c");
  await editor(page).getByLabel("Your words").fill("The whole bay from the top");
  // Noise barely compresses: this is a real picture of more than 10 MB, as a phone's best are.
  const large = Buffer.from(
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(2600, 1800);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas");
      const pixels = context.createImageData(2600, 1800);
      for (let at = 0; at < pixels.data.length; at += 65_536)
        crypto.getRandomValues(
          new Uint8Array(pixels.data.buffer, at, Math.min(65_536, pixels.data.length - at)),
        );
      for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255;
      context.putImageData(pixels, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let text = "";
      for (let at = 0; at < bytes.length; at += 8192)
        text += String.fromCharCode(...bytes.subarray(at, at + 8192));
      return btoa(text);
    }),
    "base64",
  );
  expect(large.length).toBeGreaterThan(10 * 1024 * 1024);
  await editor(page)
    .getByLabel("Attach photos")
    .setInputFiles([
      { name: "bay.png", mimeType: "image/png", buffer: large },
      { name: "hills.png", mimeType: "image/png", buffer: Buffer.from(HILLS_PNG) },
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Not a photo") },
    ]);
  await expect(editor(page).getByText("“notes.txt” couldn't be added.")).toBeVisible();
  await expect(
    editor(page).getByRole("list", { name: "Photos" }).getByRole("listitem"),
  ).toHaveCount(2);
  await editor(page).getByRole("button", { name: "Save entry", exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(wall.getByText("9 photos", { exact: true })).toBeVisible();
  await expect(wall.getByRole("heading", { name: "November 2026" })).toBeVisible();
  // The two just added, above those of the weeks before.
  await expect(
    wall.getByRole("region", { name: "November 2026" }).getByRole("listitem").nth(1).locator("img"),
  ).toBeVisible();
  await expect
    .poll(() =>
      wall
        .locator("img")
        .evaluateAll((images: HTMLImageElement[]) => images.every((image) => image.naturalWidth)),
    )
    .toBe(true);
  await accessible(page);
  await wall.getByRole("button", { name: /^Photo 1 from “The whole bay from the top”/ }).click();
  await expect(page.getByRole("dialog")).toContainText("The whole bay from the top");
  await page.goBack();
  await expect(wall).toBeVisible();
});

test("offers back a draft written before the account moved to another storage", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByLabel("Your words").fill("Written before the move");
  await expect(editor(page).getByText("Draft kept in this browser")).toBeVisible();
  await page.keyboard.press("Escape");
  // As it would be had the draft been written while the account used its earlier storage.
  await page.evaluate(() => {
    const prefix = "journal:draft:1:";
    for (const key of Object.keys(localStorage).filter((name) => name.startsWith(prefix))) {
      const [webId, , id] = JSON.parse(key.slice(prefix.length));
      const value = localStorage.getItem(key) ?? "";
      localStorage.removeItem(key);
      localStorage.setItem(
        prefix + JSON.stringify([webId, "https://earlier.example/me/", id]),
        value,
      );
    }
  });
  await page.reload();
  const notice = page.getByRole("region", { name: "Drafts from your earlier storage" });
  await expect(notice).toContainText("Written before the move");
  await expect(notice).toContainText("Written for earlier.example");
  await accessible(page);
  await notice.getByRole("button", { name: "Continue as a new entry" }).click();
  await expect(editor(page).getByLabel("Your words")).toHaveValue("Written before the move");
  await editor(page).getByRole("button", { name: "Save entry", exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Written before the move", exact: true }),
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("the row of views fits across a phone", async ({ page }) => {
  // "Moods" was cut off at the edge once there were four.
  await page.setViewportSize({ width: 360, height: 740 });
  await start(page);
  const views = page.getByRole("group", { name: "Journal view", exact: true });
  for (const name of ["Entries", "Calendar", "Photos", "Moods"]) {
    const button = views.getByRole("button", { name, exact: true });
    const box = await button.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(360);
    expect(await button.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
});

test("keeps an entry of only photos, and shows them one at a time over the whole screen", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page)
    .getByLabel("Attach photos")
    .setInputFiles(
      ["one", "two", "three"].map((name) => ({
        name: `${name}.png`,
        mimeType: "image/png",
        buffer: Buffer.from(HILLS_PNG),
      })),
    );
  await editor(page).getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(editor(page)).toBeHidden();
  await saved(page);
  await page.reload();
  const entry = page.locator(".jn-entry").filter({ hasText: "3 photos" });
  await expect(entry.locator("img")).toHaveCount(3);
  // The text that the pod needs for it is never shown here.
  await expect(entry).not.toContainText("No words");
  await entry.getByRole("button", { name: "3 photos", exact: true }).click();
  const reader = page.getByRole("dialog", { name: "3 photos", exact: true });
  await expect(reader.getByRole("list", { name: "Photos" }).locator("img")).toHaveCount(3);
  await accessible(page);
  await reader.getByRole("button", { name: "Open photo 1" }).click();
  const viewer = page.locator(".jn-viewer");
  await expect(viewer.getByRole("heading")).toHaveText("Photo 1 of 3");
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const box = await viewer.locator("img").boundingBox();
  expect(box?.width).toBe(size.width);
  expect(box?.height).toBeGreaterThan(size.height * 0.85);
  await accessible(page);
  await viewer.getByRole("button", { name: "Next photo" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("heading")).toHaveText("Photo 3 of 3");
  await expect(viewer.locator("img")).toBeVisible();
  const download = page.waitForEvent("download");
  await viewer.getByRole("button", { name: "Download photo" }).click();
  expect((await download).suggestedFilename()).toBe("journal-2026-11-11-3.png");
  // Back closes the photo and leaves the entry open, at the photo last seen.
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(reader).toBeVisible();
  await expect(reader.getByRole("button", { name: "Open photo 3" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(viewer.getByRole("heading")).toHaveText("Photo 3 of 3");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(reader).toBeVisible();
  // Words can still be added later.
  await reader.getByRole("button", { name: "Edit entry", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit entry", exact: true });
  await expect(edit.getByLabel("Your words")).toHaveValue("");
  await edit.getByLabel("Your words").fill("The café by the harbour.");
  await edit.getByRole("button", { name: "Save entry", exact: true }).click();
  await saved(page);
  // Found without the accent, and marked with it.
  await searchFor(page, "Search your journal", "cafe harbour");
  await expect(page.locator(".jn-entry")).toHaveCount(1);
  await expect(page.locator(".jn-entry mark").first()).toHaveText("café");
});

test("a long entry keeps Close and Edit in reach while it is read", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  // The suggestion takes its button's place: the cursor goes on in the words.
  await editor(page).getByRole("button", { name: "Suggest something to write about" }).click();
  await expect(editor(page).getByRole("button", { name: "Use this", exact: true })).toBeVisible();
  await expect(editor(page).getByLabel("Your words")).toBeFocused();
  await editor(page).getByLabel("Title (optional)").fill("A long walk");
  await editor(page)
    .getByLabel("Your words")
    .fill(
      Array.from({ length: 60 }, (_, line) => `Mile ${line + 1} along the coast.`).join("\n\n"),
    );
  await editor(page)
    .getByLabel("Attach photos")
    .setInputFiles({ name: "coast.png", mimeType: "image/png", buffer: Buffer.from(HILLS_PNG) });
  await editor(page).getByRole("button", { name: "Save entry", exact: true }).click();
  await saved(page);
  await page.getByRole("button", { name: "A long walk", exact: true }).click();
  const reader = page.locator(".jn-reader");
  // On a phone the words used to run over the photo.
  const picture = await reader.locator("img").boundingBox();
  const words = await reader.getByText("Mile 1 along the coast.", { exact: true }).boundingBox();
  expect(words?.y).toBeGreaterThan((picture?.y ?? 0) + (picture?.height ?? 0));
  await reader.getByText("Mile 60 along the coast.").scrollIntoViewIfNeeded();
  await expect(reader.getByRole("button", { name: "Edit entry", exact: true })).toBeInViewport();
  await reader.getByRole("button", { name: "Close", exact: true }).click();
  await expect(reader).toHaveCount(0);
  await expect(page.getByRole("button", { name: "A long walk", exact: true })).toBeFocused();
});

test("a swipe turns to the entry before or after, and a scroll does not", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "The map finally looks like a map", exact: true }).click();
  const reader = page.locator(".jn-reader");
  const title = reader.getByRole("heading", { level: 2 });
  await expect(title).toHaveText("The map finally looks like a map");
  const drag = (across: number, down: number) =>
    reader.evaluate(
      (element, [across, down]) => {
        const at = (x: number, y: number) =>
          new Touch({ identifier: 1, target: element, clientX: x, clientY: y });
        const send = (type: string, touch: Touch, down: boolean) =>
          element.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              touches: down ? [touch] : [],
              changedTouches: [touch],
            }),
          );
        send("touchstart", at(200, 300), true);
        send("touchend", at(200 + across, 300 + down), false);
      },
      [across, down] as const,
    );
  await drag(60, 200);
  await expect(title).toHaveText("The map finally looks like a map");
  await drag(-120, 10);
  await expect(title).toHaveText("A little room to breathe");
  await drag(120, 10);
  await expect(title).toHaveText("The map finally looks like a map");
});

test("a link reached with the keyboard is never behind the bar of a long entry", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByLabel("Title (optional)").fill("Things to read");
  await editor(page)
    .getByLabel("Your words")
    .fill(
      Array.from(
        { length: 40 },
        (_, line) => `[Page ${line + 1}](https://example.org/${line + 1})\n\nWorth it.`,
      ).join("\n\n"),
    );
  await editor(page).getByRole("button", { name: "Save entry", exact: true }).click();
  await saved(page);
  await page.getByRole("button", { name: "Things to read", exact: true }).click();
  const reader = page.locator(".jn-reader");
  // It takes the focus itself as it opens.
  await expect(reader).toBeFocused();
  await reader.getByRole("link", { name: "Page 40", exact: true }).focus();
  const bar = await reader.locator(".jn-reader-bar").boundingBox();
  for (let link = 39; link > 20; link--) {
    await page.keyboard.press("Shift+Tab");
    const target = reader.getByRole("link", { name: `Page ${link}`, exact: true });
    await expect(target).toBeFocused();
    expect((await target.boundingBox())?.y).toBeGreaterThanOrEqual(
      (bar?.y ?? 0) + (bar?.height ?? 0),
    );
  }
});

test("a draft of only a mood is named for it", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "New entry", exact: true }).click();
  await editor(page).getByRole("button", { name: "Great", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Unsaved draft" })).toContainText("Feeling great");
});

test.describe("Writing", () => {
  test.use({ hasTouch: true });

  test("keeps Save in reach while writing and exports one reminder series", async ({ page }) => {
    await start(page);
    await page.getByRole("button", { name: "New entry", exact: true }).click();
    const form = editor(page);
    const words = form.getByLabel("Your words", { exact: true });
    await form.getByLabel("Title (optional)").fill("Notes for tomorrow");
    await words.fill(`${"Keep the first line.\n".repeat(24)}And the last.`);
    const save = form.getByRole("button", { name: "Save entry", exact: true });
    await saveInReach(page, [words], save);
    await saved(page);
    await expect(
      page.getByRole("button", { name: "Notes for tomorrow", exact: true }),
    ).toBeVisible();

    const reminder = page.getByRole("dialog", { name: "Remind me to write" });
    const open = async () => {
      await page.getByRole("button", { name: "Journal options" }).click();
      await page.getByRole("menuitem", { name: "Remind me to write" }).click();
      await expect(reminder).toBeVisible();
    };
    const exported = async (name: string, field?: Locator) => {
      const save = reminder.getByRole("button", { name, exact: true });
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        field ? saveInReach(page, [field], save) : save.click(),
      ]);
      expect(file.suggestedFilename()).toBe("writing-reminder.ics");
      const calendar = (await readFile(await file.path(), "utf8")).replace(/\r?\n[ \t]/g, "");
      expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(1);
      expect(calendar.match(/BEGIN:VALARM/g)).toHaveLength(1);
      expect(calendar).toMatch(/DTSTART:\d{8}T073000/);
      expect(calendar).toContain("FREQ=WEEKLY");
      expect(calendar).not.toContain("Notes for tomorrow");
      const id = calendar.match(/^UID:([^\r\n]+)/m)?.[1];
      expect(id).toBe(new URL("/journal#writing-reminder", page.url()).href);
      await expect(reminder).toBeHidden();
      return id;
    };
    await open();
    const time = reminder.getByLabel("Time", { exact: true });
    await time.fill("07:30");
    await reminder.getByRole("button", { name: "Sunday", exact: true }).click();
    await fadedIn(page);
    await accessible(page);
    const uid = await exported("Save for my calendar", time);
    await page.clock.setFixedTime(new Date("2026-11-12T12:00:00Z"));
    await open();
    await expect(time).toHaveValue("07:30");
    await expect(reminder).toContainText("already saved");
    await expect(reminder.getByRole("button", { name: "Sunday", exact: true })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(await exported("Save another copy")).toBe(uid);
  });
});
