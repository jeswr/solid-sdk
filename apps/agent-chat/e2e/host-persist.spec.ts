// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, test } from "@playwright/test";
import type * as HostModule from "../src/engine/host/host.js";

const hostModule = "/src/engine/host/host.ts";

test("the engine checkpoint survives a page reload and a second tab cannot write", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async (entry) => {
    const { EngineHost }: typeof HostModule = await import(entry);
    const host = await EngineHost.open({ commit: "browser-test", demoMode: true });
    Reflect.set(globalThis, "errandTestHost", host);
    await host.changeSpending({
      store: "store:stride",
      kind: "monthly",
      limit: { minor: 2000, currency: "USD" },
    });
    await host.tools.buyProduct("p:socks");
  }, hostModule);

  const second = await context.newPage();
  await second.goto("/");
  expect(
    await second.evaluate(async (entry) => {
      const { EngineHost }: typeof HostModule = await import(entry);
      const host = await EngineHost.open({ commit: "browser-test", demoMode: true });
      try {
        return host.readOnly;
      } finally {
        await host.close();
      }
    }, hostModule),
  ).toBe(true);
  await second.close();

  await page.reload();
  const restored = await page.evaluate(async (entry) => {
    const { EngineHost }: typeof HostModule = await import(entry);
    const host = await EngineHost.open({ commit: "browser-test", demoMode: true });
    try {
      return await host.tools.explainRules();
    } finally {
      await host.startOver();
    }
  }, hostModule);
  expect(restored).toMatchObject([{ used: { minor: 1200 }, remaining: { minor: 800 } }]);
});
