// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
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
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqQoAAAAASUVORK5CYII=",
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
