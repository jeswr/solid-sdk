// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { strToU8, zipSync } from "fflate";
import { decodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";
import {
  audit,
  capture,
  card,
  expect,
  folders,
  navigate,
  openNote,
  searchBox,
  test,
} from "../fixtures/notes";
import { historySettled } from "../history";

const items = ["Milk", "Bread", "Apples", "Rice", "Tea"];

async function shoppingList(page: Parameters<typeof card>[0]) {
  await page.goto("/notes");
  await capture(page, "Shopping", items.map((item) => `[ ] ${item}`).join("\n"));
  await expect(card(page, "Shopping").getByRole("checkbox", { name: "Milk" })).toBeVisible();
}

const tick = (page: Parameters<typeof card>[0], name: string) =>
  card(page, "Shopping").getByRole("checkbox", { name, exact: true });

test.describe("with a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("checklist boxes accept a direct tap, a tap on the larger label and Space", async ({
    page,
  }) => {
    await shoppingList(page);
    const dialog = await openNote(page, "Shopping");
    const box = (name: string) =>
      dialog.getByRole("checkbox", { name, exact: true, includeHidden: true });
    await box("Milk").tap();
    await expect(box("Milk")).toBeChecked();
    const tea = await box("Tea").boundingBox();
    if (!tea) throw new Error("The checkbox is missing");
    await page.touchscreen.tap(tea.x + tea.width / 2, tea.y - 7);
    await expect(box("Tea")).toBeChecked();
    await expect(dialog.getByRole("textbox", { name: "Note body", exact: true })).not.toBeFocused();
    await box("Rice").press("Space");
    await expect(box("Rice")).toBeChecked();
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    // The open note has its own address, so a reload before the list is back opens it again.
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/notes$/);
    await page.reload();
    await openNote(page, "Shopping");
    await dialog.getByRole("button", { name: "3 ticked", exact: true }).click();
    for (const item of ["Milk", "Tea", "Rice"]) await expect(box(item)).toBeChecked();
    for (const item of ["Bread", "Apples"]) await expect(box(item)).not.toBeChecked();
  });
});

test("ticks a list quickly with no connection, and the ticks are there after a reload", async ({
  page,
  context,
}) => {
  await shoppingList(page);
  await context.setOffline(true);
  // One tick after another, with no wait between them: each used to wait for the pod.
  for (const name of ["Milk", "Bread", "Apples"]) await tick(page, name).click();
  await expect(card(page, "Shopping")).toContainText("Not saved to your pod yet");
  await context.setOffline(false);
  await expect(card(page, "Shopping")).not.toContainText("Not saved to your pod yet");
  await page.reload();
  const dialog = await openNote(page, "Shopping");
  await dialog.getByRole("button", { name: "3 ticked", exact: true }).click();
  const box = (name: string) =>
    dialog.getByRole("listitem").filter({ hasText: name }).getByRole("checkbox");
  for (const name of ["Milk", "Bread", "Apples"]) await expect(box(name)).toBeChecked();
  for (const name of ["Rice", "Tea"]) await expect(box(name)).not.toBeChecked();
});

test("ticked items move out of the way, and the list can be used again", async ({ page }) => {
  await shoppingList(page);
  const dialog = await openNote(page, "Shopping");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  const bread = body.getByRole("paragraph").filter({ hasText: "Bread" });
  await dialog.getByRole("checkbox", { name: "Bread", exact: true }).check();
  // A tick used to put the caret in the text, which opens a phone's keyboard over the list.
  await expect(body).not.toBeFocused();
  await expect(bread).toBeVisible();
  await expect(bread).toBeHidden({ timeout: 6000 });
  await body.getByRole("paragraph").filter({ hasText: "Tea" }).click();
  await body.press("End");
  for (const item of ["Eggs", "Flour"]) {
    await body.press("Enter");
    await page.keyboard.type(item);
  }
  await expect(body.getByRole("listitem").filter({ visible: true })).toHaveText([
    /Milk/,
    /Apples/,
    /Rice/,
    /Tea/,
    /Eggs/,
    /Flour/,
  ]);
  await dialog.getByRole("button", { name: "More note actions", exact: true }).click();
  await page.getByRole("button", { name: "Untick all items", exact: true }).click();
  await expect(bread).toBeVisible();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
});

