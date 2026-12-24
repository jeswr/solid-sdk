import { test, type Page } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
test.use({ locale: "en-GB" });
test.beforeEach(({ page }) => seedDemoSession(page));
const shot = async (page: Page, name: string, full = false) => {
  await page.waitForTimeout(500);
  const w = page.viewportSize()?.width;
  for (const dark of [false, true]) {
    await page.evaluate((v) => document.documentElement.classList.toggle("dark", v), dark);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `/tmp/evshots/${name}-${w}${dark ? "-dark" : ""}.png`, fullPage: full });
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
};
const more = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
for (const width of [1280, 375])
  test(`walk ${width}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: width === 375 ? 740 : 900 });
    await page.goto("/events");
    await page.getByRole("article").first().waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "New event", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New event" });
    await shot(page, "01-form-empty");
    await form.getByLabel("Name", { exact: true }).fill("Lanterns in the garden, with an unusually long name so that we can see how it wraps");
    await form.locator("input[type=file]:not([capture])").setInputFiles("/tmp/lanterns.jpg");
    await form.getByRole("img").waitFor();
    await form.getByLabel("Place", { exact: true }).fill("The Glasshouse");
    await form.getByLabel("Address", { exact: true }).fill("Harbour steps, Merewick");
    await shot(page, "02-form-photo");
    await form.getByRole("button", { name: "Add an online link" }).click();
    await form.getByLabel("Online link", { exact: true }).fill("https://meet.example/lanterns");
    const guests = form.getByRole("combobox", { name: "Guests" });
    for (const p of ["bob", "carol"]) {
      await guests.fill(`https://${p}.demo.pod/profile/card#me`);
      await guests.press("Enter");
    }
    await shot(page, "03-form-guests");
    await form.getByLabel("End date", { exact: true }).fill("2020-01-01");
    await form.getByRole("button", { name: "Publish", exact: true }).click();
    await shot(page, "04-form-error");
    await form.getByLabel("End date", { exact: true }).fill("");
    await form.getByLabel("End time", { exact: true }).fill("");
    await form.getByRole("button", { name: "Publish", exact: true }).click();
    await page.locator(".ev-title").waitFor();
    await page.locator(".ev-cover-image img").waitFor();
    await shot(page, "05-detail", true);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit event" });
    await shot(page, "06-edit");
    await edit.getByLabel("Place", { exact: true }).fill("The long barn");
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("region", { name: "Tell your guests?" }).waitFor();
    await shot(page, "07-tell", true);
    await page.getByRole("button", { name: "Tell 2 guests" }).click();
    await page.waitForTimeout(2500);
    await shot(page, "08-told");
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await shot(page, "09-menu");
    await page.getByRole("menuitem", { name: "Let anyone with the link open it" }).click();
    await shot(page, "10-open");
    await page.keyboard.press("Escape");
    await page.goto("/events");
    await page.getByRole("article").first().waitFor();
    await page.waitForTimeout(1500);
    await shot(page, "11-list", true);
    await page.goto("/events?show=invited");
    await page.getByRole("article").first().waitFor();
    await page.getByRole("article").first().getByRole("link").click();
    await page.getByRole("button", { name: "Send reply" }).click();
    await page.getByRole("heading", { name: "You replied: Going" }).waitFor();
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.startsWith("events:reply:") && !key.endsWith("@known")) {
          const v = JSON.parse(localStorage[key]);
          if (v.about) { v.about.location = "The old school hall"; v.about.startDate = "2026-12-01T19:00:00Z"; localStorage[key] = JSON.stringify(v); }
        }
    });
    await page.reload();
    await page.getByRole("heading", { name: "You replied: Going" }).waitFor();
    await shot(page, "12-guest-changed", true);
  });
