// AUTHORED-BY Claude Opus 5.6
import { expect, type Page } from "@playwright/test";

/**
 * What has just closed on a phone has taken its step out of the browser's history. A script reloads
 * sooner than a person can, and the step would then stop the page from loading.
 */
export async function historySettled(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (history.state as Record<string, unknown> | null)?.suiteLayer))
    .toBeUndefined();
}
