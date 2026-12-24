// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { scenes } from "../../test/photos-scenes";
import { seedDemoSession } from "../demo-session";

/** Holds up or fails requests to the demo's pod, which answers in the page. */
type Trouble = { slow?: number; fail?: string };
declare global {
  interface Window {
    photosTrouble?: Trouble;
  }
}
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.addInitScript(() => {
    type Pod = { fetch: typeof fetch };
    let pod: Pod | undefined;
    window.photosTrouble = JSON.parse(sessionStorage.getItem("trouble") ?? "{}") as Trouble;
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set: (value: Pod | undefined) => {
        pod = value;
        if (!value) return;
        const answer = value.fetch.bind(value);
        value.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const { slow, fail } = window.photosTrouble ?? {};
          if (fail && new RegExp(fail).test(`${method} ${url}`))
            return new Response(null, { status: 500 });
          if (slow && method === "PUT" && url.includes("/photos/originals/"))
            await new Promise((resolve) => setTimeout(resolve, slow));
          return answer(input, init);
        };
      },
    });
  });
});
/** Also for the pages that are loaded after this one. */
const trouble = (page: Page, value: Trouble) =>
  page.evaluate((next) => {
    sessionStorage.setItem("trouble", JSON.stringify(next));
    window.photosTrouble = next;
  }, value);
async function open(page: Page) {
  await page.goto("/photos");
  await holds(page, 30);
}
const holds = (page: Page, count: number) =>
  expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", String(count), {
    // The demo puts its sample photos there first, which takes a busy machine longer.
    timeout: 30_000,
  });
