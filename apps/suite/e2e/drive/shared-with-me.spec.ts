// AUTHORED-BY Claude Opus 5.5
// DRV-12 acceptance (sst-a2d0): items a friend shared and announced in the inbox appear in
// Drive's Shared with me without the user ever opening their link.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(({ page }) => seedDemoSession(page));

test("Shared with me lists inbox shares that were never opened, with sender and role", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));
  await page.goto("/drive/shared");
  await expect(
    page.getByRole("heading", { level: 2, name: "Shared with me", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Items appear here when someone notifies you")).toBeVisible();
  const rows = page.locator("tr[data-url]");
  // The seeded friends announced four items; none has been opened on this fresh demo.
  await expect(rows).toHaveCount(4);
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
  expect(shared).toHaveLength(4);
  expect(requested.filter((url) => shared.includes(url))).toEqual([]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((item) => item.impact === "serious" || item.impact === "critical"),
  ).toEqual([]);
  await page.reload();
  await expect(page.locator("tr[data-url]")).toHaveCount(4);
});
