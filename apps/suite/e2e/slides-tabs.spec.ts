// AUTHORED-BY GPT-6.3 Astra

import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import type { DemoPod } from "../src/lib/demo-pod/pod";
import { seedDemoSession } from "./demo-session";
import { capture } from "./slides-capture";

const notes = (page: Page) => page.getByLabel("Speaker notes", { exact: true });
const title = (page: Page) => page.getByRole("textbox", { name: "Slide title", exact: true });
const saved = (page: Page) => expect(page.locator('.sld-save[data-state="saved"]')).toBeVisible();
async function open(page: Page) {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await title(page).fill("Spring");
  await page.getByLabel("Presentation name", { exact: true }).fill("Seasons");
  await saved(page);
  await expect(page).toHaveURL(/deck=/);
  await expect(page).not.toHaveURL(/draft-/);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(title(other)).toHaveValue("Spring");
  return other;
}

test("two tabs see each other's independent edits and undo only their own", async ({ page }) => {
  const other = await open(page);
  await notes(other).focus();
  await title(page).fill("Early spring");
  await saved(page);
  await expect(title(other)).toHaveValue("Early spring", { timeout: 4_000 });
  await expect(notes(other)).toBeFocused();
  await Promise.all([title(page).fill("Late spring"), notes(other).fill("Mention the daffodils")]);
  await saved(page);
  await saved(other);
  await expect(notes(page)).toHaveValue("Mention the daffodils");
  await expect(title(other)).toHaveValue("Late spring");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(other.getByRole("dialog")).toHaveCount(0);
  // A local demo has no relay. A second tab still receives saved edits.
  await expect(page.locator(".sld-peers")).toHaveCount(0);
  await expect(other.locator(".sld-peers")).toHaveCount(0);
  await other.getByRole("button", { name: /^Undo/ }).click();
  await expect(notes(other)).toHaveValue("");
  await expect(title(other)).toHaveValue("Late spring");
  await saved(other);
  await expect(notes(page)).toHaveValue("");
  await page.reload();
  await expect(title(page)).toHaveValue("Late spring");
  await expect(notes(page)).toHaveValue("");
});
test("words written after another tab moves the file to Trash can be saved separately", async ({
  page,
}) => {
  const other = await open(page);
  const original = other.url();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete presentation" }).click();
  await expect(page.getByText("Deleted “Seasons”")).toBeVisible();
  await page.mouse.move(0, 0);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Object.values(localStorage).some((value) => /trash\\?":\[\{/.test(String(value))),
        ),
      { timeout: 20_000 },
    )
    .toBe(false);
  await notes(other).fill("Pick up the seedlings");
  const dialog = other.getByRole("dialog", { name: /can’t be found/ });
  await expect(dialog).toBeVisible();
  await capture(other, "missing-presentation");
  await dialog.getByRole("button", { name: "Keep mine as a copy" }).click();
  await expect(other.getByLabel("Presentation name", { exact: true })).toHaveValue(
    "Seasons (your copy)",
  );
  await saved(other);
  await expect(other).not.toHaveURL(original);
  await other.reload();
  await expect(notes(other)).toHaveValue("Pick up the seedlings");
  await expect(title(other)).toHaveValue("Spring");
});
test("edits from a closed offline tab join changes saved on another device", async ({ page }) => {
  const other = await open(page);
  await other.evaluate(() =>
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true }),
  );
  await notes(other).fill("Bring the samples");
  await expect
    .poll(() =>
      other.evaluate(() =>
        Object.keys(localStorage).some(
          (key) =>
            key.startsWith("solid-slides:drafts:") &&
            localStorage.getItem(key)?.includes("Bring the samples"),
        ),
      ),
    )
    .toBe(true);
  await other.close();
  await title(page).fill("Summer");
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveValue("Summer");
  await expect(notes(page)).toHaveValue("Bring the samples");
  await saved(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(notes(page)).toHaveValue("Bring the samples");
  await expect(title(page)).toHaveValue("Summer");
});

/** The demo pod runs in the page, so a network route cannot control its responses. */
async function withRefusals(page: Page, opening = false) {
  await seedDemoSession(page);
  await page.addInitScript((opening) => {
    let current: DemoPod | undefined;
    if (opening) sessionStorage.setItem("deny-slides", "open");
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => current,
      set: (pod: DemoPod) => {
        current = pod;
        const original = pod.fetch;
        const restricted: typeof fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const deny = sessionStorage.getItem("deny-slides");
          if (deny === "open" && url.pathname.endsWith("/slides/"))
            return new Response(null, { status: 403 });
          if (deny === "save" && method === "PUT" && /\/slides\/[^/]+\.ttl$/.test(url.pathname)) {
            sessionStorage.setItem(
              "refused-saves",
              String(Number(sessionStorage.getItem("refused-saves")) + 1),
            );
            return new Response(null, { status: 403 });
          }
          return original(input, init);
        };
        Object.defineProperty(pod, "fetch", { configurable: true, value: restricted });
      },
    });
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("solid-slides:drafts:") && sessionStorage.getItem("device-full"))
        throw new DOMException("Storage full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  }, opening);
  await page.goto("/slides");
}
test("a refused listing explains access and opens after an explicit retry", async ({ page }) => {
  await withRefusals(page, true);
  await expect(page.getByText(/doesn't let Slides open/)).toBeVisible();
  await capture(page, "refused-list");
  await page.evaluate(() => sessionStorage.removeItem("deny-slides"));
  await page.getByRole("button", { name: /try again|retry/i }).click();
  await expect(page.getByRole("button", { name: "Blank", exact: true })).toBeVisible();
});
test("a refused save and full storage leave the latest words available to download and retry", async ({
  page,
}) => {
  await withRefusals(page);
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await title(page).fill("New research");
  await saved(page);
  await page.evaluate(() => sessionStorage.setItem("deny-slides", "save"));
  await notes(page).fill("Keep these notes");
  await expect(page.getByText(/permission to save here/)).toBeVisible();
  await capture(page, "refused-save");
  await page.evaluate(() => sessionStorage.setItem("device-full", "1"));
  await notes(page).fill("Keep these notes too");
  await expect(
    page.getByText(/Keep this page open. Your changes are not backed up./),
  ).toBeVisible();
  await capture(page, "device-full");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Markdown", exact: true }).click();
  expect(await readFile(await (await download).path(), "utf8")).toContain("Keep these notes too");
  await page.evaluate(() => {
    dispatchEvent(new Event("online"));
    dispatchEvent(new Event("focus"));
  });
  await expect(notes(page)).toHaveValue("Keep these notes too");
  expect(await page.evaluate(() => sessionStorage.getItem("refused-saves"))).toBe("1");
  await page.evaluate(() => {
    sessionStorage.removeItem("device-full");
    sessionStorage.removeItem("deny-slides");
  });
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(notes(page)).toHaveValue("Keep these notes too");
});