test("ticks made in two tabs at the same time are both kept", async ({ page, context }) => {
  await shoppingList(page);
  const other = await context.newPage();
  await other.goto("/notes");
  const dialog = await openNote(page, "Shopping");
  await openNote(other, "Shopping");
  const box = (tab: typeof page, name: string) =>
    tab
      .getByRole("dialog", { name: "Edit note" })
      .getByRole("listitem")
      .filter({ hasText: name })
      .getByRole("checkbox");
  // Both edits start from the same version of the note, so one save meets the other.
  await Promise.all([box(page, "Milk").click(), box(other, "Tea").click()]);
  for (const tab of [page, other]) {
    await expect(tab.getByRole("dialog", { name: "Edit note" }).getByRole("status")).toHaveText(
      "Saved",
    );
    await expect(tab.getByText("2 ticked", { exact: true })).toBeVisible();
  }
  await other.close();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/notes$/);
  await page.reload();
  await openNote(page, "Shopping");
  await expect(page.getByRole("button", { name: "2 ticked", exact: true })).toBeVisible();
});

test("a reminder repeats, and says when it can show", async ({ page }) => {
  await page.goto("/notes");
  await capture(page, "Put the bins out", "Green one this week");
  const dialog = await openNote(page, "Put the bins out");
  await dialog.getByRole("button", { name: "Remind me", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Note reminder" });
  await expect(picker).toContainText("Reminders show while Notes is open in this browser.");
  await picker.getByRole("button", { name: "Pick date & time", exact: true }).click();
  await picker
    .getByRole("combobox", { name: "Repeat", exact: true })
    .selectOption({ label: "Every week" });
  await audit(page, "reminder-picker");
  await picker.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Saved");
  await page.reload();
  await page
    .getByRole("dialog", { name: "Edit note" })
    .getByRole("button", { name: "Remind me", exact: true })
    .click();
  await expect(picker).toContainText("every week");
  const download = page.waitForEvent("download");
  await picker.getByRole("button", { name: "Save for my calendar", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("reminder.ics");
});

test("imports the ZIP that Google Takeout gives", async ({ page }) => {
  const time = Date.UTC(2021, 4, 3) * 1000;
  const note = (value: object) =>
    strToU8(
      JSON.stringify({
        color: "DEFAULT",
        isTrashed: false,
        isPinned: false,
        isArchived: false,
        userEditedTimestampUsec: time,
        createdTimestampUsec: time,
        ...value,
      }),
    );
  const picture = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const zip = zipSync({
    "Takeout/Keep/Paint.json": note({
      title: "Paint colours",
      textContent: "Hall is grey",
      isPinned: true,
      labels: [{ name: "House" }],
      attachments: [{ filePath: "paint.jpeg", mimetype: "image/jpeg" }],
      sharees: [{ isOwner: true, type: "WRITER", email: "me@example.com" }],
    }),
    "Takeout/Keep/paint.png": picture,
    "Takeout/Keep/Old.json": note({
      title: "Old address",
      textContent: "Flat 2",
      isArchived: true,
    }),
    "Takeout/Keep/Labels.txt": strToU8("House"),
    "Takeout/archive_browser.html": strToU8("<p>Takeout</p>"),
  });
  await page.goto("/notes");
  await (await folders(page)).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import from Keep", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import from Google Keep", exact: true });
  await dialog.getByLabel("Takeout ZIP or note files", { exact: true }).setInputFiles({
    name: "takeout-20261224.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await expect(dialog.getByRole("status")).toHaveText("2 notes ready to import.");
  await audit(page, "keep-review");
  await dialog.getByRole("button", { name: "Import 2 notes", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Imported 2 notes.");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(card(page, "Paint colours")).toContainText("House");
  await expect(card(page, "Paint colours").locator("img").first()).toHaveAttribute("src", /^blob:/);
  await expect(card(page, "Old address")).toHaveCount(0);
  await navigate(page, "Archive");
  await expect(card(page, "Old address")).toBeVisible();
});

test("Back and Close keep the same place beyond the first sixty search results", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 375, height: 740 });
  const files = Object.fromEntries(
    Array.from({ length: 72 }, (_, index) => {
      const time = (Date.UTC(2021, 4, 3) + index * 1000) * 1000;
      const title = `Station ${String(index + 1).padStart(2, "0")}`;
      return [
        `Takeout/Keep/${title}.json`,
        strToU8(
          JSON.stringify({
            title,
            textContent: "A walk along the coast",
            color: "DEFAULT",
            isTrashed: false,
            isPinned: false,
            isArchived: index % 2 === 0,
            userEditedTimestampUsec: time,
            createdTimestampUsec: time,
          }),
        ),
      ];
    }),
  );
  await page.goto("/notes");
  await (await folders(page)).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import from Keep", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import from Google Keep" });
  await importer.getByLabel("Takeout ZIP or note files").setInputFiles({
    name: "stations.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zipSync(files)),
  });
  await importer.getByRole("button", { name: "Import 72 notes", exact: true }).click();
  await expect(importer.getByRole("status")).toHaveText("Imported 72 notes.", { timeout: 60_000 });
  await importer.getByRole("button", { name: "Done", exact: true }).click();
  await page.keyboard.press("Escape");
  await historySettled(page);
  const box = await searchBox(page);
  await box.fill("coast");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/notes\/search\?q=coast/);
  const main = page.locator("#main-content");
  const results = main.getByRole("article", { name: /^Station / });
  await expect(results.nth(59)).toBeAttached();
  await main.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(results).toHaveCount(72);
  const chosen = results.nth(65);
  const title = await chosen.getByRole("heading").innerText();
  const offset = () => main.evaluate((el) => el.scrollTop);
  for (const way of ["Back", "Close"]) {
    await chosen.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(chosen).toBeInViewport();
    const before = await offset();
    expect(before).toBeGreaterThan(740);
    const dialog = await openNote(page, title);
    await expect(page).toHaveURL(/\/notes\/n\//);
    await historySettled(page);
    if (way === "Back") await page.goBack();
    else await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/notes\/search\?q=coast/);
    await expect(results).toHaveCount(72);
    await expect(card(page, title).getByRole("button", { name: title })).toBeFocused();
    await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThanOrEqual(2);
    await expect(card(page, title)).toBeInViewport();
  }
});

