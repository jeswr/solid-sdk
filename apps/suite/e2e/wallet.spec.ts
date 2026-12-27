// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import AxeBuilder from "@axe-core/playwright";
import { credentialToJsonLd, generateKeyPairForSuite, issue } from "@jeswr/solid-vc";
import { expect, type Page, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { fadedIn } from "./axe-results";
import { saved as calendarSaved, eventEditor } from "./calendar/fixtures";
import { seedDemoSession } from "./demo-session";
import { searchBox, searchFor } from "./header-search";
import { holdDemoRead } from "./hold-demo-read";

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
const axe = async (page: Page) => {
  await fadedIn(page);
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze())
      .violations,
  ).toEqual([]);
};
/** In the sidebar of a wide screen; a round button on a smaller one. */
const newCard = (page: Page) =>
  page
    .getByRole("link", { name: "New card", exact: true })
    .or(page.getByRole("button", { name: "New card", exact: true }))
    .filter({ visible: true });
/** A kind of card: in the sidebar of a wide screen, a chip on a smaller one. */
const kind = (page: Page, name: string | RegExp) =>
  page.getByRole("link", { name }).or(page.getByRole("button", { name })).filter({ visible: true });
/** Adds a card as a person would, and waits for it in the list. */
async function addCard(page: Page, kind: string, fields: Record<string, string>) {
  await newCard(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: new RegExp(`^${kind}`) }).click();
  for (const [label, value] of Object.entries(fields))
    await dialog.getByLabel(label, { exact: true }).fill(value);
  await dialog.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(dialog).toBeHidden();
}
const saved = (page: Page) =>
  expect(page.getByRole("status").filter({ hasText: "Saving changes" })).toHaveCount(0);
