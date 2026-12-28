// AUTHORED-BY Claude Opus 5.6
import type { Page } from "@playwright/test";

/**
 * Opens Money for the first time in a test. That visit writes six months of sample data before the
 * page shows anything but "Opening Money", which on a busy machine takes longer than an
 * expectation waits. So this waits for the data, and what follows for the page alone.
 */
export async function openMoney(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => {
    const pod = window.__suiteDemoPod;
    return !!pod?.has(new URL("money/.sample-complete", pod.root).href);
  });
}
