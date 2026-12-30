// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Where a document is kept, who can open it, and what happens when the pod says no. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { decodeRef, encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page, { story: true });
});

const bodyOf = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const saved = (page: Page) =>
  expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible({
    timeout: 15_000,
  });
const resourceOf = (page: Page) =>
  decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);

/** Lets the tab turn the pod's answer to every write into a 403, as after access was withdrawn. */
async function refusable(page: Page) {
  await page.addInitScript(() => {
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const asked: typeof fetch = async (input, init) => {
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const url = input instanceof Request ? input.url : String(input);
          if (
            method === "PUT" &&
            url.endsWith(".shortcut.ttl") &&
            sessionStorage.getItem("refuse-filing")
          )
            return new Response(null, { status: 503 });
          if (
            method === "PUT" &&
            url.endsWith(".shortcut.ttl") &&
            sessionStorage.getItem("hold-filing")
          ) {
            sessionStorage.removeItem("hold-filing");
            await new Promise<void>((resolve) =>
              window.addEventListener("keydown", () => resolve(), { once: true }),
            );
          }
          if (
            method === "PUT" &&
            url.includes("/assets/") &&
            sessionStorage.getItem("refuse-picture")
          ) {
            sessionStorage.setItem("picture-address", url);
            return new Response(null, { status: 403 });
          }
          if (
            method === "PUT" &&
            url.includes("/assets/") &&
            sessionStorage.getItem("pause-picture")
          ) {
            sessionStorage.setItem("picture-address", url);
            return new Promise<Response>(() => {});
          }
          if (
            method === "PUT" &&
            url.includes("/docs/") &&
            url.endsWith(".ttl") &&
            sessionStorage.getItem("pause-save")
          ) {
            sessionStorage.setItem("saving-address", url);
            return new Promise<Response>(() => {});
          }
          return sessionStorage.getItem("refuse") && !["GET", "HEAD"].includes(method)
            ? new Response(null, { status: 403 })
            : send(input, init);
        };
        pod = Object.assign(next, { fetch: asked });
      },
    });
  });
}

test("names a new document's file after its title, and says in the list and the header who it is shared with", async ({
  page,
}, info) => {
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  await body.pressSequentially("Harbour walk in spring", { delay: 90 });
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  expect(resourceOf(page)).toMatch(/\/harbour-walk-in-spring[^/]*\.ttl$/);

  const share = page.getByRole("button", { name: "Share", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  const dialog = page.getByRole("dialog", { name: "Share Harbour walk in spring" });
  await dialog.getByRole("combobox", { name: "General access", exact: true }).click();
  await page.getByRole("option", { name: "Anyone with the link", exact: true }).click();
  await expect(dialog.getByText("Sharing saved", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(
    page.getByRole("button", { name: "Share", exact: true, description: "Shared: Link" }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("header.png") });

  await page.getByRole("link", { name: "Back to documents" }).click();
  const row = page.getByRole("row", { name: /Harbour walk in spring/ });
  await expect(row.locator(".docs-shared-with")).toHaveText("Link");
  await expect(row.locator(".docs-shared-with")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.body.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("list.png") });
});

test("the list is where it was left after opening a document and going back", async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 375, height: 420 });
  await page.goto("/docs");
  const last = page.locator(".docs-table tbody tr").last().getByRole("link").first();
  await expect(last).toBeVisible();
  const top = () => page.locator(".suite-main").evaluate((main) => main.scrollTop);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(top).toBeGreaterThan(40);
  const left = await top();
  for (const back of [
    () => page.goBack(),
    () => page.getByRole("link", { name: "Back to documents" }).click(),
  ]) {
    await last.click();
    await expect(bodyOf(page)).toBeVisible({ timeout: 20_000 });
    await back();
    await expect(last).toBeVisible();
    await expect.poll(top).toBe(left);
  }
});

