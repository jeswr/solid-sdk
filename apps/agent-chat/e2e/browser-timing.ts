// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
import { writeFile } from "node:fs/promises";
import { type Browser, chromium, expect, type Page } from "@playwright/test";
import { browserLaunchOptions, confirmDemo, holdUntil, send } from "./browser.ts";
import { productionOrigin, productionPaths, startProductionServer } from "./production-server.ts";

type LongTask = { name: string; startTime: number; duration: number };
type Timing = { now: number; usableMs?: number; longTasks: LongTask[] };

declare global {
  interface Window {
    readErrandTiming: () => Timing;
  }
}

function observeTiming() {
  if (!PerformanceObserver.supportedEntryTypes.includes("longtask")) {
    throw new Error("Chromium does not expose Long Tasks");
  }
  const longTasks: LongTask[] = [];
  const collect = (entries: PerformanceEntry[]) => {
    for (const { name, startTime, duration } of entries) {
      longTasks.push({ name, startTime, duration });
    }
  };
  const observer = new PerformanceObserver((list) => collect(list.getEntries()));
  observer.observe({ type: "longtask", buffered: true });

  let usableMs: number | undefined;
  const readiness = new MutationObserver(() => {
    if (document.querySelector("#composer:not(:disabled)")) {
      usableMs = performance.now();
      readiness.disconnect();
    }
  });
  readiness.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });
  window.readErrandTiming = () => {
    collect(observer.takeRecords());
    return { now: performance.now(), usableMs, longTasks };
  };
}

function measure(longTasks: LongTask[], startMs: number, endMs: number) {
  const tasks = longTasks.filter(
    ({ startTime, duration }) => startTime < endMs && startTime + duration > startMs,
  );
  return { startMs, elapsedMs: endMs - startMs, longTasks: tasks };
}

const check = expect.configure({ timeout: 15_000 });
const demoVerification = (page: Page) => page.getByRole("dialog", { name: "Confirm it is you" });
const limitMeter = (page: Page) => page.locator(".limit-chip").last();
const welcome = (page: Page) => page.getByRole("heading", { name: /What should I take care of/ });
const seedRuns = 5;
const completedRestoreBudgetMs = 3_000;

async function chooseSneakers(page: Page, product: string) {
  // Scope to the chat pane: the rail also lists earlier chats under this title.
  const chat = page.getByRole("main");
  await chat.getByRole("button", { name: "Find me running sneakers under $25" }).first().click();
  await chat
    .locator(".product")
    .filter({ hasText: product })
    .getByRole("button", { name: "Choose" })
    .click();
}

const blockedUpsell = (page: Page) => chooseSneakers(page, "Roadrunner Lite");

// Seed with the same Roadrunner Lite checkout the Blocked upsell flow measures. Each store
// page publication replaces the publisher's earlier statement, so repeat checkouts in one
// profile keep the upsell stop (PR #733).
async function seedCheckout(page: Page) {
  await chooseSneakers(page, "Roadrunner Lite");
  await check(
    page.getByRole("dialog", { name: /^May I pay .* to Stride & Co for Roadrunner Lite/ }),
  ).toBeVisible();
  await decline(page);
}

async function decline(page: Page) {
  await page.getByRole("button", { name: "Not now" }).last().click();
  await confirmDemo(page);
  await declined(page);
}

async function declined(page: Page) {
  await check(page.getByText(/You said no/).last()).toBeVisible();
  await check(page.getByRole("dialog")).toHaveCount(0);
}

async function mortgageOutcome(page: Page) {
  await check(page.getByText("Decision in principle", { exact: true })).toBeVisible();
  await check(page.getByText("up to $272,000", { exact: true })).toBeVisible();
  await check(page.getByText("Income", { exact: true })).toBeVisible();
}

const flows = [
  {
    name: "Blocked upsell",
    run: blockedUpsell,
    async outcome(page: Page) {
      await check(page.getByText("The gate stopped this action")).toBeVisible();
      await check(page.getByRole("button", { name: "Set a spending limit" })).toBeVisible();
    },
  },
  {
    name: "Set limit and pay",
    async run(page: Page) {
      await page.getByRole("button", { name: "Set a spending limit" }).click();
      await holdUntil(page, /Hold to set limit/, demoVerification(page));
      await confirmDemo(page);
    },
    async outcome(page: Page) {
      await check(limitMeter(page)).toContainText("$20 of $100");
    },
  },
  {
    name: "Reorder socks",
    run: (page: Page) => send(page, "Reorder my usual socks"),
    async outcome(page: Page) {
      await check(limitMeter(page)).toContainText("$32 of $100");
    },
  },
  {
    name: "Over-limit jacket",
    run: (page: Page) => send(page, "Buy the jacket"),
    async outcome(page: Page) {
      await check(page.getByRole("button", { name: "Raise limit", exact: true })).toBeVisible();
      await check(page.getByRole("dialog").getByText("$85", { exact: true })).toBeVisible();
    },
  },
  {
    name: "Mortgage, with income only",
    async run(page: Page) {
      await send(page, "Get a mortgage decision in principle");
      await page.getByRole("button", { name: "Go with North Bank" }).click();
      await page.getByRole("button", { name: "Start face check" }).click();
      await confirmDemo(page);
      await page.getByRole("switch", { name: "Share Bank balance" }).click();
      await holdUntil(page, /^Propose sharing less/, demoVerification(page));
      await confirmDemo(page);
      await holdUntil(page, /^Share 1/, demoVerification(page));
      await confirmDemo(page);
    },
    outcome: mortgageOutcome,
  },
];