for (const width of [375, 768, 1280])
  test(`adds, edits, previews, searches and undoes deletion at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("region", { name: "Expiring soon" })).toContainText(
      "Travel insurance",
    );
    await newCard(page).click();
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
    const search = page.getByRole("combobox", { name: "Search your cards" });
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
  // Its thirteen digits used to break over two lines.
  const lines = await page.locator(".wallet-show-number").evaluate((element) => {
    const text = document.createRange();
    text.selectNodeContents(element.lastChild as Node);
    return new Set([...text.getClientRects()].map(({ top }) => Math.round(top))).size;
  });
  expect(lines).toBe(1);
});
test("reads a ticket's code from a photo, shows it again after a reload and removes it", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.setViewportSize({ width: 375, height: 812 });
  await newCard(page).click();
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
  await kind(page, "Memberships 3").click();
  await expect(page.locator("article")).toHaveCount(3);
  await kind(page, /^All( cards)? 9$/).click();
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
  await newCard(page).click();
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
  await newCard(page).click();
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

test("starts from nothing: the first card is two presses and a number away, and Undo brings one back", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 375, height: 812 });
  const cards = page.locator("[data-card]");
  for (let left = await cards.count(); left > 0; left--) {
    await cards.first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(cards).toHaveCount(left - 1);
  }
  // Nothing is left to stand on but the way in to a new card.
  await expect(newCard(page)).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(cards).toHaveCount(1);
  await expect(cards).toBeFocused();
  await cards.click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  const start = page.getByRole("region", { name: "Get started" });
  await axe(page);
  await start.getByRole("button", { name: /^Loyalty card/ }).click();
  const form = page.getByRole("dialog", { name: "Add loyalty card", exact: true });
  await form.getByLabel("Shop", { exact: true }).fill("Meadow Market");
  await form.getByLabel("Card number", { exact: true }).fill("5550001234");
  await form.getByRole("button", { name: "Add to wallet", exact: true }).click();
  const card = page.getByRole("button", { name: "Meadow Market loyalty card", exact: true });
  await expect(card).toBeFocused();
  // At the till: one press on the card, wherever it lands.
  await card.click();
  const code = page
    .getByRole("dialog", { name: "Meadow Market loyalty card", exact: true })
    .getByRole("img", { name: "Barcode for 5550001234" });
  await expect(code).toBeInViewport({ ratio: 1 });
});
test("adds a passport with a PDF by keyboard, reads and copies its number and opens the file", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.press("n");
  const pick = page.getByRole("dialog", { name: "What would you like to add?" });
  await expect(pick.getByRole("button", { name: /^Passport/ })).toBeFocused();
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog", { name: "Add passport", exact: true });
  await expect(form.getByLabel("Passport number")).toBeFocused();
  await page.keyboard.type("DEMO-P777123");
  await form.getByLabel("Name for this card").fill("Robin's passport");
  await form.getByRole("button", { name: "10 years" }).press("Enter");
  await form.getByLabel("Choose a file").setInputFiles({
    name: "passport.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
    ),
  });
  await form.getByRole("button", { name: "Add to wallet", exact: true }).press("Enter");
  const card = page.getByRole("button", { name: "Robin's passport", exact: true });
  await expect(card).toBeFocused();
  await page.keyboard.press("Enter");
  const open = page.getByRole("dialog", { name: "Robin's passport", exact: true });
  await expect(open).toContainText("•••• 7123");
  await expect(open).toContainText("Expires 11 November 2036");
  await open.getByRole("button", { name: "Copy number" }).press("Enter");
  await expect(page.getByText("Passport number copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("DEMO-P777123");
  await expect(open.getByRole("region", { name: "Attached file" })).toBeVisible();
  await expect(open.getByText("Deleting removes the card and its attached file.")).toBeVisible();
  // Leaving the form carries on from Edit, and leaving the card from the card.
  await open.getByRole("button", { name: "Edit" }).press("Enter");
  const edit = page.getByRole("dialog", { name: "Edit Robin's passport", exact: true });
  await expect(edit.getByText("One is attached to this card")).toBeVisible();
  await expect(edit.getByText("The old one is deleted when you save.")).toBeHidden();
  await edit.getByLabel("Choose another").setInputFiles({
    name: "empty.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(0),
  });
  await expect(edit.getByRole("alert")).toContainText("This file is empty.");
  await expect(edit.getByText("One is attached to this card")).toBeVisible();
  await expect(edit.getByText("The old one is deleted when you save.")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(open.getByRole("button", { name: "Edit" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
});
test("puts today's ticket first, and folds away one that is over", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await addCard(page, "Ticket or booking", { With: "Old Hall", Date: "2025-03-03" });
  await addCard(page, "Ticket or booking", { With: "Meadow Rail", Date: "2026-11-11" });
  await expect(page.locator("[data-card]").first()).toHaveText("Meadow Rail ticket");
  await page.reload();
  const over = page.getByRole("button", { name: "Old Hall ticket", exact: true });
  await expect(page.locator("[data-card]").first()).toHaveText("Meadow Rail ticket");
  await expect(over).toBeHidden();
  await page.getByText("Past tickets (1)").click();
  await expect(over).toBeVisible();
  await searchFor(page, "Search your cards", "old hall");
  await expect(over).toBeVisible();
  await axe(page);
});
test("renews a card that ran out, keeping its place, its notes and its star", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Favourite Travel insurance" }).click();
  await expect(page.getByRole("button", { name: "Favourite Travel insurance" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await saved(page);
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00Z"));
  await page.reload();
  const warnings = page.getByRole("region", { name: "Expiring soon" });
  await warnings.getByRole("button", { name: /^Travel insurance/ }).click();
  const renew = page.getByRole("button", { name: "Enter the new one" });
  await renew.click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(renew).toBeFocused();
  await renew.click();
  const form = page.getByRole("dialog", { name: "Renew Travel insurance", exact: true });
  await expect(form.getByLabel("Policy number")).toHaveValue("DEMO-INS-731");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("alert")).toContainText("Enter the new expiry date");
  await axe(page);
  await form.getByRole("button", { name: "1 year" }).click();
  await form.getByRole("button", { name: "Save changes" }).click();
  const card = page.getByRole("dialog", { name: "Travel insurance", exact: true });
  await expect(card).toContainText("Expires 24 December 2027");
  await expect(card).toContainText("cover@insurance.example.org");
  await page.keyboard.press("Escape");
  await expect(warnings).toBeHidden();
  await expect(page.getByRole("button", { name: "Favourite Travel insurance" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
test("tells two cards of the same shop apart", async ({ page }) => {
  await addCard(page, "Loyalty card", {
    Shop: "Green Lane Market",
    "Name for this card": "Green Lane Market",
    "Card number": "5550009876",
  });
  await page
    .getByRole("button", { name: "Show the barcode for Green Lane Market, ends 9876" })
    .click();
  await expect(page.getByRole("img", { name: "Barcode for 5550009876" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(
    page.getByRole("button", { name: "Show the code for Green Lane Market, ends 0195" }),
  ).toBeVisible();
});
test("finds one card among forty by its kind and by a word, on a phone and beside the sidebar", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 375, height: 812 });
  for (let at = 1; at <= 31; at++) {
    await addCard(page, "Loyalty card", {
      Shop: `Shop ${String(at).padStart(2, "0")}`,
      "Card number": `55500010${String(at).padStart(2, "0")}`,
    });
    // The message about it stands clear of the round button, so the next card can follow at once.
  }
  await expect(page.locator("[data-card]")).toHaveCount(40);
  // The kinds are chips on a phone, and Back takes the choice back.
  await page.getByRole("button", { name: "Travel 1" }).click();
  await expect(page.locator("[data-card]")).toHaveCount(1);
  // Pressing it again is no step for Back.
  await page.getByRole("button", { name: "Travel 1" }).click();
  await page.goBack();
  await expect(page.locator("[data-card]")).toHaveCount(40);
  await searchFor(page, "Search your cards", "shop 27");
  await expect(page.locator("[data-card]")).toHaveCount(1);
  await page.getByRole("button", { name: "Shop 27 loyalty card", exact: true }).click();
  await expect(page.getByRole("img", { name: "Barcode for 5550001027" })).toBeVisible();
  await page.goBack();
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.getByRole("link", { name: "Memberships 34" }).click();
  await expect(page).toHaveURL(/group=memberships/);
  await expect(page.locator("[data-card]")).toHaveCount(34);
  // The sidebar has the kinds, so the page doesn't say them again.
  await expect(page.getByRole("group", { name: "Show" })).toBeHidden();
  await axe(page);
});
test("says that a signed credential has run out once its end date is past", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2028-06-01T12:00:00Z"));
  await page.goto("/wallet?card=demo-verifiable-credential.ttl");
  const check = page.getByRole("region", { name: "Credential check" });
  await expect(check.getByRole("heading", { name: "This credential has expired" })).toBeVisible();
  await expect(check).toContainText("Ask the issuer for a new one.");
});
test("opens the kinds and a new card from the drawer of a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("link", { name: "ID 2" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.locator("[data-card]")).toHaveCount(2);
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await drawer.getByRole("link", { name: "New card" }).click();
  await expect(page.getByRole("dialog", { name: "What would you like to add?" })).toBeVisible();
});

const passBytes = (pass: Record<string, unknown>) =>
  zipSync({ "pass.json": strToU8(JSON.stringify(pass)) });
const concert = (name: string) => ({
  organizationName: "Meadow Hall",
  relevantDate: "2027-05-04T19:30+01:00",
  eventTicket: { primaryFields: [{ key: "event", label: "Event", value: name }] },
  barcodes: [{ format: "PKBarcodeFormatQR", message: `T-${name}` }],
});
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
test("adds a ticket from its pass file, looked over first, with its code ready to scan", async ({
  page,
}) => {
  await newCard(page).click();
  const pick = page.getByRole("dialog", { name: "What would you like to add?" });
  const file = pick.getByLabel(/^Add from a pass file/);
  await file.setInputFiles({
    name: "holiday.pkpass",
    mimeType: "application/vnd.apple.pkpass",
    buffer: Buffer.from("not a pass"),
  });
  await expect(pick.getByRole("alert")).toContainText("This isn't a pass file Wallet can read");
  await axe(page);
  await noOverflow(page);
  await file.setInputFiles({
    name: "quartet.pkpass",
    mimeType: "application/vnd.apple.pkpass",
    buffer: Buffer.from(passBytes(concert("Lark Quartet"))),
  });
  const add = page.getByRole("dialog", { name: "Add ticket or booking", exact: true });
  await expect(add.getByText("Filled in from the pass.")).toBeVisible();
  await expect(add.getByLabel("Name for this card")).toHaveValue("Lark Quartet");
  await expect(add.getByLabel("Date", { exact: true })).toHaveValue("2027-05-04");
  await expect(add.getByRole("img", { name: "QR code" })).toBeVisible();
  await axe(page);
  await noOverflow(page);
  await add.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(add).toBeHidden();
  await saved(page);
  await page.reload();
  await page.getByRole("button", { name: "Show the code for Lark Quartet" }).click();
  await expect(page.getByRole("img", { name: "QR code for Lark Quartet" })).toBeVisible();
});
test("adds several passes from one file, and leaves out one that is there already", async ({
  page,
}) => {
  const bundle = Buffer.from(
    zipSync({
      "a.pkpass": passBytes(concert("Seat one")),
      "b.pkpass": passBytes(concert("Seat two")),
      "c.pkpass": passBytes(concert("Seat three")),
    }),
  );
  const choose = async () => {
    await newCard(page).click();
    await page
      .getByLabel(/^Add from a pass file/)
      .setInputFiles({ name: "all.pkpasses", mimeType: "", buffer: bundle });
  };
  await choose();
  const list = page.getByRole("dialog", { name: "Add these passes" });
  await list.getByRole("checkbox", { name: /^Seat three/ }).uncheck();
  await axe(page);
  await noOverflow(page);
  await list.getByRole("button", { name: "Add 2 cards" }).click();
  await expect(list).toBeHidden();
  await expect(page.getByText("Added 2 cards")).toBeVisible();
  await expect(page.getByRole("button", { name: "Seat two", exact: true })).toBeVisible();
  await choose();
  await expect(list.getByRole("checkbox", { name: /^Seat one/ })).not.toBeChecked();
  await expect(list.getByRole("checkbox", { name: /^Seat three/ })).toBeChecked();
  await expect(list.getByText("“Seat one” in your wallet already has this code.")).toBeVisible();
  // Back closes the list, and nothing was added.
  await page.goBack();
  await expect(list).toBeHidden();
  await expect(page.getByRole("button", { name: "Seat three", exact: true })).toHaveCount(0);
});
test("takes a pass file dropped on the page", async ({ page }) => {
  const drop = async (type: string, name: string, bytes: Uint8Array) => {
    const data = await page.evaluateHandle(
      ([file, content]) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(content as number[])], file as string));
        return transfer;
      },
      [name, [...bytes]] as const,
    );
    await page.locator("main").first().dispatchEvent(type, { dataTransfer: data });
  };
  const pass = passBytes(concert("Lark Quartet"));
  await drop("dragover", "a.pkpass", pass);
  await expect(page.getByText("Drop a pass file to add it")).toBeVisible();
  await drop("drop", "a.pkpass", pass);
  await expect(page.getByText("Drop a pass file to add it")).toBeHidden();
  await expect(page.getByLabel("Name for this card")).toHaveValue("Lark Quartet");
});
test("fills a ticket in from the code on a boarding pass", async ({ page }) => {
  await newCard(page).click();
  await page.getByRole("button", { name: /^Ticket or booking/ }).click();
  const add = page.getByRole("dialog", { name: "Add ticket or booking", exact: true });
  await add.getByLabel("From a photo").setInputFiles({
    name: "boarding.png",
    mimeType: "image/png",
    buffer: await codePicture(
      `M1${"WILDER/ALICE MRS".padEnd(20)}EQX7RTP LHRLISEX 0204 018Y012A0042 100`,
      "AztecCode",
    ),
  });
  await expect(add.getByLabel("Name for this card")).toHaveValue("Flight LHR to LIS");
  await expect(add.getByLabel("Booking reference")).toHaveValue("QX7RTP");
  await expect(add.getByLabel("Date", { exact: true })).toHaveValue("2027-01-18");
  await expect(add.getByLabel("Notes")).toHaveValue("Flight: EX 204\nSeat: 12A");
});
test("finds a card while its name is typed, and opens it", async ({ page }) => {
  const box = await searchBox(page, "Search your cards");
  await box.pressSequentially("willow");
  const matches = page.getByRole("group", { name: "Matches in Wallet" });
  const match = matches.getByRole("option", { name: /Willow gym/ });
  await expect(match).toBeVisible({ timeout: 30_000 });
  await match.click();
  await expect(page.getByRole("dialog", { name: "Willow gym", exact: true })).toBeVisible();
  // Numbers, notes and codes stay private while someone looks over a shoulder.
  await page.goBack();
  await (await searchBox(page, "Search your cards")).fill("passport");
  await expect(matches.getByRole("option", { name: /Alice's passport/ })).toBeVisible();
  await expect(matches).not.toContainText("DEMO-P000042");
  await (await searchBox(page, "Search your cards")).fill("lisbon");
  const flight = matches.getByRole("option", { name: /Flight to Lisbon/ });
  await expect(flight).toBeVisible();
  expect((await flight.innerText()).replace(/\s+/g, " ")).not.toMatch(/M1WILDER|Seat|LHRLIS/);
});
test("two cards deleted one after the other can both be brought back", async ({ page }) => {
  for (const name of ["Alice's passport", "Willow gym"]) {
    await page.getByRole("button", { name, exact: true }).click();
    const remove = page
      .getByRole("dialog", { name, exact: true })
      .getByRole("button", { name: "Delete", exact: true });
    await expect(remove).toHaveAccessibleDescription(/8 seconds.*leave Wallet.*can't be undone/);
    await remove.click();
    await expect(page.getByText(`Deleted “${name}”`)).toBeVisible();
  }
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Willow gym", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Alice's passport", exact: true })).toHaveCount(0);
  // The message about the one that is back fades away.
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Alice's passport", exact: true })).toBeVisible();
  await page.reload();
  for (const name of ["Alice's passport", "Willow gym"])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible({ timeout: 30_000 });
});

const names = (page: Page) => page.locator("article.wallet-card h2").allTextContents();
test("keeps the cards in the order they are given, by dragging and by keyboard", async ({
  page,
}) => {
  const before = await names(page);
  await page.getByRole("button", { name: "Arrange", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Arrange cards" });
  await expect(dialog).toBeVisible();
  await axe(page);
  const list = dialog.getByRole("list").last();
  const rows = list.getByRole("listitem");
  const inList = async () => (await rows.locator("b").allTextContents()).map((name) => name.trim());
  const start = await inList();
  const last = start.at(-1) as string;
  // By keyboard: the last card to the top. The keyboard stays on its button.
  const top = dialog.getByRole("button", { name: `Move ${last} to the top`, exact: true });
  await top.focus();
  await page.keyboard.press("Enter");
  await expect(top).toBeFocused();
  expect(await inList()).toEqual([last, ...start.slice(0, -1)]);
  // By its handle: that card below the next one.
  const grip = await rows.nth(0).locator(".wallet-grip").boundingBox();
  const target = await rows.nth(1).boundingBox();
  if (!grip || !target) throw new Error("The rows aren't on the screen");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 20, target.y + target.height - 6, { steps: 8 });
  await page.mouse.up();
  const wanted = [start[0] as string, last, ...start.slice(1, -1)];
  expect(await inList()).toEqual(wanted);
  await dialog.getByRole("button", { name: "Save order", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Arrange", exact: true })).toBeFocused();
  const ordered = async () => (await names(page)).filter((name) => wanted.includes(name));
  await expect.poll(ordered).toEqual(wanted);
  await expect(page.getByText("Saving…")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: last, exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(ordered).toEqual(wanted);
  // And back to how it was.
  await page.getByRole("button", { name: "Arrange", exact: true }).click();
  await dialog.getByRole("button", { name: "Back to the usual order", exact: true }).click();
  await dialog.getByRole("button", { name: "Save order", exact: true }).click();
  await expect.poll(() => names(page)).toEqual(before);
});
test("asks before an order that isn't saved is lost, and moves a card by touch", async ({
  page,
}) => {
  const before = await names(page);
  await page.getByRole("button", { name: "Arrange", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Arrange cards" });
  const rows = dialog.getByRole("list").last().getByRole("listitem");
  const first = (await rows.nth(0).locator("b").textContent()) as string;
  const from = await rows.nth(0).locator(".wallet-grip").boundingBox();
  const to = await rows.nth(1).boundingBox();
  if (!from || !to) throw new Error("The rows aren't on the screen");
  const client = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: y === undefined ? [] : [{ x: from.x + 10, y }],
    });
  const start = from.y + from.height / 2;
  const end = to.y + to.height - 6;
  await touch("touchStart", start);
  for (let step = 1; step <= 6; step++)
    await touch("touchMove", start + ((end - start) * step) / 6);
  await touch("touchEnd");
  await expect(rows.nth(1).locator("b")).toHaveText(first);
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog", { name: "Discard this order?" });
  await question.getByRole("button", { name: "Keep editing" }).click();
  await expect(rows.nth(1).locator("b")).toHaveText(first);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await question.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await names(page)).toEqual(before);
});
test("puts a ticket in Calendar, takes it out again, and leads to it", async ({ page }) => {
  await addCard(page, "Ticket or booking", { With: "Harbour concert", Date: "2027-02-03" });
  await page.getByRole("button", { name: "Harbour concert ticket", exact: true }).click();
  const add = page.getByRole("button", { name: "Add to calendar", exact: true });
  await add.click();
  const panel = page.getByRole("dialog", { name: "Add to calendar" });
  const choose = panel.getByRole("button", { name: "Add event", exact: true });
  const done = panel.getByRole("link", { name: "Open in Calendar" });
  // With several calendars it asks which.
  await expect(choose.or(done)).toBeVisible({ timeout: 30_000 });
  if (await choose.isVisible()) await choose.click();
  await expect(done).toBeVisible({ timeout: 30_000 });
  await axe(page);
  await panel.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(panel.getByText("Removed from your calendar.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await add.click();
  await expect(choose.or(done)).toBeVisible({ timeout: 30_000 });
  if (await choose.isVisible()) await choose.click();
  await done.click();
  await expect(page).toHaveURL(/\/calendar\/week\?.*d=2027-02-03/);
  await expect(page.getByText("Harbour concert").first()).toBeVisible({ timeout: 30_000 });
});
test("gives a card's code away as a picture that can be scanned", async ({ page }) => {
  await page.getByRole("button", { name: "Willow gym", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /^Share (bar)?code$/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Willow gym.png");
  await expect(page.getByText(/Saved a picture of the/)).toBeVisible();
  const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
  const file = createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm");
  const wasm = await readFile(file);
  await prepareZXingModule({
    overrides: { wasmBinary: wasm.buffer as ArrayBuffer },
    fireImmediately: true,
  });
  const [found] = await readBarcodes(new Uint8Array(await readFile(await download.path())));
  expect(found?.text).toBeTruthy();
  await expect(page.getByText(/^Anyone you give the (bar)?code to/)).toBeVisible();
  const typed = await page.locator(".wallet-face-number strong").textContent();
  expect(typed?.replace(/\s/g, "")).toContain(found?.text);
});
test("adding a ticket again keeps changes made in Calendar", async ({ page }) => {
  await addCard(page, "Ticket or booking", {
    With: "Ferry",
    Date: "2027-02-03",
    "Booking reference": "PRIVATE-TICKET-93",
  });
  await saved(page);
  const add = async () => {
    await page.getByRole("button", { name: "Ferry ticket", exact: true }).click();
    await page.getByRole("button", { name: "Add to calendar", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Add to calendar" });
    const choose = panel.getByRole("button", { name: "Add event", exact: true });
    const open = panel.getByRole("link", { name: "Open in Calendar" });
    await expect(choose.or(open)).toBeVisible({ timeout: 30_000 });
    if (await choose.isVisible()) await choose.click();
    await open.click();
    await expect(page.locator(".cal-details")).toBeVisible();
    await expect(page.locator(".cal-details")).not.toContainText("PRIVATE-TICKET-93");
  };
  await add();
  await page.locator(".cal-details").getByRole("button", { name: "Edit", exact: true }).click();
  const editor = eventEditor(page);
  await editor.getByLabel("Title", { exact: true }).fill("Meet Sam before the ferry");
  await editor.getByRole("textbox", { name: "Description", exact: true }).fill("Bring the bikes");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await calendarSaved(page);
  await page.goto("/wallet");
  await add();
  await expect(page.locator(".cal-details")).toContainText("Meet Sam before the ferry");
  await expect(page.locator(".cal-details")).toContainText("Bring the bikes");
});

test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("tabbing back to Time brings the entire field into view above the keyboard", async ({
    page,
  }) => {
    await newCard(page).tap();
    await page
      .getByRole("button", { name: /^Ticket or booking/ })
      .first()
      .tap();
    const form = page.getByRole("dialog", { name: "Add ticket or booking" });
    const time = form.getByLabel("Time", { exact: true });
    const seat = form.getByLabel("Seat", { exact: true });
    await expect(time).toBeVisible();
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 375, height: 410 });
    await seat.focus();
    // Start with the first segment partly hidden under the top edge of the sheet.
    await time.evaluate((input) => {
      const sheet = input.closest('[role="dialog"]');
      if (!sheet) throw new Error("Missing card form");
      sheet.scrollTop += input.getBoundingClientRect().top - sheet.getBoundingClientRect().top + 11;
    });
    await page.keyboard.press("Shift+Tab");
    await expect(time).toBeFocused();
    await expect(time).toBeInViewport({ ratio: 1 });
  });
  test("a scrolled picker opens a card at the beginning, with Save clear of the fields", async ({
    page,
  }) => {
    const width = page.viewportSize()?.width ?? 375;
    await page.setViewportSize({ width, height: 720 });
    await newCard(page).tap();
    const picker = page.getByRole("dialog", { name: "What would you like to add?" });
    const library = picker.getByRole("button", { name: /^Library card/ });
    await library.evaluate((button) => button.scrollIntoView({ block: "center" }));
    await expect.poll(() => picker.evaluate((dialog) => dialog.scrollTop)).toBeGreaterThan(0);
    await library.tap();
    const form = page.getByRole("dialog", { name: "Add library card" });
    await expect(form.getByRole("heading", { name: "Add library card" })).toBeInViewport({
      ratio: 1,
    });
    await expect(form.getByLabel("Borrower number")).toBeInViewport({ ratio: 1 });
    await expect(form.getByRole("heading", { name: "Add library card" })).toBeFocused();
    await page.setViewportSize({ width, height: 400 });
    const notes = form.getByLabel("Notes", { exact: true });
    await notes.fill("Keep this in view");
    await notes.scrollIntoViewIfNeeded();
    const save = form.getByRole("button", { name: "Add to wallet" });
    await expect(save).toBeInViewport({ ratio: 1 });
    const bottom = await notes.evaluate((field) => field.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(
      await save.evaluate((button) => button.getBoundingClientRect().top),
    );
    await axe(page);
  });
});
test("double text size keeps the card list, ticket actions and editor within the screen", async ({
  page,
}) => {
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  const overflow = (element: Element) => element.scrollWidth - element.clientWidth;
  expect.soft(await page.getByRole("main").evaluate(overflow)).toBe(0);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Alice's passport", exact: true }).click();
  const remind = dialog.getByRole("button", { name: "Remind me to renew" });
  await expect(remind).toBeVisible();
  expect.soft(await dialog.evaluate(overflow)).toBe(0);
  await remind.click();
  await expect(dialog.getByLabel(/Add .* to Tasks for/)).toBeVisible();
  expect.soft(await dialog.evaluate(overflow)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Travel insurance", exact: true }).click();
  const renew = dialog.getByRole("button", { name: "Enter the new one" });
  await expect(renew).toBeVisible();
  expect.soft(await renew.evaluate((button) => button.scrollHeight - button.clientHeight)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Flight to Lisbon", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Archive on this device" })).toBeVisible();
  expect.soft(await dialog.evaluate(overflow)).toBe(0);
  await dialog.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(dialog.getByLabel("Seat", { exact: true })).toBeVisible();
  expect(await dialog.evaluate(overflow)).toBe(0);
});
test("renewal starts at Expires and its buttons have a solid background", async ({ page }) => {
  await page.getByRole("button", { name: "Travel insurance", exact: true }).click();
  await page.getByRole("button", { name: "Enter the new one" }).click();
  const form = page.getByRole("dialog", { name: "Renew Travel insurance" });
  // Measure alpha in any colour space, including the theme's wide-gamut colours.
  const alpha = await form.locator(".wallet-form-foot").evaluate((bar) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn't check the button bar");
    context.fillStyle = getComputedStyle(bar).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3];
  });
  expect(alpha).toBe(255);
  await expect(form.getByLabel("Expires", { exact: true })).toBeFocused();
  await expect(form.getByLabel("Expires", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(form.getByLabel("Policy number")).toHaveValue("DEMO-INS-731");
});

for (const format of ["photo", "PDF"] as const)
  test(`a card's ${format} opens offline after a reload and goes with its saved copy`, async ({
    page,
    context,
  }) => {
    const name = "Climbing cover";
    await newCard(page).click();
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: /^Insurance/ }).click();
    await form.getByLabel("Name for this card").fill(name);
    const file =
      format === "photo"
        ? {
            name: "cover.png",
            mimeType: "image/png",
            buffer: Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMklEQVR4nO3NAQ0AMAgAoPvSZrGCKY3h5qAAkV1vw19ZxWKxWCwWi8VisVgsFovFR+MBqi8CCmELqA0AAAAASUVORK5CYII=",
              "base64",
            ),
          }
        : {
            name: "cover.pdf",
            mimeType: "application/pdf",
            buffer: Buffer.from(
              "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
            ),
          };
    await form.getByLabel("Choose a file").setInputFiles(file);
    await form.getByRole("button", { name: "Add to wallet" }).click();
    await expect(form).toBeHidden();
    await saved(page);
    const open = page.getByRole("button", { name, exact: true });
    const detail = page.getByRole("dialog", { name, exact: true });
    const preview = detail.getByRole("region", { name: "Attached file" });
    if (format === "photo") {
      await open.click();
      await expect(preview.getByRole("img", { name })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(detail).toBeHidden();
    }
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await open.click();
    if (format === "photo") {
      await expect(preview.getByRole("img", { name })).toBeVisible();
    } else {
      await expect(preview.getByTitle(`PDF preview: ${name}`)).toBeVisible();
    }
    await detail.getByRole("button", { name: "Show full screen" }).press("Enter");
    const show = page.locator(".wallet-show");
    if (format === "photo") {
      const photo = show.getByRole("img", { name: `Attached to ${name}` });
      await expect(photo).toBeVisible();
      await expect
        .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBe(40);
      await axe(page);
    } else {
      await expect(show.getByTitle(`PDF preview: ${name}`)).toBeVisible();
      const pdf = await show
        .getByRole("link", { name: `Download ${name}` })
        .evaluate(async (link: HTMLAnchorElement) => (await fetch(link.href)).text());
      expect(pdf).toBe(file.buffer.toString());
    }
    await context.setOffline(false);
    await page.goto("/settings/offline");
    const kept = () =>
      page.evaluate(async () =>
        (await indexedDB.databases()).some(({ name }) => name?.startsWith("suite.wallet.files.")),
      );
    await expect.poll(kept).toBe(true);
    await page.getByRole("checkbox", { name: "Keep my recent items available offline" }).uncheck();
    await expect.poll(kept).toBe(false);
  });

