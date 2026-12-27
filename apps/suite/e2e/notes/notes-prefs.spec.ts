// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { CDPSession, Page } from "@playwright/test";
import { capture, card, expect, test } from "../fixtures/notes";
import { historySettled } from "../history";

const FILE = "settings/suite/notes.ttl";
const titles = (page: Page) => page.locator(".notes-card h3");

/** What this browser kept is gone, as on another device; the demo pod stays. */
async function onAnotherDevice(page: Page) {
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("suite.notes.")) localStorage.removeItem(key);
  });
  await page.reload();
}
const unsent = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("suite.notes.prefs.") && key.includes(":unsent:"))
      .map((key) => localStorage.getItem(key)),
  );
/** Count writes of the settings document, and other requests for it, from the next load on. */
async function watchFile(page: Page) {
  await page.addInitScript((file) => {
    const seen: string[] = [];
    Object.assign(window, { notesPrefsRequests: seen });
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const watched: typeof fetch = (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (url.includes(file.slice(0, file.lastIndexOf("/") + 1)))
            seen.push(init?.method ?? "GET");
          return send(input, init);
        };
        pod = Object.assign(next, { fetch: watched });
      },
    });
  }, FILE);
  return () =>
    page.evaluate(() => (window as unknown as { notesPrefsRequests: string[] }).notesPrefsRequests);
}

test("pins, colours and order follow the person to another browser", async ({ page }) => {
  const requests = await watchFile(page);
  await page.goto("/notes");
  for (const title of ["Apples", "Bread", "Candles"]) await capture(page, title, "To buy");
  await expect(titles(page)).toHaveText(["Candles", "Bread", "Apples"]);
  expect(await requests()).toEqual(["GET"]);
  await card(page, "Apples").hover();
  await card(page, "Apples").getByRole("button", { name: "Pin note", exact: true }).click();
  await expect(titles(page)).toHaveText(["Apples", "Candles", "Bread"]);
  await card(page, "Bread").hover();
  const colour = card(page, "Bread").getByRole("button", { name: "Note colour", exact: true });
  await colour.click();
  await page.getByTitle("Teal", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(card(page, "Bread")).toHaveAttribute("data-note-colour", "teal");
  // Escape returns focus to Bread only once the colour picker has closed.
  await expect(page.getByRole("dialog", { name: "Note colour", exact: true })).toBeHidden();
  await expect(colour).toBeFocused();
  await historySettled(page);
  const candles = card(page, "Candles").locator(".notes-card-body");
  await candles.focus();
  await expect(candles).toBeFocused();
  await page.keyboard.press("Shift+J");
  await expect(titles(page)).toHaveText(["Apples", "Bread", "Candles"]);
  await expect(page.getByRole("status").filter({ hasText: "Moved to 2 of 2" })).toHaveCount(1);
  await expect(candles).toBeFocused();
  await expect.poll(() => unsent(page)).toEqual(["[]"]);
  await onAnotherDevice(page);
  await expect(titles(page)).toHaveText(["Apples", "Bread", "Candles"]);
  await expect(page.getByRole("heading", { name: "Pinned", exact: true })).toBeVisible();
  await expect(card(page, "Bread")).toHaveAttribute("data-note-colour", "teal");
  // Only looking writes nothing, and asks once.
  await page.waitForTimeout(1500);
  expect(await requests()).toEqual(["GET"]);
});

test("a pin just before leaving is kept, and what an earlier version kept moves to the pod", async ({
  page,
}) => {
  await page.goto("/notes");
  await capture(page, "Passport", "Renew in May");
  const url = await card(page, "Passport").getAttribute("data-note-url");
  await card(page, "Passport").hover();
  await card(page, "Passport").getByRole("button", { name: "Pin note", exact: true }).click();
  await page.goto("/home");
  await page.goto("/notes");
  await expect.poll(() => unsent(page)).toEqual(["[]"]);
  await onAnotherDevice(page);
  await expect(page.getByRole("heading", { name: "Pinned", exact: true })).toBeVisible();
  // As the version before this one left it: a colour on the device, and no record of changes.
  await page.evaluate((note) => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("suite.notes.prefs.")) {
        if (key.includes(":unsent:")) localStorage.removeItem(key);
        else
          localStorage.setItem(
            key,
            JSON.stringify({ pinned: [], colours: { [note as string]: "pink" }, order: [] }),
          );
      }
  }, url);
  await page.reload();
  await expect(card(page, "Passport")).toHaveAttribute("data-note-colour", "pink");
  await expect(page.getByRole("heading", { name: "Pinned", exact: true })).toBeVisible();
  await expect.poll(() => unsent(page)).toEqual(["[]"]);
  await onAnotherDevice(page);
  await expect(card(page, "Passport")).toHaveAttribute("data-note-colour", "pink");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  const touch = (cdp: CDPSession, type: string, points: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: points,
    });

  test("a held card is dragged to its place, a swipe scrolls and a hold still selects", async ({
    page,
  }) => {
    await page.goto("/notes");
    for (let index = 1; index <= 8; index++)
      await capture(page, `Note ${index}`, "One\nTwo\nThree\nFour\nFive");
    await expect(titles(page).first()).toHaveText("Note 8");
    const cdp = await page.context().newCDPSession(page);
    const middle = async (title: string) => {
      const box = await card(page, title).boundingBox();
      if (!box) throw new Error("The card has no box");
      return { x: box.x + box.width / 2, y: box.y + 24, height: box.height };
    };
    const heading = page.getByRole("heading", { name: "1 selected", exact: true });
    const scrolled = () =>
      card(page, "Note 8").evaluate((element) => element.getBoundingClientRect().top);

    const from = await middle("Note 8");
    const to = await middle("Note 7");
    await touch(cdp, "touchStart", [from]);
    await expect(heading).toBeVisible();
    const before = await scrolled();
    for (let step = 1; step <= 10; step++)
      await touch(cdp, "touchMove", [
        {
          x: from.x + ((to.x - from.x) * step) / 10,
          y: from.y + ((to.y + to.height - 40 - from.y) * step) / 10,
        },
      ]);
    await expect(card(page, "Note 8")).toHaveAttribute("data-dragging", "true");
    await expect(heading).toBeHidden();
    await touch(cdp, "touchEnd", []);
    await expect(titles(page).first()).toHaveText("Note 7");
    await expect(titles(page).nth(1)).toHaveText("Note 8");
    await expect(page.getByRole("dialog", { name: "Edit note", exact: true })).toHaveCount(0);

    // Setting off at once scrolls the page.
    const start = await middle("Note 6");
    const top = await scrolled();
    expect(Math.abs(before - top)).toBeLessThan(400);
    await touch(cdp, "touchStart", [start]);
    for (let step = 1; step <= 10; step++)
      await touch(cdp, "touchMove", [{ x: start.x, y: start.y - step * 15 }]);
    await touch(cdp, "touchEnd", []);
    await expect.poll(scrolled).toBeLessThan(top - 60);
    await expect(titles(page).first()).toHaveText("Note 7");
    await expect(heading).toBeHidden();

    // Holding without moving selects, as before.
    await touch(cdp, "touchStart", [await middle("Note 5")]);
    await expect(heading).toBeVisible();
    await touch(cdp, "touchEnd", []);
    await expect(heading).toBeVisible();

    await expect.poll(() => unsent(page)).toEqual(["[]"]);
    await onAnotherDevice(page);
    await expect(titles(page).first()).toHaveText("Note 7");
  });
});