test("changes a document no longer takes stay on the device, can be kept as a copy, and are saved once it takes them", async ({
  page,
}, info) => {
  await refusable(page);
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  await body.pressSequentially("Rota for June");
  await saved(page);
  // A new document gets its own address a moment after it is saved.
  await expect(page).toHaveURL(/\/docs\/d\//);
  const original = page.url();
  await page.evaluate(() => sessionStorage.setItem("refuse", "1"));
  await body.pressSequentially(" and July");
  const notice = page
    .getByRole("alert")
    .filter({ hasText: "You can no longer change this document" });
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("status").filter({ hasText: "Kept on this device" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("refused.png") });
  // Nothing written is lost over a reload, and it is saved once the pod takes it again.
  await page.reload();
  await expect(page.getByText("Rota for June and July").first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => sessionStorage.removeItem("refuse"));
  await saved(page).catch(() => page.reload());
  await saved(page);
  expect(page.url()).toBe(original);
  await expect(body).toHaveText("Rota for June and July");
  await expect(notice).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem("refuse", "1"));
  await body.press("End");
  await body.pressSequentially(" too");
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => sessionStorage.removeItem("refuse"));
  await notice
    .getByRole("button", { name: "Keep my changes as a copy" })
    .or(page.getByRole("button", { name: "Keep my changes as a copy" }))
    .first()
    .click();
  await expect(page).not.toHaveURL(original);
  await expect(body).toHaveText("Rota for June and July too");
});

