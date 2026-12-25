// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
});
const summary = (page: Page) => page.getByRole("region", { name: /^Health summary/ });

test("sharing offers just the selected appointment summary and keeps a cancelled question", async ({
  page,
}) => {
  const shared: ShareData[] = [];
  await page.exposeFunction("heardSummary", (message: ShareData) => {
    shared.push(message);
  });
  await page.addInitScript(() => {
    type TestWindow = Window & { heardSummary: (data: ShareData) => Promise<void> };
    let first = true;
    Object.defineProperty(navigator, "share", {
      value: async (data: ShareData) => {
        if (first) {
          first = false;
          throw new DOMException("Cancel", "AbortError");
        }
        await (window as unknown as TestWindow).heardSummary(data);
      },
    });
  });
  await ready(page, "/health/export", "Export");
  await expect(summary(page)).toContainText("Hay fever");
  await page.getByRole("checkbox", { name: "Conditions", exact: true }).uncheck();
  const question = page.getByLabel("Things I want to ask (optional)");
  await question.fill("What next?\nWhen?");
  const share = page.getByRole("button", { name: "Share summary", exact: true });
  await share.press("Enter");
  await expect(page.getByText("Sharing cancelled.")).toBeVisible();
  await expect(question).toHaveValue("What next?\nWhen?");
  await share.click();
  await expect(page.getByText("Share sheet closed.")).toBeVisible();
  expect(shared).toEqual([
    { title: "Health summary", text: expect.stringContaining("What next?\nWhen?") },
  ]);
  expect(shared[0]?.text).toContain("Vitamin D");
  expect(shared[0]?.text).toContain("Doses taken");
  expect(shared[0]?.text).not.toContain("Hay fever");
  expect(shared[0]?.text).not.toContain("For hay fever.");
  await accessible(page);
});

test("a summary for an appointment is read on screen, narrowed and printed alone", async ({
  page,
}) => {
  await ready(page, "/health/export", "Export");
  const sheet = summary(page);
  await expect(sheet).toBeVisible({ timeout: 30000 });
  await expect(sheet.getByRole("table", { name: /^Doses taken/ })).toContainText("Vitamin D");
  await expect(sheet.getByRole("columnheader", { name: "Doses taken", exact: true })).toBeVisible();
  await accessible(page);

  await page.getByRole("button", { name: "Last 30 days", exact: true }).click();
  await expect(sheet).toContainText("3 Oct – 1 Nov 2026");
  await page.getByRole("checkbox", { name: "Medicines", exact: true }).uncheck();
  await expect(sheet.getByRole("heading", { name: "Current medicines", exact: true })).toHaveCount(
    0,
  );
  await page.getByLabel("Things I want to ask (optional)").fill("Can I stop the tablets?");
  await expect(sheet).toContainText("Can I stop the tablets?");

  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.printedAs = document.title;
    };
  });
  await page.getByRole("button", { name: "Print or save as PDF", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-printed-as",
    "Health summary 2026-10-03 to 2026-11-01",
  );

  // On paper there is only the summary: no shell, no form and no file section.
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect(sheet).toBeVisible();
  // Black ink, also when the screen is dark.
  expect(
    await sheet.evaluate((element) => getComputedStyle(element).color.match(/\d+/g)?.slice(0, 3)),
  ).toEqual(["0", "0", "0"]);
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Health", exact: true })).toBeHidden();
  await expect(page.getByLabel("Things I want to ask (optional)")).toBeHidden();
  await expect(page.getByRole("button", { name: "Download FHIR file", exact: true })).toBeHidden();
});

test("a whole year still fits on three sheets of paper", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium makes a PDF");
  await ready(page, "/health/export", "Export");
  await page.getByRole("button", { name: "Last year", exact: true }).click();
  await expect(summary(page)).toContainText("2 Nov 2025 – 1 Nov 2026", { timeout: 30000 });
  const pdf = (await page.pdf({ format: "A4", preferCSSPageSize: false })).toString("latin1");
  const pages = pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
  expect(pages).toBeGreaterThan(0);
  expect(pages).toBeLessThanOrEqual(3);
});

test("own dates are checked, and the questions are gone after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await ready(page, "/health/export", "Export");
  await page.getByRole("button", { name: "Own dates", exact: true }).click();
  await expect(page.getByLabel("Last day", { exact: true })).toHaveValue("2026-11-01");
  await page.getByLabel("First day", { exact: true }).fill("2026-11-01");
  await page.getByLabel("Last day", { exact: true }).fill("2026-10-01");
  await expect(
    page.getByRole("alert").filter({ hasText: "start date on or before the end date" }),
  ).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await page.getByLabel("Last day", { exact: true }).fill("2026-11-01");
  await expect(summary(page)).toBeVisible({ timeout: 30000 });
  await page.getByLabel("Things I want to ask (optional)").fill("Not kept");
  await accessible(page);
  const warnings: string[] = [];
  page.once("dialog", async (dialog) => {
    warnings.push(dialog.type());
    await dialog.accept();
  });
  await page.reload();
  expect(warnings).toEqual(["beforeunload"]);
  await expect(page.getByLabel("Things I want to ask (optional)")).toHaveValue("", {
    timeout: 30000,
  });
});

test("the file has sleep, workouts and immunisations", async ({ page }) => {
  await ready(page, "/health/export", "Export");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download FHIR file", exact: true }).click();
  const bundle = JSON.parse(await readFile(await (await downloading).path(), "utf8"));
  const resources = (
    bundle.entry as {
      resource: { resourceType: string; code?: { coding?: { code: string }[] } };
    }[]
  ).map(({ resource }) => resource);
  const codes = new Set(resources.map(({ code }) => code?.coding?.[0]?.code));
  expect(codes.has("93832-4")).toBe(true);
  expect(codes.has("55411-3")).toBe(true);
  expect(resources.some(({ resourceType }) => resourceType === "Immunization")).toBe(true);
});
