// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** The demo handles its own requests, so a browser route cannot delay or refuse one.
 * Intercept only this page's local fixture, after its first opening has seeded Health. */
export async function interceptHealthDemo(
  page: Page,
  operation: "hold access" | "refuse a reading",
) {
  await page.addInitScript((plan) => {
    let refused = false;
    const release = new Promise<void>((resolve) =>
      window.addEventListener("releaseAccessCheck", () => resolve(), { once: true }),
    );
    Object.defineProperty(window, "__suiteDemoPod", {
      configurable: true,
      set(pod: { fetch: typeof globalThis.fetch }) {
        const send = pod.fetch;
        pod.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (plan === "hold access" && url.includes("/health/") && url.endsWith(".acl")) {
            document.documentElement.dataset.checkingAccess = "yes";
            await release;
          }
          const reading = url.includes("/health/observations/") && url.endsWith(".ttl");
          if (plan === "refuse a reading" && reading && !refused && init?.method === "PUT") {
            refused = true;
            return new Response(null, { status: 403 });
          }
          const response = await send(input, init);
          if (response.ok && reading) document.documentElement.dataset.readHealth = "yes";
          return response;
        };
        Object.defineProperty(window, "__suiteDemoPod", { configurable: true, value: pod });
      },
    });
  }, operation);
}

export async function resetHealthDemo(page: Page) {
  // Keep Date deterministic while timers continue to run for autosync and UI waits.
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await page.route("**/__health-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__health-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod database deletion blocked"));
    });
  });
  await page.unroute("**/__health-test-reset");
}
/** The suite no longer starts in a demo session: sign in to the demo pod explicitly. */
export async function signInDemo(page: Page) {
  // AUTHORED-BY Claude Opus 5.5
  await page.goto("/signin");
  await page.getByRole("button", { name: "Try it with a demo pod", exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
}
export async function ready(page: Page, path: string, heading: string) {
  await page.goto(path);
  // A cold demo pod can take longer than the default 5s to open on a loaded machine.
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible({
    timeout: 30000,
  });
  // The heading is there at once; what goes under it isn't until Health has opened.
  await expect(page.getByRole("status", { name: /Loading|Preparing/ })).toHaveCount(0, {
    timeout: 30000,
  });
}
export async function accessible(page: Page) {
  await expect(page).toHaveTitle(/Health/);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Leaves the demo pod's Health folder with nothing recorded, as in a pod that is new. */
export async function emptyHealth(page: Page) {
  await ready(page, "/health", "Summary");
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await page.route("**/__health-test-empty", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Empty</title>" }),
  );
  await page.goto("/__health-test-empty");
  const removed = await page.evaluate(async () => {
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const kept =
      /^(\..*|(observations|records|conditions|medications|immunisations|workouts|diary|doses)\/(\.acl)?)?$/;
    const drop = (url: string) => {
      const at = url.indexOf("/health/");
      return at >= 0 && !kept.test(url.slice(at + "/health/".length));
    };
    const database = await answer(indexedDB.open("solid-suite-demo"));
    const transaction = database.transaction("pods", "readwrite");
    const pods = transaction.objectStore("pods");
    let count = 0;
    for (const key of await answer(pods.getAllKeys())) {
      const record = await answer(pods.get(key));
      const snapshot = record.snapshot ?? record;
      for (const field of ["resources", "containers"])
        snapshot[field] = snapshot[field].filter(([url]: [string]) => {
          if (drop(url)) count++;
          return !drop(url);
        });
      for (const [, container] of snapshot.containers)
        for (const [name, value] of Object.entries(container ?? {}))
          if (Array.isArray(value))
            container[name] = value.filter((item) => typeof item !== "string" || !drop(item));
      pods.put(record, key);
    }
    await new Promise((resolve) => {
      transaction.oncomplete = resolve;
    });
    return count;
  });
  expect(removed).toBeGreaterThan(20);
}