test("an empty card asks for details and a short year keeps the form to correct", async ({
  page,
}) => {
  await newCard(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^Membership/ }).click();
  const add = dialog.getByRole("button", { name: "Add to wallet" });
  await add.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText(/name.*number/);
  const name = dialog.getByLabel("Name for this card");
  await expect(name).toBeFocused();
  await name.fill("Swimming");
  const end = dialog.getByLabel("Expires", { exact: true });
  await end.fill("0027-01-01");
  await add.press("Enter");
  await expect(name).toHaveValue("Swimming");
  await expect(end).toBeFocused();
  await expect(end).toHaveAccessibleDescription(/year.*1900/);
  await axe(page);
  await end.fill("2027-01-01");
  await add.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Swimming", exact: true })).toBeVisible();
});

test("a repeated number asks before saving, and lets someone keep both cards", async ({ page }) => {
  await addCard(page, "Loyalty card", { Shop: "Boots", "Card number": "6338 1234 5678" });
  await newCard(page).click();
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Loyalty card/ }).click();
  const id = form.getByLabel("Card number", { exact: true });
  await id.fill("633812345678");
  await form.getByLabel("Shop", { exact: true }).fill("Boots");
  const add = form.getByRole("button", { name: "Add to wallet" });
  await add.click();
  const warning = page.getByRole("alertdialog", { name: "Add another copy?" });
  await expect(warning).toContainText("Boots loyalty card");
  await expect(warning).not.toContainText("6338");
  await axe(page);
  await warning.getByRole("button", { name: "Keep editing" }).press("Enter");
  await expect(id).toHaveValue("633812345678");
  await add.press("Enter");
  await warning.getByRole("button", { name: "Add another", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Boots loyalty card, ends 5678", exact: true }),
  ).toHaveCount(2);
});

