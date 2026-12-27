// AUTHORED-BY Codex GPT-6
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { expect, type Page, test } from "@playwright/test";
import { FRIENDS_ROOT } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

const row = (page: Page, name: string) =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

async function folder(page: Page) {
  await page.goto("/drive/my");
  await row(page, "Harbour Map").press("Enter");
  await expect(row(page, "Map sketch.svg")).toBeVisible();
}

test("Escape returns focus to the same file after either of its two menus", async ({ page }) => {
  await folder(page);
  const file = row(page, "Map sketch.svg");
  const more = file.getByRole("button", { name: "More actions for Map sketch.svg" });
  const share = page.getByRole("menuitem", { name: "Share", exact: true });
  await expect(share).toHaveCount(0);
  for (const open of [() => file.press("Shift+F10"), () => more.click()]) {
    await open();
    await expect(share).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(share).toHaveCount(0);
    await expect
      .poll(() => file.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
  }
});

test("a dismissed folder name survives Back and a reload, and clears after Create", async ({
  page,
}) => {
  await folder(page);
  const address = page.url();
  const open = async () => {
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: /^New folder/ }).click();
    const field = page.getByRole("textbox", { name: "Folder name", exact: true });
    await expect(field).toBeFocused();
    return field;
  };
  const first = await open();
  const name = "Café receipts for June";
  await first.fill(name);
  if (phone(page)) await page.goBack();
  else await first.press("Escape");
  await expect(first).toBeHidden();
  await expect(page).toHaveURL(address);
  await page.reload();
  const second = await open();
  await expect(second).toHaveValue(name);
  await second.press("End");
  await second.pressSequentially(" 2027");
  await second.press("Enter");
  await expect(row(page, `${name} 2027`)).toBeVisible();
  await expect(await open()).toHaveValue("Untitled folder");
});

test("filters a folder without replacing the page and Back restores its contents", async ({
  page,
}) => {
  await folder(page);
  const address = page.url();
  await expect(row(page, "Interview notes.md")).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.sameDrivePage = "yes";
  });
  await page.getByRole("button", { name: /^Type/ }).click();
  await page.getByRole("menuitemcheckbox", { name: "Images", exact: true }).click();
  await expect(page).toHaveURL(/\?type=/);
  await expect(row(page, "Interview notes.md")).toHaveCount(0);
  await expect(row(page, "Map sketch.svg")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitemcheckbox", { name: "Images" })).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-same-drive-page", "yes");
  await expect(page).toHaveURL(/\?type=/);
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(row(page, "Interview notes.md")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-same-drive-page", "yes");
});

test("My Drive usage fits inside the total and Settings explains the sample files", async ({
  page,
}) => {
  await page.goto("/drive/my");
  await expect(row(page, "Harbour Map")).toBeVisible();
  if (phone(page))
    await page
      .getByRole("button", { name: /menu|sidebar/i })
      .first()
      .click();
  const meter = page.locator(".drv-usage");
  await expect(meter.getByText("Sample files don't use storage.")).toBeVisible();
  function bytes(label: string) {
    const match = /([\d.,]+) (B|KB|MB|GB)\b/.exec(label);
    if (!match) throw new Error(`No measurement in ${label}`);
    return (
      Number(match[1]?.replaceAll(",", "")) *
      1000 ** ["B", "KB", "MB", "GB"].indexOf(match[2] as string)
    );
  }
  const part = bytes(await meter.locator("strong").innerText());
  await meter.getByRole("link", { name: "See all your storage" }).click();
  const section = page.getByRole("region", { name: "Storage usage" });
  await expect(section).toContainText("Sample files come with the demo");
  await expect(section).toContainText("used (no limit reported)");
  const total = bytes(await section.innerText());
  expect(part).toBeGreaterThan(0);
  expect(total).toBeGreaterThan(part);
  await expect(page.getByRole("region", { name: "Largest items" })).not.toContainText(
    "Gulls on the wall.jpg",
  );
});

test("Shared with me opens a real document and keeps its title and the date it was shared", async ({
  page,
}) => {
  await page.goto("/shared");
  const item = page.getByRole("main").getByRole("listitem").filter({ hasText: "Launch plan" });
  await expect(item).toHaveCount(1);
  const shared = await item.locator("time").getAttribute("datetime");
  expect(shared).toBeTruthy();
  await item.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/docs\/d\//);
  await expect(page.getByText("Read every page aloud once", { exact: true }).first()).toBeVisible();
  await page.goto("/shared");
  await expect(item).toHaveCount(1);
  await expect(item.locator("time")).toHaveAttribute("datetime", shared as string);
  await expect(page.getByRole("main").getByText("launch.ttl")).toHaveCount(0);
});

test("a friend's folder lists a document without reading it until it is opened", async ({
  page,
}) => {
  const directory = `${FRIENDS_ROOT}drive/Planning/`;
  const pointer = `${directory}launch.shortcut.ttl`;
  const document = `${FRIENDS_ROOT}docs/launch.ttl`;
  const body = await serializeBookmark(pointer, {
    url: document,
    title: "Launch plan",
    created: new Date(),
  });
  const friend = createDemoPod({
    root: FRIENDS_ROOT,
    seed: [{ path: pointer.slice(FRIENDS_ROOT.length), body, contentType: "text/turtle" }],
  });
  const files = await Promise.all(
    [directory, pointer].map(async (url) => {
      const response = await friend.fetch(url);
      expect(response.ok).toBe(true);
      return { url, headers: Object.fromEntries(response.headers), body: await response.text() };
    }),
  );
  await page.addInitScript(
    ({ files, document }) => {
      let pod: typeof window.__suiteDemoPod;
      Object.defineProperty(window, "__suiteDemoPod", {
        get: () => pod,
        set(next: NonNullable<typeof pod>) {
          if (pod === next) return;
          const send = next.fetch;
          const checked: typeof fetch = async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            if (url === document) sessionStorage.setItem("opened-doc", "yes");
            const found = files.find((file) => file.url === url);
            if (!found) return send(input, init);
            const headers = new Headers(found.headers);
            headers.set("wac-allow", 'user="read",public=""');
            return new Response(init?.method === "HEAD" ? null : found.body, { headers });
          };
          pod = Object.assign(next, { fetch: checked });
        },
      });
    },
    { files, document },
  );
  await page.goto(`/drive/f/${encodeRef(directory)}`);
  const launch = row(page, "Launch plan");
  await expect(launch).toBeVisible();
  await expect(launch).toHaveAttribute("data-url", pointer);
  await expect(launch).not.toContainText("shortcut.ttl");
  expect(await page.evaluate(() => sessionStorage.getItem("opened-doc"))).toBeNull();
  await launch.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/docs/d/${encodeRef(document)}`));
  await expect(page.getByText("Read every page aloud once", { exact: true }).first()).toBeVisible();
});

test("Documents and Recent show when slides were last edited", async ({ page }) => {
  await page.goto("/slides");
  await expect(page.getByText("A greener neighbourhood", { exact: true }).first()).toBeVisible();
  for (const path of ["/drive/documents", "/drive/recent"]) {
    await page.goto(path);
    const studio = page.locator('tr[data-url$="/slides/sample-studio.ttl"]');
    const garden = page.locator('tr[data-url$="/slides/sample-garden.ttl"]');
    await expect(studio).toContainText(/2 days ago/);
    await expect(garden).toContainText("A greener neighbourhood");
    await expect(garden).not.toContainText(/just now|minute|hour ago/i);
  }
});
