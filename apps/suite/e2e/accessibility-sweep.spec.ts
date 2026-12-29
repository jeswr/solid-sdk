// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fadedIn, seriousViolations } from "./axe-results";
import { seedDemoSession } from "./demo-session";

/**
 * The first screen of every app and of the pages people reach most, with the demo's story in them.
 * Each app's own specs go deeper; this one notices a page that nobody checked.
 */
const PAGES = [
  "/home",
  "/ask",
  "/agent",
  "/agent/approvals",
  "/bookmarks",
  "/calendar/week",
  "/calendar/month",
  "/calendar/agenda",
  "/chat",
  "/connect",
  "/contacts",
  "/contacts/new",
  "/docs",
  "/docs/new",
  "/drive/my",
  "/events",
  "/forms",
  "/health",
  "/health/diary",
  "/insights",
  "/journal",
  "/mail/inbox",
  "/mail/compose",
  "/media",
  "/money",
  "/money/transactions",
  "/money/categories",
  "/music",
  "/notes",
  "/notifications",
  "/permissions",
  "/photos",
  "/photos/albums",
  "/places",
  "/publish",
  "/recipes",
  "/search",
  "/settings",
  "/settings/appearance",
  "/shared",
  "/sheets",
  "/sheets/new",
  "/slides",
  "/tasks/today",
  "/tasks/inbox",
  "/trips",
  "/wallet",
  "/whiteboard",
];

/** Faults that are not in our hands, or that the rule sees where there is none. */
const ACCEPTED: Record<string, string[]> = {
  // Empty space of a day, partly under its events; "New event" does the same.
  "/calendar/week": ["target-size"],
  // A day is named by its date. The events in it are controls with names of their own.
  "/calendar/month": ["label-content-name-mismatch"],
  // A branch of the tree holds its own buttons, whose words are not part of its name.
  "/money/categories": ["label-content-name-mismatch"],
  // "1 year ago: Fog in the park" over two lines, which the rule reads as one word.
  "/photos": ["label-content-name-mismatch"],
  // The spreadsheet engine's zoom slider; "Zoom levels" beside it is large enough.
  "/sheets/new": ["target-size"],
};

for (const path of PAGES)
  test(`${path} has no serious accessibility fault`, async ({ page }) => {
    await seedDemoSession(page, { story: true });
    await page.goto(path);
    await expect(page.locator("main h1, h1").first()).toBeAttached({ timeout: 20_000 });
    await expect(page.locator('main [aria-busy="true"], main [class*="skeleton" i]')).toHaveCount(
      0,
      { timeout: 20_000 },
    );
    await fadedIn(page);
    const results = await new AxeBuilder({ page })
      // WCAG 2.2: a control is at least 24 px, or has that much room.
      .options({ rules: { "target-size": { enabled: true } } })
      .analyze();
    expect(
      seriousViolations(results)
        .filter(({ id }) => !ACCEPTED[path]?.includes(id))
        .map(({ id, nodes }) => ({
          id,
          nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
        })),
    ).toEqual([]);
    expect(await page.locator("h1").filter({ visible: true }).count()).toBeLessThanOrEqual(1);
    expect(await page.title()).toMatch(/Solid Suite$/);
    const wider = () =>
      page.evaluate(() =>
        [document.documentElement, document.querySelector("main")].map((el) =>
          el ? el.scrollWidth - el.clientWidth : "missing",
        ),
      );
    await expect.poll(wider).toEqual([0, 0]);
    // Text at 400% is a page 320 px wide. Only tables and canvases may scroll sideways.
    await page.setViewportSize({ width: 320, height: 640 });
    await expect.poll(wider).toEqual([0, 0]);
  });