test("opening a card or its barcode clears the Added message at once", async ({ page }) => {
  await addCard(page, "Loyalty card", { Shop: "Corner", "Card number": "2023010" });
  const notice = page.getByText("Added “Corner loyalty card”");
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Alice's passport", exact: true }).click();
  await expect(notice).toHaveCount(0, { timeout: 2000 });
  await page.keyboard.press("Escape");
  await addCard(page, "Loyalty card", { Shop: "Park", "Card number": "3010291" });
  const next = page.getByText("Added “Park loyalty card”");
  await expect(next).toBeVisible();
  await page.getByRole("button", { name: "Show the barcode for Park loyalty card" }).click();
  await expect(next).toHaveCount(0, { timeout: 2000 });
  await expect(page.getByRole("img", { name: "Barcode for 3010291" })).toBeVisible();
});

test("finds a boarding pass, a plane ticket and a license by everyday words", async ({ page }) => {
  for (const [query, found] of [
    ["boarding pass", "Flight to Lisbon"],
    ["plane", "Flight to Lisbon"],
    ["license", "Driving licence"],
  ] as const) {
    await searchFor(page, "Search your cards", query);
    await expect(page.locator("[data-card]")).toHaveText([found]);
    await page.getByRole("button", { name: "Clear search" }).click();
  }
});

