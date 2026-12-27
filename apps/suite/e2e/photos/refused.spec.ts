// AUTHORED-BY Codex GPT-6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  // The demo storage runs in the tab. Refuse only the operation under test.
  await page.addInitScript(() => {
    type Pod = { fetch: typeof fetch };
    let pod: Pod | undefined;
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      get: () => pod,
      set: (value: Pod | undefined) => {
        pod = value;
        if (!value) return;
        const read = value.fetch.bind(value);
        value.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const refusing = sessionStorage.getItem("photos-refusal");
          if (
            (refusing === "library" && method === "GET" && url.endsWith("/photos/")) ||
            (refusing === "edit" && method === "PUT" && url.includes("/photos/albums/")) ||
            (refusing === "save" &&
              method === "PUT" &&
              url.endsWith("/photos/albums/winter-light.ttl"))
          )
            return new Response(null, { status: 403 });
          return read(input, init);
        };
      },
    });
  });
});

test("a refusal on opening Photos explains the problem and Retry reopens the library", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("photos-refusal", "library"));
  await page.goto("/photos");
  const error = page.locator('.pho-page [role="alert"][data-category="forbidden"]');
  await expect(error).toContainText("You don't have access");
  await expect(page.getByText("Can't reach your storage")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem("photos-refusal"));
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".pho-grid")).toHaveAttribute("data-count", "30", { timeout: 30_000 });
  await expect(error).toHaveCount(0);
});

test("a refused album save keeps the name, focus and selection through Retry", async ({ page }) => {
  await page.goto("/photos");
  const grid = page.locator(".pho-page .pho-grid");
  await expect(grid).toHaveAttribute("data-count", "30", { timeout: 30_000 });
  await page.getByRole("button", { name: "Select photos", exact: true }).click();
  for (const n of [0, 2]) await grid.getByRole("checkbox").nth(n).check();
  await page.getByRole("button", { name: "Add to album", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "New album" }).click();
  const field = page.getByRole("textbox", { name: "Album name" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Winter light");
  await page.evaluate(() => sessionStorage.setItem("photos-refusal", "save"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "Couldn't save the album. You don't have access to save here.",
  );
  await expect(page.getByText("Can't reach your storage")).toHaveCount(0);
  await expect(page.getByText(/^Couldn't save this change/)).toHaveCount(0);
  await expect(field).toHaveValue("Winter light");
  await expect(field).toBeFocused();
  await expect(grid.locator("input:checked")).toHaveCount(2);
  await expect(page.getByText("Added to Winter light")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem("photos-refusal"));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added to Winter light", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Winter light created")).toHaveCount(0);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Winter light", level: 1 })).toBeVisible();
  await expect(grid).toHaveAttribute("data-count", "2");
});

test("a refused album edit keeps the name and description together until both are saved", async ({
  page,
}) => {
  await page.goto("/photos/albums");
  await page.getByRole("link", { name: /^Ghent trip/ }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Album options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit name and description" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit album" });
  const name = dialog.getByRole("textbox", { name: "Album name" });
  const description = dialog.getByRole("textbox", { name: "Description" });
  await description.fill("The old harbour at night");
  await name.fill("Evening in Ghent");
  await page.evaluate(() => sessionStorage.setItem("photos-refusal", "edit"));
  await name.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(
    "Couldn't save the album. You don't have access to save here.",
  );
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Evening in Ghent");
  await expect(description).toHaveValue("The old harbour at night");
  await expect(page.getByText(/^Couldn't save this change/)).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem("photos-refusal"));
  await name.press("Enter");
  await expect(dialog).toBeHidden();
  // Closing a phone dialog also navigates back from its history entry.
  // Wait for that navigation before checking durability with a full reload.
  await expect.poll(() => page.evaluate(() => "suiteLayer" in (history.state ?? {}))).toBe(false);
  await expect(page.getByRole("heading", { name: "Evening in Ghent", level: 1 })).toBeVisible();
  await expect(page.getByText("The old harbour at night", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Evening in Ghent", level: 1 })).toBeVisible();
  await expect(page.getByText("The old harbour at night", { exact: true })).toBeVisible();
});
