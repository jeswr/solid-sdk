// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

export async function openAgent(page: Page, route: string) {
  // The agent sits behind the shell's session guard, like every other real app route.
  await seedDemoSession(page);
  await page.goto(`/agent/${route}`);
  await page.waitForFunction(() => !!window.__suiteDemoPod);
  await expect(
    page.getByRole("heading", { level: 1 }).filter({ visible: true }).first(),
  ).toBeVisible();
}
/** The agent's own sidebar is a drawer on small screens. */
export async function showSidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) >= 1024) return;
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(page.getByRole("navigation", { name: "Agent", exact: true })).toBeVisible();
}
export async function hideSidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) >= 1024) return;
  // The first Escape may only dismiss the focused close button's tooltip.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("navigation", { name: "Agent", exact: true })).toBeHidden({
      timeout: 500,
    });
  }).toPass();
}
export async function agentScreenshot(page: Page, info: TestInfo, name: string) {
  const report = await new AxeBuilder({ page }).analyze();
  expect(
    report.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const directory = fileURLToPath(
    new URL("../../../../artifacts/playwright/agent/", import.meta.url),
  );
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/${name}-${info.project.name}.png`, fullPage: true });
}
export async function setupAgentKey(page: Page) {
  await openAgent(page, "settings");
  await page.getByRole("button", { name: "Set up this device", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Set up this device", exact: true })
    .click();
  await expect(page.getByText("This device can approve", { exact: true })).toBeVisible();
}