test("a long text pasted from a page keeps its headings, lists and links, and undoes at once", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Essay", "Start");
  const dialog = await openNote(page, "Essay");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await body.press("ControlOrMeta+End");
  await body.press("Enter");
  await body.evaluate((element) => {
    const data = new DataTransfer();
    data.setData(
      "text/html",
      '<meta charset="utf-8"><style>p{color:red}</style><h2 style="color:red">Method</h2><p>Read <a href="https://example.org/a">the guide</a> <b>first</b>.</p><ul><li>One</li><li>Two</li></ul><blockquote>Quoted words</blockquote><script>window.pwned=1</script>',
    );
    data.setData("text/plain", "Method");
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(body.getByRole("heading", { name: "Method" })).toBeVisible();
  await expect(body.getByRole("link", { name: "the guide" })).toHaveAttribute(
    "href",
    "https://example.org/a",
  );
  await expect(body.getByRole("listitem")).toHaveText(["One", "Two"]);
  await expect(body).toContainText("Quoted words");
  await expect(body).not.toContainText("color:red");
  await body.press("ControlOrMeta+z");
  await expect(body.getByRole("heading", { name: "Method" })).toHaveCount(0);
  await expect(body).toContainText("Start");
});

test("one note links to another, the link leads there and back, also from the archive", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Damson jam", "Two kilos of fruit");
  await capture(page, "Autumn plans", "Make ");
  const dialog = await openNote(page, "Autumn plans");
  const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
  await body.press("ControlOrMeta+End");
  await body.pressSequentially(" @");
  await page.getByRole("combobox", { name: "Mention a person or resource" }).fill("Damson");
  await page.getByRole("option", { name: /Damson jam/ }).click();
  const chip = body.locator('a[data-chip-kind="note"]');
  await expect(chip).toHaveText("Damson jam");
  await expect(dialog.getByRole("status")).toHaveText("Saved");
  await chip.click();
  await page.getByRole("link", { name: "Open Damson jam", exact: true }).click();
  const title = dialog.getByRole("textbox", { name: "Note title", exact: true });
  await expect(title).toHaveValue("Damson jam");
  await dialog
    .getByRole("navigation", { name: "Notes that link here" })
    .getByRole("link", { name: "Autumn plans" })
    .click();
  await expect(title).toHaveValue("Autumn plans");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await card(page, "Damson jam").hover();
  await card(page, "Damson jam").getByRole("button", { name: "Archive note", exact: true }).click();
  await expect(card(page, "Damson jam")).toHaveCount(0);
  await openNote(page, "Autumn plans");
  await chip.click();
  await expect(page.getByText("Deleted, or not shared with you")).toHaveCount(0);
  await page.getByRole("link", { name: "Open Damson jam", exact: true }).click();
  // The address in the link is the one the note had before it was archived.
  await expect(title).toHaveValue("Damson jam");
});

