// AUTHORED-BY GPT-6.3 Astra
import { type BrowserContext, type Page, test } from "@playwright/test";
import { fadedIn } from "./axe-results";
import { seedDemoSession } from "./demo-session";

/** These journeys need only the local app. Individual tests may supply other requests from fixtures. */
export const localOnly = (context: BrowserContext) =>
  context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());

export async function demo({ page }: { page: Page }) {
  await localOnly(page.context());
  await seedDemoSession(page);
}

export async function capture(page: Page, name: string) {
  if (!process.env.SUITE_E2E_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await fadedIn(page);
  const project = test.info().project.name;
  const shot = (mode: string) =>
    page.screenshot({ path: `../../artifacts/screens/forms-publish/${name}-${mode}.png` });
  await shot(project);
  if (process.env.SUITE_E2E_SHOTS === "both" && project.endsWith("-light")) {
    try {
      await page.emulateMedia({ colorScheme: "dark" });
      await shot(project.replace(/-light$/, "-dark"));
    } finally {
      await page.emulateMedia({ colorScheme: "light" });
    }
  }
}
