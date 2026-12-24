// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";
import { credentialToJsonLd, generateKeyPairForSuite, issue } from "@jeswr/solid-vc";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.clock.setFixedTime(new Date("2026-11-11T12:00:00Z"));
  await page.route("**/__wallet-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Wallet reset</title>" }),
  );
  await page.goto("/__wallet-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod is open in another page"));
    });
  });
  await page.unroute("**/__wallet-reset");
  await page.goto("/wallet");
  await expect(page.getByRole("heading", { name: "Wallet", exact: true, level: 1 })).toBeVisible({
    // The first load also makes the sample cards.
    timeout: 60_000,
  });
  await expect(page.getByRole("button", { name: "Alice's passport", exact: true })).toBeVisible();
});
const axe = async (page: Page) =>
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
const saved = (page: Page) =>
  expect(page.getByRole("status").filter({ hasText: "Saving changes" })).toHaveCount(0);
for (const width of [375, 768, 1280])
  test(`adds, edits, previews, searches and undoes deletion at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("region", { name: "Expiring soon" })).toContainText(
      "Travel insurance",
    );
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const pick = page.getByRole("dialog", { name: "What would you like to add?" });
    await axe(page);
    await pick.getByRole("button", { name: /^Ticket or booking/ }).click();
    const add = page.getByRole("dialog", { name: "Add ticket or booking", exact: true });
    await add.getByLabel("Name for this card").fill("Meadow travel pass");
    await add.getByLabel("Booking reference").fill("DEMO-TRAVEL-42");
    await add.getByLabel("Date", { exact: true }).fill("2026-11-30");
    await add.getByLabel("Choose a file").setInputFiles({
      name: "sample.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMklEQVR4nO3NAQ0AMAgAoPvSZrGCKY3h5qAAkV1vw19ZxWKxWCwWi8VisVgsFovFR+MBqi8CCmELqA0AAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect(add.getByText("sample.png")).toBeVisible();
    await axe(page);
    await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
    await expect(add).toBeHidden();
    await saved(page);
    // The header's box, behind a button on a phone.
    const search = page.getByRole("searchbox", { name: "Search your cards" });
    if (!(await search.isVisible()))
      await page.getByRole("button", { name: "Search your cards" }).click();
    await search.fill("DEMO-TRAVEL-42");
    await search.press("Enter");
    await expect(page.locator("article")).toHaveCount(1);
    await page.getByRole("button", { name: "Meadow travel pass", exact: true }).click();
    const detail = page.getByRole("dialog", { name: "Meadow travel pass", exact: true });
    await expect(detail.getByRole("region", { name: "Attached file" })).toBeVisible();
    await expect(
      detail.getByRole("img", { name: "Meadow travel pass", exact: true }),
    ).toBeVisible();
    await axe(page);
    await detail.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit Meadow travel pass", exact: true });
    await edit.getByLabel("Name for this card").fill("Meadow rail pass");
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    // Saving returns to the card.
    await page
      .getByRole("dialog", { name: "Meadow rail pass", exact: true })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.focus();
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("button", { name: "Meadow rail pass", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Meadow rail pass", exact: true })).toBeVisible();
    await axe(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
test("holds a membership up as a barcode, and the back button closes an open card", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Show the barcode for Willow gym" }).click();
  const show = page.getByRole("dialog", { name: "Willow gym", exact: true });
  await expect(show.getByRole("img", { name: "Barcode for DEMO-GYM-108" })).toBeVisible();
  await expect(show).toContainText("DEMO-GYM-108");
  // Black on white in dark mode too, or a reader can't see it.
  const paper = await show.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(paper.match(/\d+/g)?.map(Number)).toEqual([255, 255, 255]);
  const fits = await show.evaluate((element) => {
    const code = element.querySelector("svg")?.getBoundingClientRect();
    return (
      !!code && code.left >= 0 && code.right <= innerWidth && element.clientWidth === innerWidth
    );
  });
  expect(fits).toBe(true);
  await axe(page);
  await page.goBack();
  await expect(show).toBeHidden();
  await expect(page).toHaveURL(/\/wallet\/?$/);
  const passport = page.getByRole("button", { name: "Alice's passport", exact: true });
  await passport.click();
  const detail = page.getByRole("dialog", { name: "Alice's passport", exact: true });
  await expect(detail).toContainText("•••• 0042");
  await expect(detail).not.toContainText("DEMO-P000042");
  await detail.getByRole("button", { name: "Show number" }).click();
  await expect(detail).toContainText("DEMO-P000042");
  await detail.getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("dialog", { name: "Edit Alice's passport", exact: true });
  await expect(form).toBeVisible();
  await page.goBack();
  await expect(form).toBeHidden();
  await expect(detail).toBeVisible();
  await page.goBack();
  await expect(detail).toBeHidden();
  await expect(passport).toBeFocused();
  // The address opens the same card again.
  await page.goto("/wallet?card=demo-passport.ttl");
  await expect(detail).toBeVisible();
});
test("opens again without a connection, with its cards and their codes", async ({
  page,
  context,
}) => {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  // Kept by the worker as one of the shell's pages, not because it was visited.
  await page.getByRole("button", { name: "Show the barcode for Willow gym" }).click();
  const show = page.getByRole("dialog", { name: "Willow gym", exact: true });
  await expect(show.getByRole("img", { name: "Barcode for DEMO-GYM-108" })).toBeVisible();
  await context.setOffline(false);
});
test("takes the saved cards off the device when Offline is turned off in Settings", async ({
  page,
}) => {
  const copies = () =>
    page.evaluate(
      () => Object.keys(localStorage).filter((key) => key.startsWith("suite.wallet.cache.")).length,
    );
  await expect.poll(copies).toBe(1);
  await page.goto("/settings/offline");
  const keep = page.getByRole("checkbox", { name: "Keep my recent items available offline" });
  await expect(keep).toBeChecked();
  expect(await copies()).toBe(1);
  // Wallet isn't open, and isn't opened again.
  await keep.uncheck();
  await expect.poll(copies).toBe(0);
});
/** A picture of a code, as a person's screenshot of a ticket would be. */
async function codePicture(content: string, format: "QRCode" | "AztecCode") {
  const { prepareZXingModule, writeBarcode } = await import("zxing-wasm/writer");
  const file = createRequire(import.meta.url).resolve("zxing-wasm/writer/zxing_writer.wasm");
  const wasmBinary = new Uint8Array(await readFile(file)).buffer;
  prepareZXingModule({ overrides: { wasmBinary } });
  const { image, error } = await writeBarcode(content, { format, scale: 8 });
  if (!image) throw new Error(error);
  return Buffer.from(await image.arrayBuffer());
}
test("shows the sample ticket's own code large and square, in black on white", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("button", { name: "Show the code for Flight to Lisbon" }).click();
  const show = page.getByRole("dialog", { name: "Flight to Lisbon", exact: true });
  const code = show.getByRole("img", { name: "Aztec code for Flight to Lisbon" });
  await expect(code).toBeVisible();
  const box = await code.boundingBox();
  expect(box?.width).toBe(box?.height);
  expect(box?.width).toBeGreaterThan(280);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
  await axe(page);
  await page.goto("/wallet?card=demo-loyalty.ttl&view=show");
  await expect(page.getByRole("img", { name: "EAN barcode for Green Lane Market" })).toBeVisible();
});
test("reads a ticket's code from a photo, shows it again after a reload and removes it", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Ticket or booking/ }).click();
  const add = page.getByRole("dialog", { name: "Add ticket or booking", exact: true });
  await add.getByLabel("From a photo").setInputFiles({
    name: "garden.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMklEQVR4nO3NAQ0AMAgAoPvSZrGCKY3h5qAAkV1vw19ZxWKxWCwWi8VisVgsFovFR+MBqi8CCmELqA0AAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect(add.getByRole("alert")).toContainText("No code was found in that picture");
  await add.getByLabel("From a photo").setInputFiles({
    name: "ticket.png",
    mimeType: "image/png",
    buffer: await codePicture("https://tickets.example/t/AB34", "QRCode"),
  });
  await expect(add.getByRole("img", { name: "QR code" })).toBeVisible();
  await expect(add.getByLabel("Kind of code")).toHaveValue("qr");
  await expect(add.getByLabel("What it holds")).toHaveValue("https://tickets.example/t/AB34");
  await axe(page);
  await add.getByLabel("Name for this card").fill("Meadow concert");
  await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.reload();
  await page.getByRole("button", { name: "Meadow concert", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Meadow concert", exact: true });
  await detail.getByRole("button", { name: "Show code" }).click();
  await expect(page.getByRole("img", { name: "QR code for Meadow concert" })).toBeVisible();
  // ZXing comes from the suite itself, never from the CDN it would use by default.
  const modules = requests.filter((url) => url.includes(".wasm") && url.includes("zxing"));
  expect(modules.length).toBeGreaterThan(0);
  for (const url of modules) expect(new URL(url).origin).toBe(new URL(page.url()).origin);
  await page.goBack();
  await detail.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Meadow concert", exact: true });
  await edit.getByRole("button", { name: "Remove code" }).click();
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Show code" })).toHaveCount(0);
});
test("draws a card's code without a connection once the card has been opened", async ({
  page,
  context,
}) => {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.goto("/wallet?card=demo-flight.ttl");
  await expect(page.getByRole("button", { name: "Show code" })).toBeVisible();
  const kept = () =>
    page.evaluate(async () => {
      for (const name of await caches.keys())
        for (const { url } of await (await caches.open(name)).keys())
          if (/zxing_writer\.[^/]*wasm$/.test(url)) return true;
      return false;
    });
  await expect.poll(kept).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: "Show code" }).click();
  await expect(page.getByRole("img", { name: "Aztec code for Flight to Lisbon" })).toBeVisible();
  await context.setOffline(false);
});
test("filters by kind and puts a renewal in Tasks", async ({ page }) => {
  await page.getByRole("button", { name: "Memberships 3" }).click();
  await expect(page.locator("article")).toHaveCount(3);
  await page.getByRole("button", { name: "All 9" }).click();
  await page.getByRole("button", { name: /^Travel insurance expires in/ }).click();
  const detail = page.getByRole("dialog", { name: "Travel insurance", exact: true });
  await detail.getByRole("button", { name: "Remind me to renew" }).click();
  await detail.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("“Renew Travel insurance” is in your Tasks")).toBeVisible();
  await page.goto("/tasks/inbox");
  await expect(page.getByText("Renew Travel insurance").first()).toBeVisible();
});
test("re-verifies the signed fictional credential and imports the exact JSON-LD through paste and file upload", async ({
  page,
}) => {
  const card = page.locator("article").filter({ hasText: "Woodland first aid" });
  await expect(card).toContainText("Open to check");
  await expect(card).not.toContainText(/verified|valid|signature/i);
  await page.getByRole("button", { name: "Woodland first aid", exact: true }).click();
  const check = page.getByRole("region", { name: "Credential check" });
  await expect(
    check.getByRole("heading", { name: "Signed by its issuer, unchanged and in date" }),
  ).toBeVisible();
  await expect(check).toContainText("Alice Wilder");
  await expect(card).toContainText("Signature checked");
  // Demo verification checks a real signature; it is never replaced with a flag.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Digital credential/ }).click();
  const add = page.getByRole("dialog", { name: "Add digital credential", exact: true });
  await expect(add.getByLabel("Name for this card (optional)")).toHaveAttribute(
    "maxlength",
    "1000",
  );
  await expect(add.getByLabel("Or paste its text")).toHaveAttribute("maxlength", "262144");
  await add.getByLabel("Or paste its text").fill("{broken");
  await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(add.getByRole("alert")).toBeVisible();
  const key = await generateKeyPairForSuite("https://academy.example/profile#key", "Ed25519");
  const signed = await issue({
    credential: {
      issuer: "https://academy.example/profile",
      credentialSubject: { "https://schema.org/name": "Fictional course" },
    },
    key,
    options: { created: new Date("2026-11-10T00:00:00Z") },
  });
  const source = JSON.stringify({ ...credentialToJsonLd(signed), proof: signed.proof });
  await add.getByLabel("Name for this card (optional)").fill("Pasted fictional course");
  await add.getByLabel("Or paste its text").fill(source);
  await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(add).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Saving changes" })).toHaveCount(0);
  await page.getByRole("button", { name: "Pasted fictional course", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Couldn't check this credential" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^Digital credential/ }).click();
  const upload = page.getByRole("dialog", { name: "Add digital credential", exact: true });
  await upload.getByLabel("Name for this card (optional)").fill("Uploaded fictional course");
  await upload.getByLabel("Choose the credential file").setInputFiles({
    name: "credential.json",
    mimeType: "application/json",
    buffer: Buffer.from(source),
  });
  await expect(upload.getByLabel("Or paste its text")).toHaveValue(source);
  await upload.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(upload).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Uploaded fictional course", exact: true }),
  ).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
});
