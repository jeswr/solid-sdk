// AUTHORED-BY Claude Opus 5.5
// DRV-12 acceptance (sst-a2d0): items a friend shared and announced in the inbox appear in
// Drive's Shared with me without the user ever opening their link.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

test("Shared with me lists inbox shares that were never opened, with sender and role", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));
  await page.goto("/drive/shared");
  await expect(
    page.getByRole("heading", { level: 1, name: "Shared with me", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Items appear here when someone notifies you")).toBeVisible();
  const rows = page.locator("tr[data-url]");
  // The seeded friends announced five items; none has been opened on this fresh demo.
  await expect(rows).toHaveCount(5);
  const launch = rows.filter({ hasText: "Launch plan" });
  await expect(launch).toHaveCount(1);
  await expect(launch).toHaveAttribute("data-url", /^https:\/\/friends\.demo\.pod\//);
  await expect(launch).toContainText("Editor");
  const budget = rows.filter({ hasText: "Trip budget" });
  await expect(budget).toContainText("Viewer");
  // Listing never requests the shared items themselves: only opening one does.
  const shared = await rows.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-url") as string),
  );
  expect(shared).toHaveLength(5);
  expect(requested.filter((url) => shared.includes(url))).toEqual([]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((item) => item.impact === "serious" || item.impact === "critical"),
  ).toEqual([]);
  await page.reload();
  await expect(page.locator("tr[data-url]")).toHaveCount(5);
});

test("a friend's presentation is announced as one and opens in Slides, to view", async ({
  page,
}) => {
  // It used to open as a card of raw data in Drive.
  await page.goto("/drive/shared");
  const row = page.locator("tr[data-url]").filter({ hasText: "A seed library" });
  await row.dblclick();
  await expect(page).toHaveURL(/\/slides\?deck=/);
  await expect(
    page.getByText(/shared this presentation\. You can view and present it/),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "A seed library for Little Lantern" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Slide title", exact: true })).toHaveCount(0);
  // Back leads to the list, not to the page that passed it on.
  await page.goBack();
  await expect(page).toHaveURL(/\/drive\/shared$/);
  // The suite's own list says what it is, and leads to the same place.
  await page.goto("/shared");
  const list = page.getByRole("list", { name: "Shared items" });
  await expect(list.getByText(/shared a presentation/)).toBeVisible();
  await list.getByRole("link", { name: "A seed library for Little Lantern", exact: true }).click();
  await expect(page).toHaveURL(/\/slides\?deck=/);
});

test("other data in a slides folder stays in Drive", async ({ page }) => {
  const root = "https://garden.example/";
  const accounts: (string | undefined)[] = [];
  await page.route(`${root}**`, (route) => {
    const { pathname } = new URL(route.request().url());
    accounts.push(route.request().headers().authorization);
    if (pathname !== "/slides/list.ttl")
      return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } });
    return route.fulfill({
      contentType: "text/turtle",
      headers: { "access-control-allow-origin": "*" },
      body: '<#it> a <https://schema.org/ItemList>; <https://schema.org/name> "Seeds to buy".',
    });
  });
  await page.goto(`/drive/p/${encodeRef(`${root}slides/list.ttl`)}`);
  await expect(page.getByText("Seeds to buy")).toBeVisible();
  await expect(page).toHaveURL(/\/drive\/p\//);
  expect(accounts.filter(Boolean)).toEqual([]);
});