test("keeps a picture and its keyboard description when the tab closes during upload", async ({
  page,
  context,
}, info) => {
  await refusable(page);
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  await page.keyboard.type("Summer walk");
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  const where = page.url();
  await page.evaluate(() => sessionStorage.setItem("pause-picture", "1"));
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="108"><rect width="256" height="108" fill="lightblue"/><circle cx="184" cy="46" r="22" fill="gold"/><path fill="seagreen" d="M0 52Q110 108 256 64V108H0Z"/></svg>';
  await page
    .getByLabel("Upload image", { exact: true })
    .setInputFiles({ name: "walk.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  const card = page.getByRole("dialog", { name: "Describe the picture", exact: true });
  await expect(card).toBeVisible();
  await expect(body).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(card.getByLabel(/Describe this picture/)).toBeFocused();
  await expect(card.getByRole("status")).toContainText("Press Enter to save");
  await page.keyboard.type("Sun over the green hills");
  // The local picture is visible before its first upload has even completed.
  await expect
    .poll(() => body.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(card.locator("img")).toBeVisible();
  await page.screenshot({
    path: `e2e/screenshots/docs-picture-description-${info.project.name}.png`,
  });
  await page.keyboard.press("Enter");
  await expect(card).toBeHidden();
  await expect(body).toBeFocused();
  await page.keyboard.type("A clear day");
  await expect(body).toContainText("A clear day");
  await saved(page);
  const address = await page.evaluate(() => sessionStorage.getItem("picture-address"));
  expect(address).toMatch(/\/assets\/.*\.svg$/);
  const count = () =>
    page.evaluate(async () => {
      const entry = (await indexedDB.databases()).find(({ name }) =>
        name?.startsWith("suite.docs.pictures:"),
      );
      if (!entry?.name) return 0;
      return new Promise<number>((resolve, reject) => {
        const db = indexedDB.open(entry.name as string);
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const request = db.result.transaction("items").objectStore("items").count();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          db.result.close();
        };
      });
    });
  await expect.poll(count).toBe(1);
  await page.close();
  const back = await context.newPage();
  await seedDemoSession(back, { story: true });
  await back.goto(where);
  const reopened = bodyOf(back);
  await expect(reopened).toContainText("A clear day", { timeout: 20_000 });
  const picture = reopened.getByRole("img", { name: "Sun over the green hills" });
  await expect(picture).toHaveAttribute("data-docs-image-state", "loaded");
  await expect
    .poll(() =>
      back.evaluate(
        async (url) => (await window.__suiteDemoPod?.fetch(url))?.text(),
        address as string,
      ),
    )
    .toBe(svg);
  await back.reload();
  await expect(picture).toHaveAttribute("data-docs-image-state", "loaded");
});

test("keeps a picture when access is refused and lets the writer retry by keyboard", async ({
  page,
}, info) => {
  await refusable(page);
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20000 });
  await page.keyboard.insertText("On the coast");
  await saved(page);
  await page.evaluate(() => sessionStorage.setItem("refuse-picture", "1"));
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="100"><rect width="220" height="100" fill="lightblue"/><path d="M0 45H220V100H0Z" fill="steelblue"/></svg>';
  await page
    .getByLabel("Upload image", { exact: true })
    .setInputFiles({ name: "sea.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  await page.getByLabel(/Describe this picture/).fill("Calm sea");
  await page.keyboard.press("Enter");
  const refused = body.getByRole("alert");
  await expect(refused).toContainText("You don't have access");
  await expect(refused).toContainText("saved on this device");
  await saved(page);
  const retry = refused.getByRole("button", { name: "Try again" });
  await retry.focus();
  await page.screenshot({ path: `e2e/screenshots/docs-picture-refused-${info.project.name}.png` });
  await page.evaluate(() => sessionStorage.removeItem("refuse-picture"));
  await page.keyboard.press("Enter");
  await expect(refused).toBeHidden();
  await expect(body).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const url = sessionStorage.getItem("picture-address");
        return url && (await window.__suiteDemoPod?.fetch(url))?.text();
      }),
    )
    .toBe(svg);
  await page.reload();
  await expect(body.getByRole("img", { name: "Calm sea" })).toHaveAttribute(
    "data-docs-image-state",
    "loaded",
  );
});
test("keeps a picture replacement and caption through a tab closing mid-upload", async ({
  page,
  context,
}, info) => {
  await refusable(page);
  await page.goto("/docs/new");
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20000 });
  await page.keyboard.insertText("Hill walk");
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  const where = page.url();
  const landscape = (sky: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="108"><rect width="240" height="108" fill="${sky}"/><path fill="seagreen" d="M0 65 L85 22 L240 80 V108 H0Z"/></svg>`;
  await page.getByLabel("Upload image", { exact: true }).setInputFiles({
    name: "dawn.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(landscape("lightblue")),
  });
  await page.getByLabel(/Describe this picture/).fill("The hill in the morning");
  await page.keyboard.press("Enter");
  const first = body.getByRole("img", { name: "The hill in the morning" });
  await expect(first).toHaveAttribute("data-docs-image-state", "loaded");
  await saved(page);
  await page.evaluate(() => sessionStorage.setItem("pause-picture", "1"));
  await first.click();
  await page
    .getByRole("toolbar", { name: "Selection formatting" })
    .getByRole("button", { name: "Alt text", exact: true })
    .click();
  const details = page.getByRole("dialog", { name: "Image alt text" });
  const evening = landscape("peachpuff");
  await details.getByLabel("Replacement image").setInputFiles({
    name: "evening.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(evening),
  });
  await details.getByLabel(/Describe this image/).fill("The hill in the evening");
  await details.getByLabel("Caption (optional)").fill("After the walk");
  for (const name of ["Cancel", "Replace image"])
    await expect(details.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    animations: "disabled",
    path: `e2e/screenshots/docs-picture-replace-${info.project.name}.png`,
  });
  await details.getByRole("button", { name: "Replace image", exact: true }).click();
  await expect(details).toBeHidden();
  await expect(body).toContainText("After the walk");
  await expect(body.getByRole("img", { name: "The hill in the evening" })).toHaveAttribute(
    "data-docs-image-state",
    "loaded",
  );
  await saved(page);
  const address = () => page.evaluate(() => sessionStorage.getItem("picture-address"));
  await expect.poll(address).toMatch(/\/assets\/.*\.svg$/);
  const replacement = await address();
  await page.close();
  const back = await context.newPage();
  await seedDemoSession(back, { story: true });
  await back.goto(where);
  await expect(bodyOf(back)).toContainText("After the walk", { timeout: 20000 });
  const picture = bodyOf(back).getByRole("img", { name: "The hill in the evening" });
  await expect(picture).toHaveAttribute("data-docs-image-state", "loaded");
  await expect
    .poll(() =>
      back.evaluate(
        async (url) => (await window.__suiteDemoPod?.fetch(url))?.text(),
        replacement as string,
      ),
    )
    .toBe(evening);
  await back.reload();
  await expect(picture).toHaveAttribute("data-docs-image-state", "loaded");
});
function driveFolder(page: Page) {
  const row = (name: string) =>
    page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
  const open = async () => {
    await page.goto("/drive/my");
    if ((page.viewportSize()?.width ?? 0) < 768) await row("Lisbon").click();
    else await row("Lisbon").dblclick();
    await expect(page.getByRole("heading", { name: "Lisbon", exact: true })).toBeVisible();
  };
  return { row, open };
}

async function newInFolder(page: Page) {
  const { row, open } = driveFolder(page);
  await open();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Document", exact: true }).click();
  const body = bodyOf(page);
  await expect(body).toBeFocused({ timeout: 20_000 });
  return { row, open };
}

test("files a new document in the open Drive folder when leaving before the first save", async ({
  page,
}) => {
  const { row, open } = await newInFolder(page);
  const title = "Hillside directions";
  await page.keyboard.insertText(title);
  await expect(page).toHaveURL(/\/docs\/new\?/);
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await expect(page.getByRole("link", { name: new RegExp(title) }).first()).toBeVisible({
    timeout: 20_000,
  });
  await open();
  await expect(row(title)).toHaveCount(1);
});

test("keeps every word in the document while folder sharing becomes available", async ({
  page,
}, info) => {
  await refusable(page);
  await newInFolder(page);
  await page.evaluate(() => sessionStorage.setItem("hold-filing", "1"));
  const body = bodyOf(page);
  const before = "Take the path";
  const during = " along the river";
  const after = " and over the bridge";
  await page.keyboard.type(before);
  const review = page.getByRole("button", { name: "Review sharing" });
  // The next keystroke releases the first save, even on a fast device.
  await page.waitForFunction(() => !sessionStorage.getItem("hold-filing"));
  await expect(review).toHaveCount(0);
  await Promise.all([page.keyboard.type(during, { delay: 60 }), expect(review).toBeVisible()]);
  await page.keyboard.type(after);
  await expect(body).toBeFocused();
  await expect(body).toHaveText(before + during + after);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Document title" })).toHaveValue(
    before + during + after,
  );
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  const documentUrl = page.url();
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await expect(review).toBeVisible();
  await expect(page.getByRole("status").filter({ has: review })).toContainText(
    before + during + after,
  );
  await page.screenshot({ path: info.outputPath("docs-review-list.png") });
  await page
    .getByRole("button", {
      name: (page.viewportSize()?.width ?? 1280) < 768 ? "More apps" : "Apps",
      exact: true,
    })
    .filter({ visible: true })
    .click();
  await page
    .getByRole("dialog", { name: "Apps", exact: true })
    .getByRole("link", { name: "Drive", exact: true })
    .click();
  await expect(page).toHaveURL(/\/drive(?:\/my)?\/?$/);
  const offer = page.getByRole("dialog", { name: /^Share with .* who can open Lisbon\?$/ });
  await expect(offer.getByText(before + during + after, { exact: true })).toBeVisible();
  await offer.getByRole("button", { name: "Keep existing access" }).click();
  await expect(offer).toBeHidden();
  await page.goto(documentUrl);
  await expect(body).toHaveText(before + during + after);
});

test("Try again files the document once and leaves a removed shortcut out of the folder", async ({
  page,
}, info) => {
  await refusable(page);
  const { row, open } = await newInFolder(page);
  await page.evaluate(() => sessionStorage.setItem("refuse-filing", "1"));
  const draft = new URL(page.url()).searchParams.get("draft");
  if (!draft) throw new Error("Missing draft");
  const title = "Directions to the gardens";
  await page.keyboard.insertText(title);
  const retry = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "We couldn’t add it to the folder" })
    .getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await page.screenshot({ path: info.outputPath("retry-folder.png") });
  await page.evaluate(() => sessionStorage.removeItem("refuse-filing"));
  await retry.click();
  await expect(bodyOf(page)).toHaveText(title);
  await page.getByRole("button", { name: "Review sharing" }).click();
  await page.getByRole("button", { name: "Keep existing access" }).click();
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  // Check this before opening Drive. Opening the folder can itself finish an interrupted request.
  await expect
    .poll(() =>
      page.evaluate(async (draftId) => {
        const { name } =
          (await indexedDB.databases()).find(
            ({ name }) => name?.startsWith("suite.docs.draft:") && name.includes(draftId),
          ) ?? {};
        if (!name) return;
        return new Promise<unknown>((resolve, reject) => {
          const open = indexedDB.open(name);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const marker = db.transaction("custom").objectStore("custom").get("startFolder");
            marker.onsuccess = () => resolve(marker.result);
            marker.onerror = () => reject(marker.error);
            db.close();
          };
        });
      }, draft),
    )
    .toBe("");
  const documentUrl = page.url();
  await open();
  await expect(row(title)).toHaveCount(1);
  await row(title).press("Shift+F10");
  await page.getByRole("menuitem", { name: "Remove from folder", exact: true }).click();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: `Removed ${title} from Lisbon` }),
  ).toBeVisible();
  await expect(row(title)).toHaveCount(0);
  await page.goto(documentUrl);
  await expect(bodyOf(page)).toHaveText(title);
  await page.getByRole("link", { name: "Back to documents" }).click();
  await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();
  await open();
  await expect(row(title)).toHaveCount(0);
});

test("explains access when the document is added to a shared folder", async ({ page }, info) => {
  await newInFolder(page);
  await page.keyboard.insertText("Afternoon walks");
  await expect(page).toHaveURL(/\/docs\/d\//);
  const review = page.getByRole("button", { name: "Review sharing" });
  await expect(review).toBeVisible();
  await expect(page.getByRole("status").filter({ has: review })).toContainText("Added to Lisbon");
  await expect(review).toHaveAccessibleDescription("Added to Lisbon Access unchanged");
  const checkSharing = async () => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ target }) => target)])).toEqual([]);
  };
  await checkSharing();
  await page.screenshot({ path: info.outputPath("docs-review-sharing.png") });
  // The outline can sit between the editor and the offer on a wide screen.
  for (
    let step = 0;
    step < 4 && !(await review.evaluate((button) => button === document.activeElement));
    step++
  )
    await page.keyboard.press("Shift+Tab");
  await expect(review).toBeFocused();
  await page.keyboard.press("Enter");
  const offer = page.getByRole("dialog", { name: /^Share with .* who can open Lisbon\?$/ });
  await expect(offer).toContainText("Added to Lisbon. People who can open the folder can see the");
  await checkSharing();
  await page.screenshot({ path: info.outputPath("docs-in-folder.png"), animations: "disabled" });
  await offer.getByRole("button", { name: "Keep existing access" }).click();
  await expect(offer).toHaveCount(0);
  await expect(bodyOf(page)).toBeFocused();
  await expect(bodyOf(page)).toContainText("Afternoon walks");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share Afternoon walks" });
  await expect(dialog.getByRole("combobox", { name: "General access", exact: true })).toContainText(
    "Restricted",
  );
  await expect(
    dialog.getByRole("region", { name: "People with access" }).getByRole("listitem"),
  ).toHaveCount(1);
});

test("returning to Drive finishes filing the first page after the tab closes", async ({
  page,
  context,
}) => {
  await refusable(page);
  await newInFolder(page);
  await page.evaluate(() => sessionStorage.setItem("pause-save", "1"));
  const title = "Bus timetable";
  await page.keyboard.insertText(title);
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("saving-address")))
    .toMatch(/\/docs\/bus-timetable[^/]*\.ttl$/);
  await page.close();

  const back = await context.newPage();
  await seedDemoSession(back, { story: true });
  const { row, open } = driveFolder(back);
  await open();
  await expect(row(title)).toHaveCount(1, { timeout: 20000 });
  await back.reload();
  await expect(row(title)).toHaveCount(1);
  if ((back.viewportSize()?.width ?? 0) < 768) await row(title).click();
  else await row(title).dblclick();
  await expect(bodyOf(back)).toContainText(title);
});

test("opening a supplied address cannot put a new document in a shared folder", async ({
  page,
}) => {
  const { row, open } = driveFolder(page);
  await open();
  const ref = new URL(page.url()).pathname.split("/drive/f/")[1];
  if (!ref) throw Error("Expected the open folder");
  await page.goto(`/docs/new?folder=${encodeRef(decodeRef(ref))}`);
  await expect(bodyOf(page)).toBeFocused();
  await page.keyboard.insertText("Private journey");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await saved(page);
  await open();
  await expect(row("Private journey")).toHaveCount(0);
});
