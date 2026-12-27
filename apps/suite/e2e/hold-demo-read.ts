// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, type Page } from "@playwright/test";

/** Hold a successful demo response in just this tab while a second tab refreshes. */
export async function holdDemoRead(page: Page, path: RegExp) {
  await page.evaluate((path) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Open the demo before delaying a read");
    const send = pod.fetch;
    const release = new Promise<void>((resolve) => {
      window.addEventListener("releaseDemoRead", () => resolve(), { once: true });
    });
    const delayed: typeof fetch = async (input, init) => {
      const response = await send(input, init);
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (method === "GET" && response.ok && path.test(url)) {
        document.documentElement.dataset.readHeld = "yes";
        await release;
      }
      return response;
    };
    Object.assign(pod, { fetch: delayed });
  }, path);
  return {
    waiting: () => expect(page.locator("html")).toHaveAttribute("data-read-held", "yes"),
    release: () => page.evaluate(() => window.dispatchEvent(new Event("releaseDemoRead"))),
  };
}