test.describe("with a pod full of things", () => {
  test.beforeEach(async ({ page }) => seedDemoSession(page, { story: true }));

  test("a link to an event, a task or a note that was deleted says so, and can be taken out", async ({
    page,
  }) => {
    test.slow();
    await page.goto("/notes");
    await capture(page, "Damson jam", "Two kilos of fruit");
    await capture(page, "Odds and ends", "Links: ");
    const dialog = await openNote(page, "Odds and ends");
    const body = dialog.getByRole("textbox", { name: "Note body", exact: true });
    const kinds = { event: "Design review", task: "Choose the map colours", note: "Damson jam" };
    // An event used to be offered as a "file".
    for (const [kind, name] of Object.entries(kinds)) {
      await body.press("ControlOrMeta+End");
      await body.pressSequentially(" @");
      await page.getByRole("combobox", { name: "Mention a person or resource" }).fill(name);
      await page
        .getByRole("option", { name: `${name} (${kind})`, exact: true })
        .first()
        .click({ timeout: 30_000 });
      await expect(body.locator(`a[data-chip-kind="${kind}"]`)).toHaveText(name);
    }
    await expect(dialog.getByRole("status")).toHaveText("Saved");
    const files = await body
      .locator("a[data-chip]")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    await page.evaluate(
      async (urls) => {
        for (const url of urls) {
          const gone = await window.__suiteDemoPod?.fetch(url, { method: "DELETE" });
          if (!gone?.ok) throw new Error(`${gone?.status} ${url}`);
        }
      },
      files.map((href) => decodeRef(/[^/=]+$/.exec(href)?.[0] ?? "").replace(/#.*$/, "")),
    );
    await page.reload();
    for (const [kind, name] of Object.entries(kinds)) {
      const chip = body.locator(`a[data-chip-kind="${kind}"]`);
      await expect(chip).toHaveAttribute("data-unreadable", "true");
      await chip.click();
      // It used to look like somebody else's secret: a padlock, "Private or unavailable".
      await expect(page.getByText("Deleted, or not shared with you")).toBeVisible();
      await page.getByRole("button", { name: "Remove link", exact: true }).click();
      await expect(chip).toHaveCount(0);
      await expect(body).toContainText(name);
    }
    await expect(dialog.getByRole("status")).toHaveText("Saved");
  });
});

test("a note whose page closed while it was being saved is there once, and nobody is asked", async ({
  page,
}) => {
  // The pod has the note, but its answer never comes.
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const cutOff: typeof fetch = async (input, init) => {
          const answer = await send(input, init);
          const url = input instanceof Request ? input.url : String(input);
          if (init?.method !== "PUT" || !/\/notes\/quince[^/]*\.ttl$/.test(url)) return answer;
          if (sessionStorage.getItem("cut-off")) return answer;
          sessionStorage.setItem("cut-off", "1");
          return new Promise<Response>(() => {});
        };
        pod = Object.assign(next, { fetch: cutOff });
      },
    });
  });
  await page.goto("/notes");
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill("Quince cheese");
  await page.getByRole("textbox", { name: "Note text", exact: true }).fill("Stir for an hour");
  await page.getByRole("button", { name: "Pin note", exact: true }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("cut-off"))).toBe("1");
  await page.reload();
  await expect(card(page, "Quince cheese")).toHaveCount(1);
  // The box used to come back open, asking the person to look for the note.
  await expect(page.getByText("Your last note was already saved")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Take a note", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Note text", exact: true })).toHaveCount(0);
  await expect(
    card(page, "Quince cheese").getByRole("button", { name: "Unpin note", exact: true }),
  ).toHaveCount(1);
  await page.reload();
  await expect(card(page, "Quince cheese")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Take a note", exact: true })).toBeVisible();
});

test("Shared with me explains itself when nothing was opened yet", async ({ page }) => {
  await page.goto("/notes");
  await navigate(page, "Shared with me");
  await expect(page.getByRole("heading", { name: "Shared with me", level: 1 })).toBeVisible();
  await audit(page, "shared-with-me");
});