test("both sides of a saved card open together without a connection", async ({ page, context }) => {
  const name = "Rock club cover";
  await newCard(page).click();
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Insurance/ }).click();
  await form.getByLabel("Name for this card").fill(name);
  const side = async (colour: string) => ({
    name: `${colour}.png`,
    mimeType: "image/png",
    buffer: Buffer.from(
      await page.evaluate((colour) => {
        const canvas = document.createElement("canvas");
        canvas.width = 240;
        canvas.height = 130;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas unavailable");
        context.fillStyle = colour;
        context.fillRect(0, 0, 240, 130);
        return canvas.toDataURL().split(",")[1] as string;
      }, colour),
      "base64",
    ),
  });
  await form.getByLabel("Choose a file").setInputFiles(await side("red"));
  await form.getByLabel("Add back photo").setInputFiles(await side("blue"));
  await expect(form).toContainText("one image");
  await axe(page);
  await form.getByRole("button", { name: "Remove back" }).press("Enter");
  await expect(form).not.toContainText("blue.png");
  await form.getByLabel("Add back photo").setInputFiles(await side("blue"));
  await form.getByRole("button", { name: "Add to wallet" }).press("Enter");
  await expect(form).toBeHidden();
  await saved(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name, exact: true }).press("Enter");
  await page.getByRole("button", { name: "Show full screen" }).press("Enter");
  const both = page.getByRole("img", { name: `Attached to ${name}` });
  await expect(both).toBeVisible();
  const colours = await both.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 50;
    canvas.height = 60;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0, 50, 60);
    return [context.getImageData(25, 10, 1, 1).data[0], context.getImageData(25, 50, 1, 1).data[2]];
  });
  expect(colours[0]).toBeGreaterThan(240);
  expect(colours[1]).toBeGreaterThan(240);
  await axe(page);
});

