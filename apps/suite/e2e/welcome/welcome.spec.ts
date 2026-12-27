// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { appRegistry } from "../../src/shell/registry";
import { companionApps } from "../../src/welcome/apps";

test("the guide and the video list follow the visitor's language", async ({ page }) => {
  await page.goto("/welcome");
  await page.locator(".shell-language select").selectOption("fr");
  await expect(page.getByLabel("Choisir une fonction")).toHaveValue("notes");
  await expect(page.locator("#clip-title")).toHaveText("Prendre une note");
  await expect(page.getByTestId("clip-video").locator("track[kind=captions]")).toHaveAttribute(
    "srclang",
    "en",
  );
  await page.getByRole("link", { name: "Commencer la visite guidée" }).click();
  await expect(page.locator("h1")).toHaveText("Visite guidée");
  await page.locator("#step-docs input").check();
  await page.locator(".shell-language select").selectOption("ar");
  await expect(page.locator("#step-docs input")).toBeChecked();
  await expect(page.locator("#step-docs")).toContainText("المستندات");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("welcome shows the directory, captioned tour, pending media and feedback steps", async ({
  page,
}) => {
  await page.goto("/welcome");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Everyday apps that keep your data yours",
  );
  for (const name of [
    "How it works",
    "The apps",
    "Watch first, if you like",
    "One thing at a time",
    "Help us make it better",
  ]) {
    await expect(page.getByRole("heading", { name, exact: true, level: 2 })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Start the guided walkthrough" })).toHaveAttribute(
    "href",
    "/welcome/walkthrough",
  );
  const apps = page.getByRole("navigation", { name: "Suite apps", exact: true });
  // The apps people know come first; the rest, and the developer tools, are one press away.
  const cards = apps.locator("a[data-app]");
  await expect(cards).toHaveCount(appRegistry.length);
  await expect(cards.filter({ visible: true })).toHaveCount(9);
  await apps.getByText(/^\d+ more apps$/).click();
  await expect(cards.filter({ visible: true })).toHaveCount(appRegistry.length);
  await page.getByText(/^\d+ standalone apps and tools$/).click();
  for (const app of appRegistry)
    await expect(apps.locator(`a[data-app="${app.slug}"]`)).toHaveAttribute("href", app.basePath);
  const companions = page.getByRole("navigation", { name: "Companion apps", exact: true });
  for (const app of companionApps)
    await expect(
      companions
        .getByRole("link")
        .filter({ has: page.getByRole("heading", { name: app.name, exact: true }) }),
    ).toHaveAttribute("href", app.href);
  await expect(page.getByTestId("tour-video")).toBeVisible();
  await expect(
    page.getByTestId("tour-video").locator("track[kind=captions][default]"),
  ).toHaveAttribute("src", "/media/suite-walkthrough.vtt");
  // A video that was never made is not announced.
  await expect(page.getByTestId("feedback-pending")).toHaveCount(0);
  await expect(page.getByLabel("Choose a feature")).toHaveValue("notes");
  await expect(page.getByTestId("clip-video")).toHaveAttribute(
    "src",
    "/media/suite-clip-notes.mp4",
  );
  await page.getByTestId("tour-video").evaluate((video) => {
    Object.defineProperty(video, "duration", { value: 201, configurable: true });
    video.dispatchEvent(new Event("loadedmetadata"));
  });
  await expect(page.getByText("3 minutes, with captions")).toBeVisible();
  const a11y = await new AxeBuilder({ page }).analyze();
  expect(
    a11y.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("welcome preserves the demo return route", async ({ page }) => {
  await page.goto("/welcome?next=%2Fdrive");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
    "href",
    "/signin?next=%2Fdrive",
  );
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/drive\/my$/);
  await page
    .getByRole("button", { name: /^Account: / })
    .filter({ visible: true })
    .click();
  await expect(page.getByRole("link", { name: "Give feedback", exact: true })).toHaveAttribute(
    "href",
    "/feedback",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary", { name: "Walkthrough guide" })).toHaveCount(0);
});

test("a listed video with a missing file shows the pending state", async ({ page }) => {
  await page.route("**/media/manifest.json", (route) =>
    route.fulfill({
      json: {
        videos: {
          tour: {
            id: "tour",
            title: "A tour of the Solid Suite",
            summary: "Tour",
            file: "missing-tour.mp4",
          },
        },
        clips: [],
      },
    }),
  );
  await page.goto("/welcome");
  await expect(page.getByTestId("tour-pending")).toContainText("This video isn't ready yet.");
});

test("feature clips follow deep links, selection and autoplay next", async ({ page }) => {
  await page.route("**/media/manifest.json", (route) =>
    route.fulfill({
      json: {
        videos: {},
        clips: [
          {
            id: "drive",
            title: "Find your files",
            summary: "Try Drive.",
            file: "suite-walkthrough.mp4",
            captions: "suite-walkthrough.vtt",
          },
          {
            id: "docs",
            title: "Write a document",
            summary: "Try Docs.",
            file: "suite-walkthrough.mp4",
            captions: "suite-walkthrough.vtt",
          },
        ],
      },
    }),
  );
  await page.goto("/welcome#clip-docs");
  const picker = page.getByLabel("Choose a feature");
  await expect(picker).toHaveValue("docs");
  await picker.selectOption("drive");
  await expect(page).toHaveURL(/#clip-drive$/);
  await page.getByTestId("clip-video").dispatchEvent("ended");
  await expect(picker).toHaveValue("docs");
  await expect(page.getByTestId("clip-video")).toHaveAttribute("autoplay", "");
  await picker.selectOption("drive");
  await page.getByRole("button", { name: "Next: Write a document" }).click();
  await expect(picker).toHaveValue("docs");
  await page.evaluate(() => {
    location.hash = "clip-drive";
  });
  await expect(picker).toHaveValue("drive");
});