const uploads = (page: Page) => page.getByRole("region", { name: "Uploads", exact: true });
const choose = (page: Page, from: number, to: number) =>
  page.getByLabel("Upload photos and videos", { exact: true }).setInputFiles(
    Array.from({ length: to - from + 1 }, (_, index) => ({
      name: `Many ${from + index}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(scenes[0][0], "base64"),
    })),
  );
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 620;
/** An action on the selection; phones keep some of them in a menu. */
async function act(page: Page, name: string) {
  const bar = page.getByRole("toolbar", { name: "Selected photos", exact: true });
  const button = bar.getByRole("button", { name, exact: true });
  if (await button.isVisible()) return button.click();
  await bar.getByRole("button", { name: "More actions for the selection", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test("many uploads appear as they arrive, pause, go on after a reload and leave out duplicates", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page);
  await trouble(page, { slow: 700 });
  await choose(page, 1, 12);
  const panel = uploads(page);
  await expect(panel.getByRole("progressbar")).toBeVisible();
  // The first photos can be used while the others are on their way.
  await expect(page.getByRole("link", { name: /^Open Many/ }).first()).toBeVisible();
  await panel.getByRole("button", { name: "Pause upload", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Resume upload", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Resume upload", exact: true }).click();
  await page.reload();
  await expect(panel.getByRole("progressbar")).toBeVisible();
  await trouble(page, {});
  await holds(page, 42);
  await panel.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(panel).toBeHidden();
  await choose(page, 11, 13);
  await holds(page, 43);
  await expect(panel).toContainText("2 already in your library");
  await panel.getByRole("button", { name: "Show upload details", exact: true }).click();
  await panel.getByRole("button", { name: "Upload anyway", exact: true }).click();
  await holds(page, 45);
});

test("a photo opens, moves on and closes without a connection", async ({ page, context }) => {
  await open(page);
  // A page from the server for each photo used to put the offline page in place of the app.
  await context.setOffline(true);
  await page.locator("a[data-photo-ref]").first().click();
  const viewer = page.getByRole("dialog");
  await expect(viewer).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toContainText("2 / 30");
  await page.goBack();
  await expect(viewer).toBeHidden();
  await expect(page).toHaveURL(/\/photos$/);
  await expect(page.locator("a[data-photo-ref]").nth(1)).toBeFocused();
  await context.setOffline(false);
});

test("chooses a month or everything, and downloads the choice as one file", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Select photos", exact: true }).click();
  const month = page.locator(".pho-month").first();
  const button = month.locator(".pho-month-head").getByRole("button", { name: /^Select all from/ });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/^\d+ selected$/)).toBeVisible();
  const downloading = page.waitForEvent("download");
  await act(page, "Download");
  expect((await downloading).suggestedFilename()).toBe("photos.zip");
  await button.click();
  await expect(page.getByText("Select photos", { exact: true })).toBeVisible();
  await act(page, "Select all");
  await expect(page.getByText("30 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("a[data-photo-ref]").first().focus();
  await page.keyboard.press("Control+a");
  await expect(page.getByText("30 selected", { exact: true })).toBeVisible();
});

test("shares several photos together, as a new album", async ({ page }) => {
  await open(page);
  await page.locator("a[data-photo-ref]").first().focus();
  await page.keyboard.press(" ");
  await page.keyboard.press("Shift+ArrowRight");
  await act(page, "Share");
  const making = page.getByRole("dialog", { name: "Share 2 items", exact: true });
  await expect(making.getByLabel("Album name", { exact: true })).not.toHaveValue("");
  await making.getByLabel("Album name", { exact: true }).fill("For the family");
  await making.getByRole("button", { name: "Create album and share", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /For the family/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/photos/albums");
  await expect(page.getByRole("link", { name: /^For the family 2/ })).toBeVisible();
});

test("a finger that holds a photo and drags on chooses the ones it passes", async ({ page }) => {
  test.skip(!phone(page), "Touch screens only");
  await open(page);
  const tiles = page.locator(".pho-tile");
  const centre = async (index: number) => {
    const box = await tiles.nth(index).boundingBox();
    if (!box) throw new Error("Not drawn");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const client = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
  await touch("touchStart", await centre(0));
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await touch("touchMove", await centre(2));
  await expect(page.getByText("3 selected", { exact: true })).toBeVisible();
  await touch("touchMove", await centre(4));
  await expect(page.getByText("5 selected", { exact: true })).toBeVisible();
  // Going back takes them out again.
  await touch("touchMove", await centre(1));
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await touch("touchEnd");
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
});

test("a photo that couldn't be restored is left out when the trash is emptied", async ({
  page,
}) => {
  await open(page);
  const names = await page
    .locator("a[data-photo-ref] img")
    .evaluateAll((images) => images.slice(0, 2).map((image) => image.getAttribute("alt")));
  await page.locator("a[data-photo-ref]").first().focus();
  await page.keyboard.press(" ");
  await act(page, "Delete");
  // Shown gone at once; the message with Undo comes when it was saved.
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await holds(page, 29);
  await trouble(page, { fail: "PUT .*/photos/items/" });
  await undo.click();
  await expect(page.getByText("1 photo couldn't be restored.", { exact: false })).toBeVisible();
  await trouble(page, {});
  await page.locator("a[data-photo-ref]").first().focus();
  await page.keyboard.press(" ");
  await act(page, "Delete");
  await expect(undo).toBeVisible();
  await holds(page, 28);
  // Not by address: what couldn't be restored is known for as long as Photos is open.
  const menu = page.getByRole("button", { name: "Toggle sidebar", exact: true });
  if ((page.viewportSize()?.width ?? 1280) < 1024) await menu.click();
  await page.getByRole("link", { name: /^Trash/ }).click();
  await expect(page.locator(".pho-trash-card")).toHaveCount(2);
  await page.getByRole("button", { name: "Empty trash", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Empty trash", exact: true }).click();
  await expect(page.locator(".pho-trash-card")).toHaveCount(1);
  await expect(page.locator(".pho-trash-card")).toContainText(names[0] as string);
});

// Safari can't read the date that an album's page made up for its month, and showed a crash.
test("an album opens where the browser refuses a date that is none", async ({ page }) => {
  await page.addInitScript(() => {
    const Real = Date;
    window.Date = class extends Real {
      constructor(...values: unknown[]) {
        if (typeof values[0] === "string" && values[0].startsWith("-")) super(Number.NaN);
        // @ts-expect-error Every form of the original's arguments.
        else super(...values);
      }
    } as DateConstructor;
  });
  await page.goto("/photos/albums");
  await page.getByRole("link", { name: /Ghent trip/ }).click();
  await expect(page.locator(".pho-tile").first()).toBeVisible();
});