test("contact details in a card's Notes are keyboard links and the original text stays editable", async ({
  page,
}) => {
  const notes =
    "Ring +44 (0)20 7946 0001\nEmail help@cover.example.org\nWeb https://cover.example.org/claim.";
  const name = "Outdoors cover";
  await addCard(page, "Insurance", { "Name for this card": name, Notes: notes });
  await page.getByRole("button", { name, exact: true }).click();
  const detail = page.getByRole("dialog", { name, exact: true });
  const telephone = detail.getByRole("link", { name: "+44 (0)20 7946 0001" });
  await expect(telephone).toHaveAttribute("href", "tel:+442079460001");
  await telephone.focus();
  await page.keyboard.press("Tab");
  const email = detail.getByRole("link", { name: "help@cover.example.org" });
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("href", "mailto:help@cover.example.org");
  await page.keyboard.press("Tab");
  const site = detail.getByRole("link", { name: "https://cover.example.org/claim" });
  await expect(site).toBeFocused();
  await expect(site).toHaveAttribute("rel", /noreferrer/);
  await axe(page);
  await detail.getByRole("button", { name: "Edit" }).press("Enter");
  await expect(page.getByLabel("Notes", { exact: true })).toHaveValue(notes);
});

test("ticket time, gate and seat stay on the ticket and only the time goes to the all-day event", async ({
  page,
}) => {
  const name = "Coastal ferry";
  await addCard(page, "Ticket or booking", {
    "Name for this card": name,
    "Booking reference": "REF-PRIVATE",
    Date: "2026-11-11",
    Notes: "Take photo ID",
    Time: "18:40",
    Gate: "West 4",
    Seat: "16A",
  });
  const card = page.getByRole("article").filter({ hasText: name });
  await expect(card).toContainText("Today");
  await expect(card).toContainText("18:40");
  await card.getByRole("button", { name, exact: true }).press("Enter");
  const detail = page.getByRole("dialog", { name, exact: true });
  await expect(detail.locator(".wallet-face")).toContainText("18:40");
  await detail.getByRole("button", { name: "Show full screen" }).press("Enter");
  const show = page.locator(".wallet-show");
  await expect(show).toContainText("18:40");
  await expect(show).toContainText("West 4");
  await expect(show).toContainText("16A");
  await expect(show).not.toContainText("Take photo ID");
  await show.getByRole("button", { name: "Done" }).press("Enter");
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("dialog", { name: "Edit Coastal ferry" });
  await expect(form.getByLabel("Time", { exact: true })).toHaveValue("18:40");
  await form.getByLabel("Time", { exact: true }).fill("18:45");
  await expect(form.getByLabel("Notes", { exact: true })).toHaveValue(/Take photo ID/);
  await form.getByRole("button", { name: "Save changes" }).press("Enter");
  await detail.getByRole("button", { name: "Add to calendar" }).click();
  const panel = page.getByRole("dialog", { name: "Add to calendar" });
  const choose = panel.getByRole("button", { name: "Add event", exact: true });
  const open = panel.getByRole("link", { name: "Open in Calendar" });
  await expect(choose.or(open)).toBeVisible({ timeout: 30_000 });
  if (await choose.isVisible()) await choose.click();
  await open.click();
  await expect(page.locator(".cal-details")).toContainText("Coastal ferry, 18:45");
  await expect(page.locator(".cal-details")).not.toContainText(
    /REF-PRIVATE|Take photo ID|West 4|16A/,
  );
});

