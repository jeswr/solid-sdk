// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { accessible, ready, resetHealthDemo } from "./helpers";

test("bp and bpm are distinct, and Health search opens goals and the appointment summary", async ({
  page,
}) => {
  await seedDemoSession(page);
  await resetHealthDemo(page);
  const find = (term: string) => ready(page, `/health/search?q=${term}`, `Results for “${term}”`);
  const results = page.locator(".hlt-search-results");
  await find("bp");
  await expect(results.getByRole("link", { name: "Blood pressure", exact: true })).toBeVisible();
  await expect(results).not.toContainText("Heart rate");
  await find("bpm");
  await expect(results.getByRole("link", { name: "Heart rate", exact: true })).toBeVisible();
  await find("essure");
  await expect(page.getByText("No matches in Health")).toBeVisible();
  await expect(page.getByText(/clear your filters/i)).toHaveCount(0);
  await find("goals");
  await results.getByRole("link", { name: "Goals", exact: true }).press("Enter");
  const goals = page.getByRole("dialog", { name: "Goals", exact: true });
  await expect(goals).toBeVisible();
  await expect(page).toHaveURL(/\/health$/);
  await page.keyboard.press("Escape");
  await expect(goals).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Summary" })).toBeVisible();
  await expect(goals).toHaveCount(0);
  await find("import");
  await expect(results.getByRole("link", { name: "Import", exact: true })).toHaveAttribute(
    "href",
    "/health/import",
  );
  await find("export");
  await expect(results.getByRole("link", { name: "Export", exact: true })).toHaveAttribute(
    "href",
    "/health/export",
  );
  await find("doctor");
  await accessible(page);
  await results.getByRole("link", { name: "Summary for an appointment" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Summary for an appointment" })).toBeInViewport();
});
