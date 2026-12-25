// AUTHORED-BY GPT-6.3 Astra
import { type BrowserContext, type Page, test } from "@playwright/test";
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
  await page.screenshot({
    path: `../../artifacts/screens/forms-publish/${name}-${test.info().project.name}.png`,
  });
}