test("a valid printed number offers EAN and saves the chosen barcode", async ({ page }) => {
  await newCard(page).click();
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Loyalty card/ }).click();
  await form.getByLabel("Shop", { exact: true }).fill("Green market");
  const number = form.getByLabel("Card number", { exact: true });
  const ean = form.getByRole("button", { name: "Use EAN barcode" });
  await number.fill("2633 0055 5019 4");
  await expect(ean).toHaveCount(0);
  await number.fill("2633 0055 5019 5");
  await ean.press("Enter");
  await expect(form.getByLabel("What it holds")).toHaveValue("2633005550195");
  await expect(form.getByRole("img", { name: "EAN barcode" })).toBeVisible();
  await form.getByRole("button", { name: "Add to wallet" }).click();
  // The sample Green Lane Market card has the very same EAN.
  const warning = page.getByRole("alertdialog", { name: "Add another copy?" });
  await expect(warning).toContainText("Green Lane Market");
  await warning.getByRole("button", { name: "Add another", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  await expect(page).toHaveURL(/\/wallet\/?$/);
  await page.reload();
  await page.getByRole("button", { name: "Show the code for Green market loyalty card" }).click();
  await expect(page.getByRole("img", { name: /EAN barcode/ })).toBeVisible();
});

test("keeps a draft when switching to a credential, pasting text and going back", async ({
  page,
}) => {
  await newCard(page).click();
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Membership/ }).click();
  const name = form.getByLabel("Name for this card", { exact: true });
  await name.fill("Hill walking club");
  await form.getByRole("button", { name: "Change", exact: true }).press("Enter");
  const credential = form.getByRole("button", { name: /^Digital credential/ });
  await credential.press("Enter");
  const prompt = page.getByRole("alertdialog");
  await prompt.getByRole("button", { name: "Keep editing" }).press("Enter");
  await form.getByRole("button", { name: /^Membership/ }).press("Enter");
  await expect(name).toHaveValue("Hill walking club");
  await form.getByRole("button", { name: "Change", exact: true }).press("Enter");
  await credential.press("Enter");
  await prompt.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  const text = form.getByLabel("Or paste its text");
  await text.fill('{"draft":true}');
  await form.getByLabel("Choose the credential file").setInputFiles({
    name: "credential.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"replacement":true}'),
  });
  await expect(prompt).toHaveAccessibleName("Replace the credential text?");
  await axe(page);
  await page.keyboard.press("Escape");
  await expect(text).toHaveValue('{"draft":true}');
  await form.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await prompt.getByRole("button", { name: "Keep editing" }).press("Enter");
  await expect(text).toHaveValue('{"draft":true}');
  await form.getByRole("button", { name: "Back", exact: true }).press("Enter");
  await prompt.getByRole("button", { name: "Discard", exact: true }).press("Enter");
  await expect(credential).toBeVisible();
});

test("archives a membership on this device and returns it to Wallet offline", async ({
  page,
  context,
}) => {
  const card = page.getByRole("button", { name: "Willow gym", exact: true });
  const detail = page.getByRole("dialog", { name: "Willow gym", exact: true });
  const archive = page.locator(".wallet-archive");
  const summary = archive.locator("summary");
  await card.press("Enter");
  const move = detail.getByRole("button", { name: "Archive on this device" });
  await expect(move).toHaveAccessibleDescription(/expiry alerts.*sign out/i);
  await move.press("Enter");
  await expect(detail.getByRole("button", { name: "Return to Wallet" })).toBeVisible();
  await expect(detail).toContainText("In Archive on this device");
  await axe(page);
  await page.keyboard.press("Escape");
  await expect(summary).toBeFocused();
  await expect(summary).toHaveText("Archive (1)");
  await expect(card).toBeHidden();
  await page.reload();
  await expect(summary).toBeVisible();
  await expect(card).toBeHidden();
  await page.goto("/wallet?q=Willow");
  await expect(archive.getByRole("button", { name: "Willow gym", exact: true })).toBeVisible();
  await page.goto("/wallet");
  await expect(summary).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(summary).toBeVisible();
  await summary.press("Enter");
  await card.press("Enter");
  await detail.getByRole("button", { name: "Return to Wallet" }).press("Enter");
  await expect(move).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  await expect(summary).toHaveCount(0);
  await context.setOffline(false);
  await page.reload();
  await expect(card).toBeVisible();
  await expect(summary).toHaveCount(0);
});

/** Block only the attachment database until the next reload. The demo pod also uses IndexedDB. */
const blockPhotoStorage = (page: Page) =>
  page.evaluate(() => {
    const open = indexedDB.open.bind(indexedDB);
    Object.defineProperty(indexedDB, "open", {
      configurable: true,
      value: (name: string, version?: number) => {
        if (name.startsWith("suite.wallet.files."))
          throw new DOMException("Full", "QuotaExceededError");
        return open(name, version);
      },
    });
  });

