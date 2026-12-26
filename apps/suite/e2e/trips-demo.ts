// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page } from "@playwright/test";

/** Disconnect this tab alone. A second tab can still make a change on the pod. */
export async function disconnectTab(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  const network = (offline: boolean) =>
    client.send("Network.emulateNetworkConditions", {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  await network(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  return async () => {
    await network(false);
    await client.detach();
  };
}
