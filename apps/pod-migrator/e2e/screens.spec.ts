// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// No name in the fixtures ever reaches the network.
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) =>
    ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
      ? route.continue()
      : route.abort(),
  );
});

test("connection, options, review, run, and result screens", async ({ page }, info) => {
  test.setTimeout(90_000);
  const directory = fileURLToPath(new URL("./screens/", import.meta.url));
  await mkdir(directory, { recursive: true });
  const capture = async (screen: string) => {
    for (const field of await page
      .locator('input:visible:not([type="radio"],[type="checkbox"]),select:visible')
      .all()) {
      expect(
        await field.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
      ).toBeGreaterThanOrEqual(16);
    }
    if (page.viewportSize()?.width === 375) {
      const steps = page.locator(".stepper li");
      await expect(steps).toHaveCount(6);
      for (const step of await steps.all()) {
        expect(
          await step.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
        ).toBeGreaterThanOrEqual(14);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `${directory}/${info.project.name}-${screen}.png`,
      fullPage: true,
      animations: "disabled",
    });
  };
  // A sign-in card squeezed into a sliver still causes no overflow, so measure the card itself.
  const expectReadableCard = async (side: "source" | "target") => {
    const card = page.getByRole("region", {
      name: side === "source" ? "Your old pod" : "Your new pod",
    });
    expect((await card.boundingBox())?.width).toBeGreaterThan(280);
    expect(
      (await card.getByRole("textbox", { name: "Account ID" }).boundingBox())?.width,
    ).toBeGreaterThan(200);
  };
  await page.goto("/?signed-out=both");
  await expect(
    page.getByRole("region", { name: "Your old pod" }).getByRole("textbox", { name: "Account ID" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to your new pod" })).toBeDisabled();
  await expect(page.getByText("Finish signing in in the other window.").first()).toBeHidden();
  await expectReadableCard("source");
  await capture("connect");
  await page.goto("/?signed-out=target");
  await page.getByRole("button", { name: "Continue to your new pod" }).click();
  await expectReadableCard("target");
  await capture("connect-target");
  await page.goto("/");
  await page.getByRole("button", { name: "Continue to your new pod" }).click();
  await page.getByRole("button", { name: "Continue to options" }).click();
  await expect(page.getByRole("radio", { name: /leaving it/ })).toBeChecked();
  const folder = page.getByRole("textbox", { name: "Folder in your new pod" });
  await folder.fill("Family photos");
  await expect(page.getByLabel("Where your files will go")).toHaveText(/\/Family%20photos\/$/);
  await capture("options");
  await folder.clear();
  await page.getByRole("button", { name: "Make the plan" }).click();
  await expect(page.getByRole("button", { name: "Start the move" })).toBeDisabled();
  const suggestions = page.getByRole("radio", { name: /Suggested/ });
  await expect(suggestions).toHaveCount(4);
  await page.getByText("Choose one by one (3)", { exact: true }).click();
  await page.getByText("Choose what to move").click();
  await page.getByRole("button", { name: "Open photos/" }).click();
  await page.getByRole("checkbox", { name: "summer/" }).uncheck();
  await capture("review");
  await page.getByRole("checkbox", { name: "summer/" }).check();
  await page
    .getByRole("radio", { name: /Stop the move/ })
    .first()
    .check();
  await expect(page.getByText("Nothing will be moved.")).toBeVisible();
  await suggestions.first().check();
  await page.getByRole("button", { name: "Use all suggestions" }).click();
  for (const suggestion of await suggestions.all()) await expect(suggestion).toBeChecked();
  await expect(page.getByText("No file is left out.")).toBeVisible();
  const accepted = page.getByRole("checkbox", { name: /I have checked where/ });
  await accepted.check();
  await capture("accepted");
  await page.getByRole("button", { name: "Start the move" }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "42");
  await capture("run");
  await page.evaluate(() => window.dispatchEvent(new Event("finish-fixture-migration")));
  await expect(page.getByText("The copies are checked", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your apps can find your data in 2 new/)).toBeVisible();
  await capture("result");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save this report" }).click();
  expect((await download).suggestedFilename()).toBe("pod-migration-report.json");
});

test("a new pod that fills up", async ({ page }, info) => {
  await page.goto("/?full");
  await page.getByRole("button", { name: "Continue to your new pod" }).click();
  await page.getByRole("button", { name: "Continue to options" }).click();
  await page.getByRole("button", { name: "Make the plan" }).click();
  await expect(page.getByRole("button", { name: "Start the move" })).toBeVisible();
  await page.getByRole("button", { name: "Use all suggestions" }).click();
  await page.getByRole("checkbox", { name: /I have checked where/ }).check();
  await page.getByRole("button", { name: "Start the move" }).click();
  await expect(page.getByRole("progressbar")).toBeVisible();
  // The review also shows a progress bar, before the fixture can finish.
  await expect(page.getByRole("progressbar", { name: "Copying your files" })).toHaveAttribute(
    "value",
    "42",
  );
  await page.evaluate(() => window.dispatchEvent(new Event("finish-fixture-migration")));
  await expect(page.getByRole("heading", { name: "Your new pod is full" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: fileURLToPath(new URL(`./screens/${info.project.name}-full.png`, import.meta.url)),
    fullPage: true,
    animations: "disabled",
  });
});
