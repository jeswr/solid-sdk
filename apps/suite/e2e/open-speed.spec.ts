// AUTHORED-BY Claude Opus 5.6

import { suiteApps } from "@jeswr/suite-ui";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

/**
 * How much an app may ask of a pod before it is usable. What makes an app slow on a real server
 * is reads that wait for one another: a hundred reads at once cost about one round trip, but a
 * hundred in sequence cost a hundred. So each pod request takes `LATENCY_MS` here, and the
 * budget is the longest chain of requests that followed one another, which does not depend on
 * how fast this machine is.
 *
 * Over budget? Send reads together (`mapConcurrent`), reuse what the app has already read, or
 * move work until after the first view. Raise a number only for data that an app has to show.
 */
const LATENCY_MS = 100;
const BUDGET = { chain: 16, requests: 130 };
const ALLOWED: Record<string, Partial<typeof BUDGET>> = {
  // Home's cards cover every item in the pod, and Places shows each stop of each day.
  home: { requests: 700 },
  places: { requests: 200 },
  // Permissions reads the access rules of every item in the pod before it reports on them.
  permissions: { chain: 90, requests: 1500 },
  // Insights shows moods too, and a journal is one file an entry, each read and checked for privacy.
  insights: { requests: 200 },
};

// The demo that a visitor sees, with its story: more data than the other specs' plain demo.
test.use({ storageState: { cookies: [], origins: [] } });

interface Sent {
  start: number;
  end?: number;
  request: string;
}
declare global {
  interface Window {
    suitePodRequests: Sent[];
  }
}

/** Delays and records everything asked of the demo pod once `slow` is set for the tab. */
async function recordPod(page: Page) {
  await page.addInitScript((latency) => {
    window.suitePodRequests = [];
    const wait = () =>
      sessionStorage.getItem("slow")
        ? new Promise((resolve) => setTimeout(resolve, latency / 2))
        : undefined;
    let pod: typeof window.__suiteDemoPod;
    Object.defineProperty(window, "__suiteDemoPod", {
      get: () => pod,
      set(next: NonNullable<typeof pod>) {
        if (next === pod) return;
        const send = next.fetch;
        const slow: typeof fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          const sent: Sent = { start: performance.now(), request: `${method} ${url}` };
          window.suitePodRequests.push(sent);
          await wait();
          try {
            return await send(input, init);
          } finally {
            await wait();
            sent.end = performance.now();
          }
        };
        pod = Object.assign(next, { fetch: slow });
      },
    });
  }, LATENCY_MS);
}

/** The app's own content is on the page and nothing on it is still loading. */
async function usable(page: Page) {
  await page.waitForFunction(
    () => {
      const main = document.querySelector("main");
      return (
        main &&
        main.innerText.length > 40 &&
        !document.querySelector('[aria-busy="true"], [class*="skeleton" i]')
      );
    },
    undefined,
    { timeout: 20_000, polling: 50 },
  );
}

/** Everything the app started has finished, including samples it writes after its first view. */
async function settled(page: Page) {
  await page.waitForFunction(
    () => {
      const now = performance.now();
      return window.suitePodRequests.every(({ end }) => end !== undefined && now - end > 300);
    },
    undefined,
    { timeout: 20_000, polling: 100 },
  );
}

/** The longest run of requests in which each started only after the one before had ended. */
function longestChain(sent: readonly Sent[]): string[] {
  const chains: string[][] = [];
  sent.forEach((request, index) => {
    let before: string[] = [];
    for (let earlier = 0; earlier < index; earlier++) {
      const { end } = sent[earlier] as Sent;
      const chain = chains[earlier] as string[];
      if (end !== undefined && end <= request.start && chain.length > before.length) before = chain;
    }
    chains.push([...before, request.request]);
  });
  return chains.reduce((longest, chain) => (chain.length > longest.length ? chain : longest), []);
}

const apps = suiteApps.map(({ slug }) => slug);
const GROUPS = 4;
for (let group = 0; group < GROUPS; group++) {
  const members = apps.filter((_, index) => index % GROUPS === group);
  test(`opens within its pod budget: ${members.join(", ")}`, async ({ page }) => {
    // It opens up to eight apps twice.
    test.slow();
    await seedDemoSession(page, { story: true });
    await recordPod(page);
    // The first visits build the demo and each app's samples; the budget is for coming back.
    for (const slug of members) {
      await page.goto(`/${slug}`);
      await usable(page);
      await settled(page);
    }
    await page.evaluate(() => sessionStorage.setItem("slow", "1"));
    for (const slug of members) {
      const budget = { ...BUDGET, ...ALLOWED[slug] };
      const visit = async () => {
        await page.goto(`/${slug}`);
        await usable(page);
        const sent = await page.evaluate(() => window.suitePodRequests);
        return { sent, chain: longestChain(sent) };
      };
      let { sent, chain } = await visit();
      // A busy machine starts requests late, and one that starts after another has ended counts
      // as waiting for it. Requests that really wait for each other do so on every visit.
      for (let more = 0; more < 2 && chain.length > budget.chain; more++)
        ({ sent, chain } = await visit());
      test.info().annotations.push({
        type: "pod",
        description: `${slug}: ${chain.length} in sequence, ${sent.length} requests`,
      });
      expect
        .soft(chain.length, `${slug} waits for too many requests in turn:\n${chain.join("\n")}`)
        .toBeLessThanOrEqual(budget.chain);
      expect
        .soft(sent.length, `${slug} sends too many requests`)
        .toBeLessThanOrEqual(budget.requests);
    }
  });
}

test("gives the open app the page to itself before preparing the others", async ({ page }) => {
  // The rail used to download and run Home, Drive, Docs and Permissions while the open app was
  // starting, which held back its first read.
  await seedDemoSession(page);
  await page.goto("/tasks/inbox");
  await usable(page);
  const others = () =>
    page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter(({ name }) => {
          const { pathname, searchParams } = new URL(name);
          return searchParams.has("_rsc") && !pathname.startsWith("/tasks");
        })
        .map(({ startTime }) => startTime),
    );
  await expect.poll(async () => (await others()).length, { timeout: 20_000 }).toBeGreaterThan(0);
  expect(Math.min(...(await others()))).toBeGreaterThan(3000);
});