async function reloadAndMeasure(page: Page, outcome: (page: Page) => Promise<void>) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await check(page.getByRole("textbox", { name: "Message Errand" })).toBeEnabled();
  await outcome(page);
  const { usableMs, longTasks } = await page.evaluate(() => window.readErrandTiming());
  if (usableMs === undefined) throw new Error("The browser did not observe restore readiness");
  return measure(longTasks, 0, usableMs);
}

async function timeHistory(browser: Browser, url: string, history: "short" | "long") {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addInitScript(observeTiming);
    await page.goto(url);
    await page.getByRole("button", { name: "Confirm setup" }).click();
    await confirmDemo(page);
    await check(page.getByRole("textbox", { name: "Message Errand" })).toBeEnabled();

    const seededChats = history === "long" ? seedRuns : 0;
    for (let index = 0; index < seededChats; index++) {
      if (index > 0) await page.getByRole("button", { name: "New chat" }).first().click();
      await seedCheckout(page);
    }
    const startup = await reloadAndMeasure(page, async (restored) => {
      if (seededChats) await declined(restored);
      else await check(welcome(restored)).toBeVisible();
      await check(
        restored
          .getByRole("navigation", { name: "Main" })
          .getByRole("button", { name: /Find me running sneakers/ }),
      ).toHaveCount(seededChats);
    });
    if (seededChats) {
      await page.getByRole("button", { name: "New chat" }).first().click();
      await check(welcome(page)).toBeVisible();
    }

    const timings = [];
    for (const flow of flows) {
      const start = await page.evaluate(() => performance.now());
      await flow.run(page);
      await flow.outcome(page);
      const { now, longTasks } = await page.evaluate(() => window.readErrandTiming());
      const run = measure(longTasks, start, now);
      const restore = await reloadAndMeasure(page, flow.outcome);
      timings.push({ name: flow.name, run, restore });
      if (flow.name === "Over-limit jacket") {
        if (history === "short") {
          await holdUntil(page, /Just this once/, demoVerification(page));
          await confirmDemo(page);
          await check(page.locator(".receipt-head")).toHaveCount(3);
        } else {
          await decline(page);
        }
      }
    }
    const completedRestores = [];
    if (history === "short") {
      const first = timings.at(-1)?.restore;
      if (!first) throw new Error("Missing the restore after the completed mortgage");
      await check(page.locator(".receipt-head")).toHaveCount(3);
      const outcome = async (restored: Page) => {
        await mortgageOutcome(restored);
        await check(restored.locator(".receipt-head")).toHaveCount(3);
      };
      completedRestores.push(first, await reloadAndMeasure(page, outcome));
    }
    return { history, seededChats, startup, flows: timings, completedRestores };
  } finally {
    await context.close();
  }
}

const [output, ...extra] = process.argv.slice(2);
if (!output || extra.length) throw new Error("Usage: pnpm run time:browser <output.json>");

const server = await startProductionServer();
try {
  const browser = await chromium.launch(browserLaunchOptions);
  try {
    const builds = [];
    for (const [name, path] of Object.entries(productionPaths)) {
      const url = new URL(`${path}?demo=1`, productionOrigin).href;
      const histories = [];
      for (const history of ["short", "long"] as const) {
        histories.push(await timeHistory(browser, url, history));
      }
      builds.push({ name, histories });
    }
    await writeFile(
      output,
      `${JSON.stringify({ chromium: browser.version(), builds }, null, 2)}\n`,
    );
    const overBudget = [];
    for (const { name, histories } of builds) {
      for (const { history, startup, flows: timings, completedRestores } of histories) {
        const restoreTimes = timings.map(({ restore }) => restore.elapsedMs);
        const tasks = [startup, ...timings.flatMap(({ run, restore }) => [run, restore])].flatMap(
          ({ longTasks }) => longTasks,
        );
        const maxTask = Math.max(0, ...tasks.map(({ duration }) => duration));
        console.log(
          `${name}, ${history} history | startup restore ${startup.elapsedMs.toFixed(1)} ms | ` +
            `flow restores ${Math.min(...restoreTimes).toFixed(1)}–${Math.max(...restoreTimes).toFixed(1)} ms | ` +
            `${tasks.length} long tasks (max ${maxTask.toFixed(1)} ms)`,
        );
        for (const { elapsedMs } of completedRestores) {
          const summary = `${name}, completed errands restore ${elapsedMs.toFixed(1)} ms`;
          console.log(`${summary} (budget ${completedRestoreBudgetMs} ms)`);
          if (elapsedMs >= completedRestoreBudgetMs) overBudget.push(summary);
        }
      }
    }
    console.log(`Wrote ${output}`);
    if (overBudget.length) throw new Error(`Restore budget exceeded. ${overBudget.join(". ")}`);
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