test("distinguishes a saved card from a blocked offline photo and lets the owner retry", async ({
  page,
  context,
}) => {
  await blockPhotoStorage(page);
  await newCard(page).click();
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Membership/ }).click();
  await form.getByLabel("Name for this card").fill("Pool entry");
  await form.getByLabel("Choose a file").setInputFiles({
    name: "cover.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMklEQVR4nO3NAQ0AMAgAoPvSZrGCKY3h5qAAkV1vw19ZxWKxWCwWi8VisVgsFovFR+MBqi8CCmELqA0AAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await form.getByRole("button", { name: "Add to wallet" }).click();
  await expect(form).toBeHidden();
  const notice = page.getByText(/Couldn't confirm an offline copy of the attached file/);
  await expect(notice).toBeVisible();
  const card = page.getByRole("button", { name: "Pool entry", exact: true });
  await card.click();
  const preview = page.getByRole("region", { name: "Attached file" });
  await expect(preview.getByRole("img", { name: "Pool entry" })).toBeVisible();
  const retry = preview.getByRole("button", { name: "Try saving offline again" });
  await expect(retry).toBeVisible();
  await page.evaluate(() => Reflect.deleteProperty(indexedDB, "open"));
  await retry.press("Enter");
  await expect(preview.getByText("Photo saved for offline use.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(notice).toHaveCount(0);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await card.click();
  await expect(preview.getByRole("img", { name: "Pool entry" })).toBeVisible();
  await context.setOffline(false);
});

test("a code typed during a slow photo scan wins and survives a reload", async ({ page }) => {
  await newCard(page).click();
  await page.getByRole("button", { name: /^Ticket or booking/ }).click();
  const form = page.getByRole("dialog", { name: "Add ticket or booking", exact: true });
  await form.getByLabel("Name for this card").fill("Gallery evening");
  await form.getByText("Set the code by hand").click();
  await form.getByLabel("Kind of code").selectOption("qr");
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    const wait = new Promise<void>((resolve) => {
      window.addEventListener("finish-test-photo", () => resolve(), { once: true });
    });
    Object.defineProperty(window, "createImageBitmap", {
      configurable: true,
      value: async (file: ImageBitmapSource) => {
        if (file instanceof File && file.name === "slow.png") await wait;
        return decode(file);
      },
    });
  });
  await form.getByLabel("From a photo").setInputFiles({
    name: "slow.png",
    mimeType: "image/png",
    buffer: await codePicture("987654321", "QRCode"),
  });
  await expect(form.getByText("Looking for a code…")).toBeVisible();
  await form.getByLabel("What it holds").fill("FRIDAY-42");
  await expect(form.getByText("Kept your change. Stopped reading the photo.")).toBeAttached();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-test-photo")));
  await expect(form.getByLabel("What it holds")).toBeFocused();
  await expect(form.getByLabel("Booking reference")).toHaveValue("");
  await form.getByRole("button", { name: "Add to wallet", exact: true }).click();
  await expect(form).toBeHidden();
  await saved(page);
  await page.reload();
  await page.getByRole("button", { name: "Gallery evening", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("What it holds")).toHaveValue("FRIDAY-42");
});

test("after turning copies off an open Wallet never promises a device save", async ({
  page,
  context,
}) => {
  await page.goto("/settings/offline");
  await page.getByRole("checkbox", { name: "Keep my recent items available offline" }).uncheck();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith("suite.wallet.cache.")),
      ),
    )
    .toBe(false);
  await page.goto("/wallet");
  const passport = page.getByRole("button", { name: "Alice's passport", exact: true });
  await expect(passport).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/Keep Wallet open to see these cards/)).toBeVisible();
  await expect(page.getByText(/These are the cards saved on this device/)).toHaveCount(0);
  await passport.press("Enter");
  await expect(page.getByRole("dialog", { name: "Alice's passport", exact: true })).toBeVisible();
  await context.setOffline(false);
});

async function addPhotoCard(page: Page, name: string) {
  await newCard(page).click();
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Membership/ }).click();
  await form.getByLabel("Name for this card").fill(name);
  await form.getByLabel("Choose a file").setInputFiles({
    name: "entry.png",
    mimeType: "image/png",
    buffer: await codePicture(name, "QRCode"),
  });
  await form.getByRole("button", { name: "Add to wallet" }).click();
  await expect(form).toBeHidden();
  await saved(page);
}

/** Refuse access to files, or make just the first attachment requested on a fresh load missing. */
async function refuseFile(page: Page, status: 403 | 404) {
  await page.addInitScript((status) => {
    let first: string | undefined;
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        const send = next.fetch;
        const check: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          if (method === "GET" && /\/wallet\/files\/[^/.]+$/.test(url)) {
            first ??= url;
            if (status === 403 || url === first) return new Response(null, { status });
          }
          return send(input, init);
        };
        pod = Object.assign(next, { fetch: check });
      },
    });
  }, status);
}

test("a missing first photo does not stop the next card opening with its photo offline", async ({
  page,
  context,
}) => {
  const names = ["Pool pass", "Gym pass"];
  await blockPhotoStorage(page);
  for (const name of names) await addPhotoCard(page, name);
  await refuseFile(page, 404);
  await page.reload();
  await expect(page.getByRole("button", { name: "Gym pass", exact: true })).toBeVisible();
  // Wait for the background transaction to commit before disconnecting. Opening a card
  // while online would download its file on demand and mask a stalled background sync.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const database = (await indexedDB.databases()).find(({ name }) =>
          name?.startsWith("suite.wallet.files."),
        )?.name;
        if (!database) return 0;
        return new Promise<number>((resolve, reject) => {
          const open = indexedDB.open(database);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const files = open.result.transaction("files").objectStore("files").getAll();
            files.onsuccess = () =>
              resolve(files.result.filter((item) => item.blob instanceof Blob).length);
            files.onerror = () => reject(files.error);
            open.result.close();
          };
        });
      }),
    )
    .toBe(1);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  const photos: number[] = [];
  for (const name of names) {
    await page.getByRole("button", { name, exact: true }).press("Enter");
    const file = page.getByRole("region", { name: "Attached file" });
    const photo = file.getByRole("img", { name });
    await expect(photo.or(file.getByText(/isn't saved on this device/))).toBeVisible();
    photos.push(await photo.count());
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  expect(photos.sort()).toEqual([0, 1]);
  await context.setOffline(false);
});

test("a refused photo disappears from the device while its card stays available offline", async ({
  page,
  context,
}) => {
  const name = "Climbing permit";
  await addPhotoCard(page, name);
  const form = page.getByRole("dialog");
  const card = page.getByRole("button", { name, exact: true });
  const file = page.getByRole("region", { name: "Attached file" });
  await card.click();
  await expect(file.getByRole("img", { name })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  const other = await context.newPage();
  await other.goto("/wallet");
  const otherCard = other.getByRole("button", { name, exact: true });
  await expect(otherCard).toBeVisible();
  const held = await holdDemoRead(other, /\/wallet\/files\/[^/.]+$/);
  await otherCard.click();
  await held.waiting();

  // The card can still be read. Only a request for its private file gets a refusal.
  await refuseFile(page, 403);
  await page.reload();
  await card.click();
  await expect(file.getByText(/You don't have access/)).toBeVisible();
  await expect(file.getByRole("img")).toHaveCount(0);
  await expect(file.getByText(/Can't reach your storage/)).toHaveCount(0);
  // Let the old, successful response finish and wait for the device write to be refused.
  await held.release();
  await expect(other.getByRole("button", { name: "Try saving offline again" })).toBeVisible();
  await other.close();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await context.setOffline(true);
  await page.reload();
  await card.press("Enter");
  await expect(file.getByText(/isn't saved on this device/)).toBeVisible();
  await expect(file.getByRole("img")).toHaveCount(0);
  await context.setOffline(false);
});
